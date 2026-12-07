import test from "node:test";
import assert from "node:assert/strict";
import {
  UNIT,
  MAX_NOTIONAL,
  planOrder,
  legMargin,
  parseUSDC,
  amount,
} from "../src/planner.js";
import { payout } from "../src/demo.js";
const dollars = (v) => parseUSDC(v);
test("splits the requested 50k at 1000× into five positions", () => {
  const p = planOrder(dollars("50,000"), 1000n);
  assert.equal(p.count, 5n);
  assert.equal(legMargin(p, 4n), 10_000n * UNIT);
  assert.equal(p.exposure, 50_000_000n * UNIT);
});
test("one micro-USDC over the boundary stays entirely allocated", () => {
  const p = planOrder(dollars("10000.000001"), 1000n);
  assert.equal(p.count, 2n);
  assert.equal(legMargin(p, 0n), 5_000_000_001n);
  assert.equal(legMargin(p, 0n) + legMargin(p, 1n), p.total);
});
test("every leverage preserves collateral, enforces the cap and uses the fewest children", () => {
  for (let l = 1n; l <= 1000n; l++) {
    const max = MAX_NOTIONAL / l;
    for (const t of [
      max - 1n,
      max,
      max + 1n,
      max * 7n + 123n,
      10n ** 35n + 1n,
    ]) {
      const p = planOrder(t, l);
      assert.equal(p.count * p.base + p.extra, t);
      assert.ok(legMargin(p, 0n) * l <= MAX_NOTIONAL);
      assert.ok((p.count - 1n) * max < t);
      assert.ok(legMargin(p, p.count - 1n) >= 10n * UNIT);
    }
  }
});
test("USDC syntax and whole-number leverage", () => {
  for (const s of ["1,00", "123e4", "-5", "1.0000001", "0x10", "Infinity", ""])
    assert.throws(() => dollars(s));
  assert.equal(amount(dollars("00012.034560")), "12.03456");
  for (const l of [0n, 1001n, 2.5])
    assert.throws(() => planOrder(100n * UNIT, l));
  assert.throws(() => planOrder(10n * UNIT - 1n, 1000n));
});
test("long and short payouts include margin and stop at the reserved amount", () => {
  const trade = {
    side: "Long",
    margin: dollars("50000"),
    entry: dollars("100"),
    leverage: 1000n,
  };
  assert.equal(payout(trade, dollars("100")), trade.margin);
  assert.equal(payout(trade, dollars("99.9")), 0n);
  assert.equal(payout(trade, dollars("105")), trade.margin * 6n);
  assert.equal(
    payout({ ...trade, side: "Short" }, dollars("99.95")),
    (trade.margin * 3n) / 2n,
  );
});
