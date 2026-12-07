import { Contract, JsonRpcProvider, isAddress } from "ethers";
import { api } from "./demo.js";
import { amount } from "./planner.js";
import { markets } from "./markets.js";
const route =
  "(address owner,uint8 market,bool isLong,uint16 leverage,uint64 entry,uint64 openedAt,uint256 margin,uint256 count,uint256 closed)";
const abi = [
  "function publicCounts() view returns(uint256,uint256,uint256)",
  "function traderPage(uint256,uint256) view returns(address[],(uint256 settledMargin,uint256 paid,uint256 closes)[])",
  "function openPage(uint256,uint256) view returns(uint256[]," + route + "[])",
  "function historyPage(uint256,uint256) view returns((uint256 id,uint256 margin,uint256 paid,uint256 count,uint64 price,uint64 time)[]," +
    route +
    "[])",
];
const $ = (id) => document.getElementById(id);
function n(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const currency = (v) => (v < 0n ? "−" : "") + amount(v < 0n ? -v : v) + " USDC";
const when = (t) =>
  new Date(t).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
let provider;
async function chainRows(address, tab, page) {
  if (!isAddress(address))
    throw Error(
      "Enter an Elysium testnet exchange address to see its public records.",
    );
  provider ??= new JsonRpcProvider(
    "https://testnet-rpc.elysium.kinetiq.xyz",
    99801,
  );
  const ex = new Contract(address, abi, provider),
    block = await provider.getBlockNumber(),
    overrides = { blockTag: block };
  const counts = await ex.publicCounts(overrides);
  if (tab === "leaderboard") {
    const rows = [];
    for (let i = 0n; i < counts[0]; i += 64n) {
      const [owners, stats] = await ex.traderPage(i, 64, overrides);
      for (let j = 0; j < owners.length; j++)
        if (stats[j].closes > 0n)
          rows.push({
            trader: owners[j],
            realized: stats[j].paid - stats[j].settledMargin,
            closed: stats[j].closes,
          });
    }
    rows.sort((a, b) =>
      a.realized !== b.realized
        ? a.realized > b.realized
          ? -1
          : 1
        : a.trader.localeCompare(b.trader),
    );
    return {
      rows: rows.slice(page * 25, page * 25 + 25),
      more: rows.length > page * 25 + 25,
    };
  }
  const isOpen = tab === "positions";
  const [items, routes] = await ex[isOpen ? "openPage" : "historyPage"](
    page * 25,
    25,
    overrides,
  );
  return {
    rows: routes.map((r, i) => {
      const fill = items[i];
      const extra = r.margin % r.count;
      const consumed =
        (r.margin / r.count) * r.closed + (r.closed < extra ? r.closed : extra);
      return {
        trader: r.owner,
        symbol: markets[r.market]?.symbol ?? "Unknown",
        side: r.isLong ? "Long" : "Short",
        leverage: r.leverage,
        margin: isOpen ? r.margin - consumed : fill.margin,
        count: isOpen ? r.count - r.closed : fill.count,
        paid: isOpen ? null : fill.paid,
        openedAt: Number(r.openedAt) * 1000,
        closedAt: isOpen ? null : Number(fill.time) * 1000,
      };
    }),
    more: counts[isOpen ? 1 : 2] > BigInt(page * 25 + 25),
  };
}
export function initBoard(mode, currentHouse) {
  let tab = "leaderboard",
    page = 0,
    filter = "",
    version = 0;
  async function refresh() {
    const v = ++version,
      chain = mode() === "chain",
      table = $("boardTable"),
      input = $("houseAddress");
    $("houseLookup").hidden = !chain;
    if (chain && !input.value && currentHouse()) input.value = currentHouse();
    $("boardSource").textContent = chain
      ? "Elysium testnet · confirmed house records · read-only access"
      : "Shared demo · virtual USDC · rankings use realized P&L from the current run";
    document.querySelectorAll("[data-board]").forEach((b) => {
      b.classList.toggle("selected", b.dataset.board === tab);
      b.setAttribute("aria-pressed", b.dataset.board === tab);
    });
    $("boardFilter").replaceChildren();
    if (filter && !chain) {
      const clear = n("button", "All traders · clear filter", "secondary");
      clear.onclick = () => {
        filter = "";
        page = 0;
        refresh();
      };
      $("boardFilter").append(clear);
    }
    table.replaceChildren(n("div", "Loading records…", "empty"));
    $("prevPage").disabled = true;
    $("nextPage").disabled = true;
    $("pageNum").textContent = "";
    try {
      if (chain && !input.value) {
        table.replaceChildren(
          n(
            "p",
            "Open a shared house link or enter its exchange address. Anyone can view the leaderboard, history and positions without connecting a wallet.",
            "empty",
          ),
        );
        return;
      }
      const data = chain
        ? await chainRows(input.value.trim(), tab, page)
        : await api(
            "/api/public?" +
              new URLSearchParams({
                tab,
                page,
                ...(filter ? { trader: filter } : {}),
              }),
          );
      if (v !== version) return;
      const leaderboard = tab === "leaderboard",
        isOpen = tab === "positions",
        headers = leaderboard
          ? ["Rank", "Trader", "Realized P&L", "Settlements"]
          : [
              "Trader",
              "Market",
              "Side",
              "Positions",
              "Margin",
              isOpen ? "Exposure" : "Realized P&L",
              isOpen ? "Opened" : "Settled",
            ];
      table.replaceChildren();
      if (!data.rows.length)
        table.append(
          n(
            "p",
            leaderboard
              ? "No settled trades in this ranking yet."
              : isOpen
                ? "No positions are open."
                : "No trades have settled yet.",
            "empty",
          ),
        );
      else {
        const t = n("table"),
          head = n("thead"),
          hr = n("tr"),
          body = n("tbody");
        headers.forEach((h) => hr.append(n("th", h)));
        head.append(hr);
        t.append(head, body);
        table.append(t);
        data.rows.forEach((r, i) => {
          const tr = n("tr");
          const trader = r.trader;
          const who = n(
            !chain ? "button" : "span",
            trader.slice(0, 7) + "…" + trader.slice(-4),
            !chain ? "traderlink" : "posid",
          );
          who.title = trader;
          if (!chain)
            who.onclick = () => {
              filter = trader;
              page = 0;
              tab = tab === "leaderboard" ? "history" : tab;
              refresh();
            };
          if (leaderboard) tr.append(n("td", String(page * 25 + i + 1)));
          const td = n("td");
          td.append(who);
          tr.append(td);
          const values = leaderboard
            ? [currency(r.realized), r.closed.toString()]
            : [
                r.symbol,
                r.side + " · " + r.leverage + "×",
                r.count.toString(),
                currency(r.margin),
                isOpen
                  ? "$" + amount(r.margin * r.leverage)
                  : currency(r.paid - r.margin),
                when(isOpen ? r.openedAt : r.closedAt),
              ];
          for (const x of values) tr.append(n("td", x));
          body.append(tr);
        });
      }
      $("prevPage").disabled = !page;
      $("nextPage").disabled = !data.more;
      $("pageNum").textContent = "Page " + (page + 1);
      if (chain && isAddress(input.value.trim())) {
        const u = new URL(location.href);
        u.searchParams.set("house", input.value.trim());
        u.hash = "public";
        const a = n("a", "Share this house", "traderlink");
        a.href = u.href;
        $("boardFilter").append(a);
      }
    } catch (err) {
      if (v === version)
        table.replaceChildren(n("p", err.shortMessage ?? err.message, "empty"));
    }
  }
  document.querySelectorAll("[data-board]").forEach(
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.board;
        page = 0;
        refresh();
      }),
  );
  $("prevPage").onclick = () => {
    if (page) page--;
    refresh();
  };
  $("nextPage").onclick = () => {
    page++;
    refresh();
  };
  $("refreshBoard").onclick = refresh;
  $("loadHouse").onclick = () => {
    page = 0;
    refresh();
  };
  return {
    refresh,
    reset() {
      filter = "";
      page = 0;
      refresh();
    },
  };
}
