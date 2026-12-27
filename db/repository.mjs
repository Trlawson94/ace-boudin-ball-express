// PostgreSQL repository primitives. The pool is injected (node-postgres compatible).
// Not wired to HTTP routes; the SQLite prototype remains the default.
export async function withTransaction(pool, work) {
  const client=await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const value=await work(client);
    await client.query('COMMIT');
    return value;
  } catch(error) {
    try {await client.query('ROLLBACK');} catch(rollbackError) {broken=rollbackError;}
    throw error;
  } finally {
    client.release(broken);
  }
}
export class PersistenceConflict extends Error {
  constructor(code) {super(code);this.code=code;}
}
export async function lockOrder(client,id) {
  return (await client.query('SELECT * FROM ace.orders WHERE id=$1 FOR UPDATE',[id])).rows[0];
}
export async function recordProviderEvent(client,{provider,eventId,eventType,orderId=null}) {
  const result=await client.query(
    'INSERT INTO ace.provider_events(provider,event_id,event_type,order_id) VALUES($1,$2,$3,$4) ON CONFLICT(provider,event_id) DO NOTHING RETURNING event_id',
    [provider,eventId,eventType,orderId]);
  return result.rowCount===1;
}

// All fields must be constructed by trusted server validation, never passed through
// from an HTTP body. requestHash is a canonical hash of normalized request intent.
// Replays return the existing row without repricing or inserting child records.
export async function createOrReplayOrder(pool,draft) {
  return withTransaction(pool,async client=>{
    const result=await client.query(
      `INSERT INTO ace.orders(id,request_key,request_hash,token_hash,token_key_version,source,subtotal_cents,tax_cents,total_cents,tax_bps)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT(request_key) DO NOTHING RETURNING *`,
      [draft.id,draft.requestKey,draft.requestHash,draft.tokenHash,draft.tokenKeyVersion,draft.source,
       draft.subtotal,draft.tax,draft.total,draft.taxBps]);
    if(!result.rowCount) {
      const existing=(await client.query('SELECT * FROM ace.orders WHERE request_key=$1',[draft.requestKey])).rows[0];
      if(!existing || existing.request_hash!==draft.requestHash) throw new PersistenceConflict('request_key_conflict');
      return {order:existing,replayed:true};
    }
    if(!Array.isArray(draft.lines)||!draft.lines.length||draft.lines.length>30||
       !Array.isArray(draft.contacts)||!draft.contacts.length||draft.contacts.length>2)
      throw new PersistenceConflict('invalid_order_children');
    let subtotal=0;
    const counts=new Map();
    // Lock catalog records in a stable order; reject stale or disabled pricing.
    for(const line of [...draft.lines].sort((a,b)=>a.sku.localeCompare(b.sku))) {
      const variant=(await client.query(
        `SELECT v.price_cents,v.name,v.active,p.active AS product_active FROM ace.variants v
         JOIN ace.products p ON p.id=v.product_id WHERE v.sku=$1 FOR SHARE OF v,p`,[line.sku])).rows[0];
      const quantity=(counts.get(line.sku)||0)+line.qty;
      if(!variant||!variant.active||!variant.product_active||variant.price_cents!==line.price||
         variant.name!==line.name||!Number.isInteger(line.qty)||line.qty<1||quantity>30)
        throw new PersistenceConflict('catalog_or_quantity_conflict');
      counts.set(line.sku,quantity);
      subtotal+=line.price*line.qty;
    }
    if(!Number.isSafeInteger(subtotal)||subtotal!==draft.subtotal||
       Math.round(subtotal*draft.taxBps/10000)!==draft.tax||subtotal+draft.tax!==draft.total)
      throw new PersistenceConflict('order_total_conflict');
    for(const [index,line] of draft.lines.entries()) {
      await client.query(
        'INSERT INTO ace.order_items(order_id,line_number,sku,name_snapshot,unit_price_cents,quantity,customization_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [draft.id,index+1,line.sku,line.name,line.price,line.qty,JSON.stringify(line.customization||{})]);
    }
    const channels=new Set();
    for(const contact of [...draft.contacts].sort((a,b)=>a.channel.localeCompare(b.channel))) {
      if(channels.has(contact.channel)||!['email','sms'].includes(contact.channel)||
         (contact.channel==='sms'&&(contact.smsConsent!==true||!contact.policyVersion||!contact.evidenceKey)))
        throw new PersistenceConflict('invalid_contact_or_consent');
      channels.add(contact.channel);
      await client.query('INSERT INTO ace.contacts(channel,destination) VALUES($1,$2) ON CONFLICT(channel,destination) DO NOTHING',
        [contact.channel,contact.destination]);
      const row=(await client.query('SELECT id FROM ace.contacts WHERE channel=$1 AND destination=$2 FOR UPDATE',
        [contact.channel,contact.destination])).rows[0];
      if(contact.channel==='sms') {
        const preference=(await client.query('SELECT transactional_allowed FROM ace.contact_preferences WHERE contact_id=$1',[row.id])).rows[0];
        if(preference && !preference.transactional_allowed) throw new PersistenceConflict('sms_opted_out');
        await client.query('INSERT INTO ace.contact_preferences(contact_id,transactional_allowed) VALUES($1,true) ON CONFLICT(contact_id) DO NOTHING',[row.id]);
        await client.query(
          `INSERT INTO ace.consent_events(contact_id,order_id,purpose,action,source,evidence_key,policy_version)
           VALUES($1,$2,'transactional','grant',$3,$4,$5)`,[row.id,draft.id,draft.source,contact.evidenceKey,contact.policyVersion]);
      }
      await client.query('INSERT INTO ace.order_contacts(order_id,contact_id) VALUES($1,$2)',[draft.id,row.id]);
    }
    return {order:result.rows[0],replayed:false};
  });
}

// Call within the same transaction as a valid order status change.
export async function enqueueNotification(client,{orderId,contactId,kind,message}) {
  await client.query(
    'INSERT INTO ace.notifications(order_id,contact_id,kind,message) VALUES($1,$2,$3,$4) ON CONFLICT(order_id,contact_id,kind) DO NOTHING',
    [orderId,contactId,kind,message]);
}
