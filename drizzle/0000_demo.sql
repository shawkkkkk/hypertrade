CREATE TABLE traders (
 id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 10000000000 CHECK(balance >= 0),
 run INTEGER NOT NULL DEFAULT 1, realized INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE routes (
 id TEXT PRIMARY KEY, trader TEXT NOT NULL REFERENCES traders(id), run INTEGER NOT NULL,
 symbol TEXT NOT NULL, side TEXT NOT NULL, leverage INTEGER NOT NULL, margin INTEGER NOT NULL,
 count INTEGER NOT NULL, entry INTEGER NOT NULL, openedAt INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open',
 exit INTEGER, paid INTEGER, closedAt INTEGER
);
--> statement-breakpoint
CREATE INDEX routes_public_status ON routes(status,openedAt DESC,id);
--> statement-breakpoint
CREATE INDEX routes_trader ON routes(trader,openedAt DESC);
--> statement-breakpoint
CREATE INDEX routes_settled ON routes(closedAt DESC,id);
--> statement-breakpoint
CREATE TABLE house (id INTEGER PRIMARY KEY CHECK(id=1), reserve INTEGER NOT NULL DEFAULT 25000000000000 CHECK(reserve>=0));
--> statement-breakpoint
CREATE TRIGGER debit_order AFTER INSERT ON routes BEGIN
 UPDATE traders SET balance=balance-NEW.margin WHERE id=NEW.trader;
 UPDATE house SET reserve=reserve-5*NEW.margin WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER credit_order AFTER UPDATE OF status ON routes WHEN OLD.status='open' AND NEW.status='closed' BEGIN
 UPDATE traders SET balance=balance+NEW.paid, realized=realized+NEW.paid-NEW.margin, closed=closed+1 WHERE id=NEW.trader;
 UPDATE house SET reserve=reserve+6*NEW.margin-NEW.paid WHERE id=1;
END;
