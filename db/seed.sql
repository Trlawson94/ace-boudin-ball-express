-- Development fixtures ONLY. Deliberately inactive; never an approved catalog.
BEGIN;
INSERT INTO ace.products(id,name,description,category,active) VALUES
 ('fixture-classic','Classic Boudin Balls','Unapproved sample fixture','Boudin balls',false),
 ('fixture-pepper','Pepper Jack Boudin Balls','Unapproved sample fixture','Boudin balls',false),
 ('fixture-dozen','Boudin Ball Party Pack','Unapproved sample fixture','Packs',false)
ON CONFLICT (id) DO NOTHING;
INSERT INTO ace.variants(sku,product_id,name,unit_label,price_cents,active) VALUES
 ('fixture-classic','fixture-classic','Classic Boudin Balls','3 balls',600,false),
 ('fixture-pepper','fixture-pepper','Pepper Jack Boudin Balls','3 balls',750,false),
 ('fixture-dozen','fixture-dozen','Boudin Ball Party Pack','12 balls',2200,false)
ON CONFLICT (sku) DO NOTHING;
COMMIT;
