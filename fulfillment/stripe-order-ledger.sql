-- Review candidate only; no production migration or payment activation.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS stripe_product_orders(
 id TEXT PRIMARY KEY, member_id TEXT NOT NULL, buyer_email TEXT NOT NULL,
 product_id TEXT NOT NULL REFERENCES commerce_products(product_id), title TEXT NOT NULL,
 tier TEXT NOT NULL CHECK(tier IN ('basic','premium','unlimited')),
 subtotal INTEGER NOT NULL CHECK((tier='basic' AND subtotal=2999) OR (tier='premium' AND subtotal=5999) OR (tier='unlimited' AND subtotal=9999)),
 currency TEXT NOT NULL CHECK(currency='USD'),
 terms_version TEXT NOT NULL, terms_hash TEXT NOT NULL CHECK(length(terms_hash)=64), terms_text TEXT NOT NULL,
 schedule_version TEXT NOT NULL, schedule_hash TEXT NOT NULL CHECK(length(schedule_hash)=64), schedule_text TEXT NOT NULL,
 offer_hash TEXT NOT NULL CHECK(length(offer_hash)=64), accepted_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK(status IN ('ACCEPTED','CREATING','PENDING','PAID','REVOKED','HOLD')),
 stripe_session_id TEXT UNIQUE, stripe_payment_intent TEXT UNIQUE,
 total INTEGER, tax INTEGER, paid_at INTEGER, revoked_at INTEGER,
 FOREIGN KEY(terms_version,terms_hash) REFERENCES commerce_approved_terms(version,sha256),
 FOREIGN KEY(product_id,schedule_version,schedule_hash) REFERENCES commerce_publishing_schedules(product_id,schedule_version,schedule_sha256)
);
CREATE INDEX IF NOT EXISTS stripe_product_orders_member ON stripe_product_orders(member_id,accepted_at);
CREATE TRIGGER IF NOT EXISTS stripe_product_order_assent_immutable
BEFORE UPDATE OF id,member_id,buyer_email,product_id,title,tier,subtotal,currency,terms_version,terms_hash,terms_text,schedule_version,schedule_hash,schedule_text,offer_hash,accepted_at ON stripe_product_orders
BEGIN SELECT RAISE(ABORT,'Stripe order assent immutable'); END;
CREATE TRIGGER IF NOT EXISTS stripe_product_order_session_immutable
BEFORE UPDATE OF stripe_session_id ON stripe_product_orders WHEN OLD.stripe_session_id IS NOT NULL AND NEW.stripe_session_id IS NOT OLD.stripe_session_id
BEGIN SELECT RAISE(ABORT,'Stripe session immutable'); END;
CREATE TRIGGER IF NOT EXISTS stripe_product_order_payment_immutable
BEFORE UPDATE OF stripe_payment_intent,total,tax,paid_at ON stripe_product_orders WHEN OLD.stripe_payment_intent IS NOT NULL AND (NEW.stripe_payment_intent IS NOT OLD.stripe_payment_intent OR NEW.total IS NOT OLD.total OR NEW.tax IS NOT OLD.tax OR NEW.paid_at IS NOT OLD.paid_at)
BEGIN SELECT RAISE(ABORT,'Stripe payment evidence immutable'); END;
CREATE TRIGGER IF NOT EXISTS stripe_product_order_revocation_terminal
BEFORE UPDATE OF status ON stripe_product_orders WHEN OLD.status='REVOKED' AND NEW.status!='REVOKED'
BEGIN SELECT RAISE(ABORT,'Revoked Stripe order cannot be reactivated'); END;

CREATE TABLE IF NOT EXISTS stripe_product_licenses(
 order_id TEXT PRIMARY KEY REFERENCES stripe_product_orders(id), product_id TEXT NOT NULL, member_id TEXT NOT NULL, tier TEXT NOT NULL, offer_hash TEXT NOT NULL,
 document_text TEXT NOT NULL, document_hash TEXT NOT NULL CHECK(length(document_hash)=64), status TEXT NOT NULL CHECK(status IN ('ISSUED','REVOKED'))
);
CREATE TRIGGER IF NOT EXISTS stripe_product_license_immutable BEFORE UPDATE OF order_id,product_id,member_id,tier,offer_hash,document_text,document_hash ON stripe_product_licenses BEGIN SELECT RAISE(ABORT,'License immutable'); END;
CREATE TRIGGER IF NOT EXISTS stripe_product_license_revocation_terminal BEFORE UPDATE OF status ON stripe_product_licenses WHEN OLD.status='REVOKED' AND NEW.status!='REVOKED' BEGIN SELECT RAISE(ABORT,'License revoked'); END;
CREATE TABLE IF NOT EXISTS stripe_product_downloads(order_id TEXT NOT NULL REFERENCES stripe_product_orders(id),format TEXT NOT NULL CHECK(format IN ('mp3','wav')),uses INTEGER NOT NULL CHECK(uses BETWEEN 1 AND 3),PRIMARY KEY(order_id,format));

CREATE TRIGGER IF NOT EXISTS stripe_product_license_insert_guard BEFORE INSERT ON stripe_product_licenses
WHEN NEW.status!='ISSUED' OR NOT EXISTS(SELECT 1 FROM stripe_product_orders o WHERE o.id=NEW.order_id AND o.status='PAID' AND o.stripe_payment_intent IS NOT NULL AND o.product_id=NEW.product_id AND o.member_id=NEW.member_id AND o.tier=NEW.tier AND o.offer_hash=NEW.offer_hash)
BEGIN SELECT RAISE(ABORT,'License requires verified paid order'); END;
CREATE TRIGGER IF NOT EXISTS stripe_product_revoke_license AFTER UPDATE OF status ON stripe_product_orders WHEN NEW.status='REVOKED'
BEGIN UPDATE stripe_product_licenses SET status='REVOKED' WHERE order_id=NEW.id AND status='ISSUED'; END;
CREATE TABLE IF NOT EXISTS stripe_product_events(event_id TEXT PRIMARY KEY,event_type TEXT NOT NULL,order_id TEXT NOT NULL REFERENCES stripe_product_orders(id),disposition TEXT NOT NULL CHECK(disposition IN ('issued','revoked','unpaid')),received_at INTEGER NOT NULL);
