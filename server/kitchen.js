import {fail} from './domain.js';
import {tx} from './db.js';

const transitions = Object.freeze({paid:'preparing', preparing:'ready', ready:'completed'});
const roles = new Set(['kitchen', 'manager']);
const statuses = new Set(['awaiting_payment','paid','preparing','ready','completed','cancelled','refunded','exception']);

// Identity must come from verified server-side authentication, never request JSON.
function authorize(actor) {
  if (!actor || typeof actor.id !== 'string' || !actor.id.trim()) fail('Staff authentication required.',401);
  if (!roles.has(actor.role)) fail('Staff permission required.',403);
}

export function initKitchenAudit(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS kitchen_audit (
    id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
    actor_id TEXT NOT NULL, from_status TEXT NOT NULL, to_status TEXT NOT NULL,
    created TEXT NOT NULL
  )`);
}

function summary(row) {
  const o = JSON.parse(row.payload);
  return {id:row.id, status:row.status, lines:o.lines, total:o.total, source:o.source,
    session:row.session, invoice:row.invoice, created:row.created, updated:row.updated};
}

export function kitchenOrders(db, actor, {mode='active', search='', limit=50, offset=0}={}) {
  authorize(actor);
  if (!['active','history'].includes(mode) || typeof search !== 'string' || search.length > 150 ||
      !Number.isInteger(limit) || limit<1 || limit>100 || !Number.isSafeInteger(offset) || offset<0) fail('Invalid order filters.');
  const term=search.trim().toLowerCase();
  return db.prepare(`SELECT * FROM orders WHERE
    (?='history' OR status IN ('paid','preparing','ready')) AND
    (?='' OR instr(lower(id),?)>0 OR instr(lower(coalesce(session,'')),?)>0 OR instr(lower(coalesce(invoice,'')),?)>0)
    ORDER BY created DESC, id DESC LIMIT ? OFFSET ?`).all(mode,term,term,term,term,limit,offset).map(summary);
}

// enqueue must synchronously write to the same DB transaction; dispatch only after commit.
export function advanceKitchenOrder(db, actor, {id, expected, status}, enqueue) {
  authorize(actor);
  if (typeof id !== 'string' || !statuses.has(expected) || !statuses.has(status)) fail('Invalid order transition.');
  if (typeof enqueue !== 'function') throw new TypeError('Notification outbox writer required');
  return tx(db,()=>{
    const old=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    if (!old) fail('Order not found.',404);
    if (old.status!==expected || !Object.hasOwn(transitions,expected) || transitions[expected]!==status) fail('Invalid or stale fulfillment transition.',409);
    const created=new Date().toISOString();
    db.prepare('UPDATE orders SET status=?, updated=? WHERE id=?').run(status,created,id);
    db.prepare('INSERT INTO kitchen_audit(order_id,actor_id,from_status,to_status,created) VALUES(?,?,?,?,?)').run(id,actor.id,expected,status,created);
    const row=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    enqueue(row,status);
    return summary(row);
  });
}
