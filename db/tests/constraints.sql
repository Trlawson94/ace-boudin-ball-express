-- Isolated PostgreSQL smoke; all rows rolled back. No providers contacted.
BEGIN;
SET LOCAL search_path=ace_runtime,pg_catalog;
INSERT INTO orders(id,token,request_key,payload,status,created,updated)
VALUES('db06-fixture','db06-token','db06-key','{"lines":[],"total":500}','awaiting_payment','2026-01-01','2026-01-01');
INSERT INTO payment_attempts VALUES('db06-fixture',1,'db06-pay',NULL,'reserved','2026-01-01');
INSERT INTO pickup_times VALUES('db06-fixture','2099-06-02T17:30:00.000Z',1);
INSERT INTO outbox(order_id,channel,kind,destination,message,updated_at)
VALUES('db06-fixture','email','order_confirmed','fixture@example.invalid','test',1798337314000);
INSERT INTO notification_attempts(attempt_key,outbox_id,number,state,started_at,updated_at)
SELECT 'db06-attempt',id,1,'sending',1798337314000,1798337314000 FROM outbox WHERE order_id='db06-fixture';
DO $$ BEGIN
 BEGIN
  INSERT INTO pickup_times VALUES('db06-fixture','2099-06-02T18:00:00.000Z',2);
  RAISE EXCEPTION 'duplicate pickup time accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO pickup_times VALUES('missing','2099-06-02T18:00:00.000Z',1);
  RAISE EXCEPTION 'orphan pickup time accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO orders(id,token,request_key,payload,status,created,updated)
  VALUES('db06-duplicate','db06-token2','db06-key','{}','awaiting_payment','2026-01-01','2026-01-01');
  RAISE EXCEPTION 'duplicate order key accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO payment_attempts VALUES('missing',1,'db06-orphan',NULL,'reserved','2026-01-01');
  RAISE EXCEPTION 'orphan attempt accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  INSERT INTO outbox(order_id,channel,kind,destination,message)
  VALUES('db06-fixture','email','order_confirmed','fixture@example.invalid','test');
  RAISE EXCEPTION 'duplicate outbox accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF (SELECT count(*) FROM schema_migrations)<>4 THEN RAISE EXCEPTION 'migration version mismatch'; END IF;
END $$;
ROLLBACK;
