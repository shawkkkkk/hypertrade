export const UNIT = 1_000_000n;
export const MAX_NOTIONAL = 10_000_000n * UNIT;
export const MAX_LEVERAGE = 1000n;
export const PROFIT_MULTIPLE = 5n;
export const MIN_MARGIN = 10n * UNIT;

export function parseUSDC(value) {
  const match = /^(?:(\d+)|(\d{1,3}(?:,\d{3})+))(?:\.(\d{1,6}))?$/.exec(
    String(value).trim(),
  );
  if (!match) throw Error("Enter a USDC amount with up to six decimal places.");
  return (
    BigInt((match[1] ?? match[2]).replaceAll(",", "")) * UNIT +
    BigInt((match[3] ?? "").padEnd(6, "0"))
  );
}

export function amount(raw, grouping = true) {
  if (raw < 0n) return "-" + amount(-raw, grouping);
  const whole = raw / UNIT;
  const fraction = (raw % UNIT).toString().padStart(6, "0").replace(/0+$/, "");
  return (
    (grouping ? whole.toLocaleString("en-US") : whole.toString()) +
    (fraction ? "." + fraction : "")
  );
}

// Two group sizes represent even very large orders without creating a child array.
export function planOrder(total, leverage) {
  if (typeof total !== "bigint" || total < MIN_MARGIN)
    throw Error("Minimum collateral is 10 USDC.");
  if (typeof leverage !== "bigint" || leverage < 1n || leverage > MAX_LEVERAGE)
    throw Error("Choose a whole-number leverage from 1× to 1,000×.");
  const maxPerLeg = MAX_NOTIONAL / leverage;
  const count = (total - 1n) / maxPerLeg + 1n;
  return {
    total,
    leverage,
    count,
    base: total / count,
    extra: total % count,
    exposure: total * leverage,
    reserve: total * PROFIT_MULTIPLE,
  };
}

export function legMargin(plan, index) {
  if (index < 0n || index >= plan.count)
    throw Error("Position index outside order.");
  return plan.base + (index < plan.extra ? 1n : 0n);
}
