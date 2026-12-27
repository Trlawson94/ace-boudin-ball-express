import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';import {dirname} from 'node:path';
export function openDb(path){if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});const db=new DatabaseSync(path);db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, request_key TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, session TEXT UNIQUE, invoice TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS payment_evidence(
 order_id TEXT PRIMARY KEY REFERENCES orders(id), session_id TEXT UNIQUE NOT NULL,
 intent_id TEXT UNIQUE NOT NULL, invoice_id TEXT UNIQUE, amount INTEGER NOT NULL CHECK(amount>0),
 currency TEXT NOT NULL CHECK(currency='usd'), event_id TEXT UNIQUE NOT NULL, verified_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), channel TEXT NOT NULL, kind TEXT NOT NULL, destination TEXT NOT NULL, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, UNIQUE(order_id,channel,kind));
 CREATE TABLE IF NOT EXISTS inbound(id TEXT PRIMARY KEY, sender TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS optouts(phone TEXT PRIMARY KEY);
 `);return db;}
export function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
