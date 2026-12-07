export { payout } from "./payoff.js";
const amounts = new Set([
  "balance",
  "margin",
  "reserve",
  "count",
  "entry",
  "exit",
  "paid",
  "realized",
  "leverage",
]);
export async function api(path, body) {
  const options =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body, (_, v) =>
            typeof v === "bigint" ? String(v) : v,
          ),
        };
  const res = await fetch(path, { ...options, cache: "no-store" });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text, (k, v) =>
      amounts.has(k) && v != null ? BigInt(v) : v,
    );
  } catch {
    throw Error("Demo service is unavailable.");
  }
  if (!res.ok) throw Error(data.error ?? "Demo request failed.");
  return data;
}
let starting;
export function demoState() {
  if (!starting)
    starting = api("/api/account").finally(() => {
      starting = undefined;
    });
  return starting;
}
export const openDemo = (o) => api("/api/open", o);
export const closeDemo = (id) => api("/api/close", { id });
export const resetDemo = (run) => api("/api/reset", { run });
export const priceDemo = (symbol) =>
  api("/api/quote?symbol=" + encodeURIComponent(symbol));
