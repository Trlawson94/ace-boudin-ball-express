-- Run only via guarded pg-tools.mjs test against a disposable ace_test_* database.
-- All data is synthetic and rolled back. Errors must fail the command.
BEGIN;
INSERT INTO ace.products(id,name,category,active) VALUES('db06-test','Test product','Fixture',true);
INSERT INTO ace.variants(sku,product_id,name,unit_label,price_cents,active)
VALUES('db06-test','db06-test','Test variant','1',500,true);
INSERT INTO ace.orders(id,request_key,request_hash,token_hash,token_key_version,source,subtotal_cents,tax_cents,total_cents,tax_bps)
VALUES ('00000000-0000-4000-8000-000000000001','db06-test-1',repeat('a',64),repeat('b',64),1,'web',500,0,500,0),
 ('00000000-0000-4000-8000-000000000002','db06-test-2',repeat('c',64),repeat('d',64),1,'web',500,0,500,0);
INSERT INTO ace.order_items(order_id,line_number,sku,name_snapshot,unit_price_cents,quantity)
VALUES('00000000-0000-4000-8000-000000000001',1,'db06-test','Test variant',500,1);
INSERT INTO ace.contacts(channel,destination) VALUES('email','db06@example.invalid');
INSERT INTO ace.order_contacts(order_id,contact_id)
SELECT '00000000-0000-4000-8000-000000000001',id FROM ace.contacts WHERE destination='db06@example.invalid';
INSERT INTO ace.payments(id,order_id,provider,provider_session_id,status,amount_cents,currency)
VALUES('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','stripe','cs_fixture','paid',500,'usd');
DO $$
BEGIN
  BEGIN
    INSERT INTO ace.orders(id,request_key,request_hash,token_hash,token_key_version,source,subtotal_cents,tax_cents,total_cents,tax_bps)
    VALUES('00000000-0000-4000-8000-000000000004','db06-test-1',repeat('e',64),repeat('f',64),1,'web',500,0,500,0);
    RAISE EXCEPTION 'duplicate request accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    UPDATE ace.orders SET total_cents=1 WHERE request_key='db06-test-1';
    RAISE EXCEPTION 'invalid total accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO ace.order_items(order_id,line_number,sku,name_snapshot,unit_price_cents,quantity)
    VALUES('00000000-0000-4000-8000-000000000001',2,'missing-sku','Missing',500,1);
    RAISE EXCEPTION 'orphan variant accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO ace.payments(id,order_id,provider,provider_session_id,status,amount_cents,currency)
    VALUES('00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','stripe','cs_fixture_2','paid',500,'usd');
    RAISE EXCEPTION 'second paid attempt accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO ace.invoices(id,order_id,payment_id,provider,provider_invoice_id,amount_cents,currency)
    VALUES('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','stripe','in_fixture',500,'usd');
    RAISE EXCEPTION 'cross-order invoice accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO ace.notifications(order_id,contact_id,kind,message)
    SELECT '00000000-0000-4000-8000-000000000002',id,'paid','fixture' FROM ace.contacts WHERE destination='db06@example.invalid';
    RAISE EXCEPTION 'unrelated recipient accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
INSERT INTO ace.provider_events(provider,event_id,event_type) VALUES('stripe','evt_fixture','fixture');
INSERT INTO ace.provider_events(provider,event_id,event_type) VALUES('stripe','evt_fixture','fixture') ON CONFLICT DO NOTHING;
DO $$ BEGIN
  IF (SELECT count(*) FROM ace.provider_events WHERE provider='stripe' AND event_id='evt_fixture')<>1 THEN
    RAISE EXCEPTION 'event deduplication failed';
  END IF;
END $$;
ROLLBACK;
