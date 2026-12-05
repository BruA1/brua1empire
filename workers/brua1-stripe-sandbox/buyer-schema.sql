-- Isolated test orders only; never apply to the production commerce database.
CREATE TABLE IF NOT EXISTS stripe_buyer_test_orders(
 id TEXT PRIMARY KEY, member_id TEXT NOT NULL, email TEXT NOT NULL,
 tier TEXT NOT NULL CHECK(tier IN ('basic','premium','unlimited')),
 subtotal INTEGER NOT NULL CHECK((tier='basic' AND subtotal=2999) OR (tier='premium' AND subtotal=5999) OR (tier='unlimited' AND subtotal=9999)),
 terms_text TEXT NOT NULL, terms_hash TEXT NOT NULL CHECK(length(terms_hash)=64), accepted_at INTEGER NOT NULL,
 session_id TEXT UNIQUE CHECK(session_id IS NULL OR session_id LIKE 'cs_test_%'),
 payment_intent TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PAID_TEST','REVOKED')),
 paid_at INTEGER, total INTEGER, tax INTEGER,
 document_uses INTEGER NOT NULL DEFAULT 0 CHECK(document_uses BETWEEN 0 AND 3)
);

CREATE TABLE IF NOT EXISTS stripe_buyer_test_audio(
 order_id TEXT NOT NULL REFERENCES stripe_buyer_test_orders(id),format TEXT NOT NULL CHECK(format IN ('mp3','wav')),uses INTEGER NOT NULL CHECK(uses BETWEEN 1 AND 3),PRIMARY KEY(order_id,format)
);
CREATE TABLE IF NOT EXISTS stripe_buyer_test_events(
 event_id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES stripe_buyer_test_orders(id),event_type TEXT NOT NULL,disposition TEXT NOT NULL CHECK(disposition IN ('paid','unpaid','revoked')),received_at INTEGER NOT NULL
);
