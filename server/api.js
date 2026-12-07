import { planOrder, UNIT, parseUSDC } from "../src/planner.js";
import { markets } from "../src/markets.js";
import { payout } from "../src/payoff.js";
const START = 10_000_000_000,
  INITIAL = 25_000_000_000_000;
const numericFields = new Set([
  "balance",
  "reserve",
  "margin",
  "leverage",
  "count",
  "entry",
  "exit",
  "paid",
  "realized",
]);
function response(body, status = 200, cookie) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(
    JSON.stringify(body, (key, value) =>
      numericFields.has(key) && value != null ? String(value) : value,
    ),
    { status, headers },
  );
}
export function demoPrice(symbol, when) {
  const i = markets.findIndex((m) => m.symbol === symbol);
  if (i < 0) throw Error("Unknown market.");
  const t = Math.floor(when / 1000),
    phase = i * 1.37,
    base = Number(parseUSDC(markets[i].sample));
  return BigInt(
    Math.max(
      1,
      Math.round(
        base *
          (1 +
            0.004 * Math.sin(t / 215 + phase) +
            0.0007 * Math.sin(t / 13 + phase) +
            0.0002 * Math.sin(t / 2.7 + phase)),
      ),
    ),
  );
}
async function traderKey(request) {
  let token = /(?:^|;\s*)ht_demo=([a-f0-9]{64})(?:;|$)/.exec(
    request.headers.get("cookie") || "",
  )?.[1];
  const fresh = !token;
  const hex = (b) =>
    Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
  token ??= hex(crypto.getRandomValues(new Uint8Array(32)));
  const id = hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  );
  return {
    id,
    cookie: fresh
      ? "ht_demo=" +
        token +
        "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" +
        (new URL(request.url).protocol === "https:" ? "; Secure" : "")
      : null,
  };
}
function routeData(row) {
  return row ? { ...row, owner: row.trader } : row;
}
export async function handleApi(request, db, clock = Date.now) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!db)
    return response({ error: "Public data storage is unavailable." }, 503);
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  try {
    if (request.method === "GET" && path === "/api/public") {
      const tab = url.searchParams.get("tab") ?? "leaderboard";
      const account = url.searchParams.get("trader");
      if (account && !/^[0-9a-f]{64}$/.test(account))
        return response({ error: "Invalid trader." }, 400);
      const page = Number(url.searchParams.get("page") ?? 0);
      if (!Number.isSafeInteger(page) || page < 0 || page > 1_000_000)
        return response({ error: "Invalid page." }, 400);
      const filter = account ? " AND trader=?" : "",
        args = account ? [account] : [];
      const limit = [26, page * 25];
      let stmt;
      if (tab === "leaderboard")
        stmt = q(
          "SELECT id AS trader,run,realized,closed FROM traders WHERE closed>0" +
            (account ? " AND id=?" : "") +
            " ORDER BY realized DESC,closed DESC,id LIMIT ? OFFSET ?",
          ...args,
          ...limit,
        );
      else if (tab === "positions" || tab === "history")
        stmt = q(
          "SELECT * FROM routes WHERE status=?" +
            filter +
            " ORDER BY " +
            (tab === "positions" ? "openedAt" : "closedAt") +
            " DESC,id DESC LIMIT ? OFFSET ?",
          tab === "positions" ? "open" : "closed",
          ...args,
          ...limit,
        );
      else return response({ error: "Unknown board." }, 400);
      const { results } = await stmt.all();
      return response({
        rows: results.slice(0, 25).map(routeData),
        more: results.length > 25,
        page,
        asOf: clock(),
      });
    }
    if (request.method === "GET" && path === "/api/quote") {
      const symbol = url.searchParams.get("symbol");
      if (!markets.some((m) => m.symbol === symbol))
        return response({ error: "Unknown market." }, 400);
      const now = clock();
      return response({ entry: String(demoPrice(symbol, now)), asOf: now });
    }
    const { id, cookie } = await traderKey(request);
    if (request.method === "GET" && path === "/api/account") {
      await q("INSERT OR IGNORE INTO traders (id) VALUES (?)", id).run();
      const [account, house, open, recent] = await db.batch([
        q("SELECT id,balance,run,realized,closed FROM traders WHERE id=?", id),
        q("SELECT reserve FROM house WHERE id=1"),
        q(
          "SELECT * FROM routes WHERE trader=? AND status='open' ORDER BY openedAt DESC",
          id,
        ),
        q(
          "SELECT * FROM routes WHERE trader=? AND status='closed' ORDER BY closedAt DESC LIMIT 50",
          id,
        ),
      ]);
      return response(
        {
          ...account.results[0],
          reserve: house.results[0]?.reserve ?? INITIAL,
          orders: [...open.results, ...recent.results].map(routeData),
        },
        200,
        cookie,
      );
    }
    if (
      request.method !== "POST" ||
      !["/api/open", "/api/close", "/api/reset"].includes(path)
    )
      return response({ error: "Unknown endpoint." }, 404);
    if (
      cookie ||
      request.headers.get("Origin") !== url.origin ||
      !request.headers.get("content-type")?.startsWith("application/json")
    )
      return response(
        { error: "Refresh the demo session and try again." },
        403,
      );
    const raw = await request.text();
    if (raw.length > 3072)
      return response({ error: "Request too large." }, 413);
    const body = JSON.parse(raw),
      now = clock();
    if (path === "/api/reset") {
      if (!Number.isSafeInteger(body.run))
        return response({ error: "Refresh your demo balance." }, 400);
      const result = await q(
        "UPDATE traders SET balance=?, realized=0,closed=0,run=run+1 WHERE id=? AND run=? AND NOT EXISTS (SELECT 1 FROM routes WHERE trader=? AND status='open')",
        START,
        id,
        body.run,
        id,
      ).run();
      return result.meta.changes === 1
        ? response({ ok: true })
        : response(
            {
              error: "Close all open positions before resetting, then refresh.",
            },
            409,
          );
    }
    if (!/^0x[0-9a-f]{64}$/.test(body.id ?? ""))
      return response({ error: "Invalid order identifier." }, 400);
    if (path === "/api/open") {
      const original = await q(
        "SELECT trader FROM routes WHERE id=?",
        body.id,
      ).first();
      if (original)
        return original.trader === id
          ? response({ ok: true })
          : response({ error: "Duplicate identifier." }, 409);
      if (
        !["Long", "Short"].includes(body.side) ||
        !markets.some((m) => m.symbol === body.symbol) ||
        !/^\d{1,24}$/.test(body.margin) ||
        !/^\d{1,4}$/.test(body.leverage)
      )
        return response({ error: "Invalid order." }, 400);
      const p = planOrder(BigInt(body.margin), BigInt(body.leverage));
      if (p.reserve > BigInt(Number.MAX_SAFE_INTEGER))
        return response(
          { error: "Amount exceeds the available demo reserve." },
          409,
        );
      if (
        !Number.isSafeInteger(body.quotedAt) ||
        body.quotedAt > now ||
        now - body.quotedAt > 60000
      )
        return response(
          { error: "This review expired. Review the order again." },
          409,
        );
      // Settlement always uses the current shared scenario price; a client cannot select a fill.
      const entry = Number(demoPrice(body.symbol, now)),
        m = Number(p.total),
        r = Number(p.reserve);
      const result = await db.batch([
        q("INSERT OR IGNORE INTO house(id) VALUES(1)"),
        q(
          "INSERT INTO routes(id,trader,run,symbol,side,leverage,margin,count,entry,openedAt) SELECT ?,id,run,?,?,?,?,?,?,? FROM traders WHERE id=? AND run=? AND balance>=? AND (SELECT reserve FROM house WHERE id=1)>=?",
          body.id,
          body.symbol,
          body.side,
          Number(p.leverage),
          m,
          Number(p.count),
          entry,
          now,
          id,
          body.run,
          m,
          r,
        ),
      ]);
      return result[1].meta.changes === 1
        ? response({ ok: true })
        : response(
            {
              error:
                "Insufficient demo balance or house reserve, or this demo run was reset.",
            },
            409,
          );
    }
    const row = await q(
      "SELECT * FROM routes WHERE id=? AND trader=?",
      body.id,
      id,
    ).first();
    if (!row) return response({ error: "Order unavailable." }, 404);
    if (row.status === "closed") return response({ ok: true });
    const exit = demoPrice(row.symbol, now),
      paid = Number(
        payout(
          {
            margin: BigInt(row.margin),
            entry: BigInt(row.entry),
            leverage: BigInt(row.leverage),
            side: row.side,
          },
          exit,
        ),
      );
    const result = await db.batch([
      q(
        "UPDATE routes SET status='closed',closedAt=?,exit=?,paid=? WHERE id=? AND trader=? AND status='open'",
        now,
        Number(exit),
        paid,
        body.id,
        id,
      ),
    ]);
    return response({ ok: true, updated: result[0].meta.changes === 1 });
  } catch (e) {
    if (
      e instanceof SyntaxError ||
      e.message?.startsWith("Minimum collateral") ||
      e.message?.startsWith("Choose a whole")
    )
      return response({ error: "Invalid order data." }, 400);
    return response(
      {
        error:
          "The request could not be confirmed. Refresh activity before retrying.",
      },
      503,
    );
  }
}
