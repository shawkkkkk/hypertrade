import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../server/api.js";
import { localDb } from "../server/local-db.mjs";
const root = "https://hypertrade.example";
test("10,000 demo, public split orders, owner-only settlement, ranking and reset", async () => {
  const db = localDb();
  let time = 1_796_600_000_000;
  async function call(path, body, cookie) {
    const req = new Request(root + path, {
      method: body ? "POST" : "GET",
      headers: {
        Origin: root,
        "Content-Type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const res = await handleApi(req, db, () => time);
    const data = await res.json();
    return {
      data,
      status: res.status,
      cookie: res.headers.get("set-cookie")?.split(";")[0],
    };
  }
  try {
    const a = await call("/api/account"),
      b = await call("/api/account");
    assert.equal(a.data.balance, "10000000000");
    const id = "0x" + "a".repeat(64);
    const trade = {
      id,
      symbol: "HYPE",
      side: "Long",
      margin: "10000000000",
      leverage: "1000",
      quotedAt: time,
      run: 1,
    };
    assert.equal(
      (await call("/api/open", { ...trade, margin: "10000000001" }, a.cookie))
        .status,
      409,
    );
    assert.equal((await call("/api/open", trade, a.cookie)).status, 200);
    assert.equal((await call("/api/open", trade, a.cookie)).status, 200);
    assert.equal(
      (await call("/api/account", null, a.cookie)).data.balance,
      "0",
    );
    const live = (await call("/api/public?tab=positions", null, b.cookie)).data;
    assert.equal(live.rows.length, 1);
    assert.equal(live.rows[0].trader, a.data.id);
    assert.equal(live.rows[0].symbol, "HYPE");
    assert.equal((await call("/api/close", { id }, b.cookie)).status, 404);
    assert.equal((await call("/api/reset", { run: 1 }, a.cookie)).status, 409);
    time += 10000;
    assert.equal(
      (
        await call(
          "/api/close",
          { id, exit: "999999999", paid: "999999999" },
          a.cookie,
        )
      ).status,
      200,
    );
    assert.equal((await call("/api/close", { id }, a.cookie)).status, 200);
    const board = (await call("/api/public?tab=leaderboard")).data.rows;
    assert.equal(board.length, 1);
    assert.equal(board[0].closed, 1);
    const h = (await call("/api/public?tab=history&trader=" + a.data.id)).data
      .rows[0];
    assert.equal(
      h.paid,
      (await call("/api/account", null, a.cookie)).data.balance,
    );
    assert.equal(BigInt(board[0].realized), BigInt(h.paid) - BigInt(h.margin));
    assert.equal((await call("/api/reset", { run: 1 }, a.cookie)).status, 200);
    const reset = (await call("/api/account", null, a.cookie)).data;
    assert.equal(reset.balance, "10000000000");
    assert.equal(reset.run, 2);
    assert.equal(reset.orders.length, 1);
    assert.equal(
      (await call("/api/public?tab=leaderboard")).data.rows.length,
      0,
    );
    assert.equal((await call("/api/reset", { run: 1 }, a.cookie)).status, 409);
  } finally {
    db.close();
  }
});
