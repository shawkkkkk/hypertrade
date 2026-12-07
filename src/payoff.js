export function payout(order, exit) {
  if (exit <= 0n) throw Error("Enter a positive exit price.");
  const { entry, margin, leverage } = order;
  const diff = (exit - entry) * (order.side === "Long" ? 1n : -1n) * leverage;
  if (diff <= -entry) return 0n;
  if (diff >= 5n * entry) return 6n * margin;
  return (
    margin +
    (diff >= 0n
      ? (diff * margin) / entry
      : -((-diff * margin + entry - 1n) / entry))
  );
}
