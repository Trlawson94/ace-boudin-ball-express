import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {openPostgres} from './postgres.js';

export const SCHEMA_VERSION=4;
export function openDb(path){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 try {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  tx(db,()=>{
   db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
   const version=db.prepare('SELECT COALESCE(MAX(version),0) version FROM schema_migrations').get().version;
   if(version>SCHEMA_VERSION)throw Error('Unsupported SQLite schema version');
   if(version<1){
    db.exec(`CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, request_key TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, session TEXT UNIQUE, invoice TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_evidence(
 order_id TEXT PRIMARY KEY REFERENCES orders(id), session_id TEXT UNIQUE NOT NULL,
 intent_id TEXT UNIQUE NOT NULL, invoice_id TEXT UNIQUE, amount INTEGER NOT NULL CHECK(amount>0),
 currency TEXT NOT NULL CHECK(currency='usd'), event_id TEXT UNIQUE NOT NULL, verified_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_attempts(order_id TEXT NOT NULL REFERENCES orders(id), attempt INTEGER NOT NULL, request_key TEXT UNIQUE NOT NULL, session_id TEXT UNIQUE, state TEXT NOT NULL, started TEXT NOT NULL, PRIMARY KEY(order_id,attempt));
 CREATE TABLE IF NOT EXISTS stripe_payment_customer(order_id TEXT PRIMARY KEY REFERENCES orders(id), customer_id TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS stripe_charge_evidence(charge_id TEXT PRIMARY KEY, intent_id TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, balance_id TEXT, refunded INTEGER NOT NULL DEFAULT 0, event_id TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS stripe_refund_evidence(refund_id TEXT PRIMARY KEY, intent_id TEXT, charge_id TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, state TEXT NOT NULL, hold INTEGER NOT NULL, event_id TEXT NOT NULL, event_created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS stripe_refund_intent ON stripe_refund_evidence(intent_id);
 CREATE INDEX IF NOT EXISTS stripe_charge_intent ON stripe_charge_evidence(intent_id);
 CREATE TABLE IF NOT EXISTS stripe_event_audit(event_id TEXT PRIMARY KEY REFERENCES events(id), type TEXT NOT NULL, object_id TEXT, order_id TEXT REFERENCES orders(id), recorded_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), channel TEXT NOT NULL, kind TEXT NOT NULL, destination TEXT NOT NULL, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, UNIQUE(order_id,channel,kind));
 CREATE TABLE IF NOT EXISTS inbound(id TEXT PRIMARY KEY, sender TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS optouts(phone TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS sms_drafts(phone TEXT PRIMARY KEY, code TEXT NOT NULL, items TEXT NOT NULL, quote TEXT NOT NULL, expires INTEGER NOT NULL, message_id TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS inbound_sender_created ON inbound(sender,created);
 CREATE TABLE IF NOT EXISTS sms_consent_events(message_id TEXT PRIMARY KEY REFERENCES inbound(id), phone TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('order_confirmed','stop','start')), order_id TEXT REFERENCES orders(id), created TEXT NOT NULL, policy_version TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS sms_consent_phone ON sms_consent_events(phone,created);`);
    db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run(1,new Date().toISOString());
   }
   if(version<2){
    const cols=new Set(db.prepare('PRAGMA table_info(outbox)').all().map(c=>c.name));
    for(const [name,type] of [['subject','TEXT'],['next_attempt_at','INTEGER NOT NULL DEFAULT 0'],['attempt_key','TEXT'],['provider_id','TEXT'],['updated_at','INTEGER']])if(!cols.has(name))db.exec(`ALTER TABLE outbox ADD COLUMN ${name} ${type}`);
    db.exec(`CREATE INDEX IF NOT EXISTS outbox_due ON outbox(state,next_attempt_at,id);
 CREATE TABLE IF NOT EXISTS notification_attempts(attempt_key TEXT PRIMARY KEY, outbox_id INTEGER NOT NULL REFERENCES outbox(id), number INTEGER NOT NULL, state TEXT NOT NULL, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, provider_id TEXT, receipt_id TEXT, reason TEXT, UNIQUE(outbox_id,number));
 CREATE TABLE IF NOT EXISTS web_order_sms_consent(order_id TEXT PRIMARY KEY REFERENCES orders(id), policy_version TEXT NOT NULL, created TEXT NOT NULL);`);
    db.exec("UPDATE outbox SET state='uncertain',last_error='legacy_acceptance_unknown' WHERE state='pending' AND attempts>0 AND attempt_key IS NULL");
    db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run(2,new Date().toISOString());
   }
   if(version<3){
    db.exec(`CREATE TABLE IF NOT EXISTS kitchen_settings(id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kitchen_audit(id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, order_id TEXT REFERENCES orders(id), before_value TEXT NOT NULL, after_value TEXT NOT NULL, created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS kitchen_audit_order ON kitchen_audit(order_id,created);
CREATE INDEX IF NOT EXISTS kitchen_orders_status_created ON orders(status,created);
`);
    db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run(3,new Date().toISOString());
   }
   if(version<4){
    db.exec(`CREATE TABLE IF NOT EXISTS pickup_times (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      starts_at TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0)
    )`);
    db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run(4,new Date().toISOString());
   }
  });
  return db;
 } catch(e){db.close();throw e;}
}
export function openConfiguredDb(cfg){
 if(cfg.database?.engine==='postgres')return openPostgres(cfg.database.options,SCHEMA_VERSION);
 if(cfg.database&&cfg.database.engine!=='sqlite')throw Error('Unsupported database engine');
 return openDb(cfg.dbPath);
}
export function tx(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{
  const out=fn();
  if(out&&typeof out.then==='function')throw Error('Database transaction callback must be synchronous; no provider calls inside it');
  db.exec('COMMIT');return out;
 }catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}
}
