import { planOrder, amount, parseUSDC, legMargin, UNIT } from "./planner.js";
import { initStaking } from "./staking.js";
import { initBoard } from "./explorer.js";
import { markets } from "./markets.js";
import {
  demoState,
  openDemo,
  closeDemo,
  payout,
  priceDemo,
  resetDemo,
} from "./demo.js";
import {
  wallet,
  resetWallet,
  connect,
  setupHouse,
  chainReview,
  openChain,
  chainHistory,
  reconcile,
  closeChain,
  clientId,
} from "./chain.js";

const el = (id) => document.getElementById(id);
const dialog = el("modal");
const model = {
  side: "Long",
  mode: "demo",
  market: markets[0],
  view: "terminal",
  busy: false,
};
let confirmAction,
  refreshVersion = 0,
  modeVersion = 0;
const fmt = (n) => n.toLocaleString("en-US");
const message = (e) =>
  e?.reason ||
  e?.shortMessage ||
  e?.message ||
  "Action could not be completed.";
function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function readPlan() {
  const value = el("leverage").value.trim();
  if (!/^\d{1,4}$/.test(value))
    throw Error("Enter a whole-number leverage between 1 and 1,000.");
  return planOrder(parseUSDC(el("collateral").value), BigInt(value));
}
function compact(raw) {
  for (const [unit, label] of [
    [10n ** 15n, "Q"],
    [10n ** 12n, "T"],
    [10n ** 9n, "B"],
    [10n ** 6n, "M"],
  ]) {
    if (raw >= unit * UNIT * 1000n && label === "Q") return amount(raw);
    if (raw >= unit * UNIT && raw % (unit * UNIT) === 0n)
      return raw / (unit * UNIT) + label;
  }
  return amount(raw);
}
function render() {
  const m = model.market;
  el("coin").textContent = m.glyph;
  el("coin").style.background = m.color;
  el("direction").className = "badge " + model.side.toLowerCase();
  el("direction").textContent = m.symbol + " · " + model.side;
  document.querySelectorAll("[data-side]").forEach((b) => {
    const active = b.dataset.side === model.side;
    b.classList.toggle("selected", active);
    b.setAttribute("aria-pressed", active);
  });
  document.querySelectorAll("[data-lev]").forEach((b) => {
    const active = b.dataset.lev === el("leverage").value;
    b.classList.toggle("selected", active);
    b.setAttribute("aria-pressed", active);
  });
  const rows = el("rows"),
    bars = el("bars");
  rows.replaceChildren();
  bars.replaceChildren();
  try {
    const p = readPlan();
    el("slider").value = String(p.leverage);
    el("exposure").textContent =
      "$" +
      (amount(p.exposure).length > 18
        ? compact(p.exposure)
        : amount(p.exposure));
    el("positions").textContent = fmt(p.count);
    el("total").textContent = amount(p.total) + " USDC";
    el("splitLabel").textContent =
      p.count > 1n ? "Automatic split" : "Single position";
    const visible = Number(p.count > 6n ? 6n : p.count);
    for (let i = 0; i < visible; i++) {
      const index = p.count > 6n && i === 5 ? p.count - 1n : BigInt(i);
      const margin = legMargin(p, index),
        exposure = margin * p.leverage;
      const b = node("div", undefined, "bar");
      b.style.setProperty(
        "--height",
        Math.max(
          0.5,
          Number((exposure * 10000n) / (10_000_000n * UNIT)) / 100,
        ) + "%",
      );
      b.title = "Position " + fmt(index + 1n) + " · $" + amount(exposure);
      b.append(
        node(
          "span",
          p.count > 999n && i === 5
            ? "Last"
            : "P" + String(index + 1n).padStart(2, "0"),
        ),
      );
      bars.append(b);
      if (p.count > 6n && i === 5) {
        const skip = node("tr");
        const c = node(
          "td",
          fmt(p.count - 6n) + " equivalent positions omitted",
          "meta",
        );
        c.colSpan = 3;
        skip.append(c);
        rows.append(skip);
      }
      const tr = node("tr");
      tr.append(
        node("td", "#" + fmt(index + 1n).padStart(2, "0"), "posid"),
        node("td", amount(margin)),
        node("td", "$" + amount(exposure)),
      );
      rows.append(tr);
    }
    el("error").textContent = "";
    el("review").disabled = model.busy;
  } catch (err) {
    for (const key of ["exposure", "positions", "total", "splitLabel"])
      el(key).textContent = "—";
    el("error").textContent = message(err);
    el("review").disabled = true;
  }
}
function row(label, value) {
  const r = node("div", undefined, "summaryrow");
  r.append(node("span", label), node("b", value));
  return r;
}
function showModal(title, label, content, action) {
  el("modalTitle").textContent = title;
  el("details").replaceChildren(...content);
  el("confirm").textContent = label;
  el("modalError").textContent = "";
  confirmAction = action;
  dialog.showModal();
  el("confirm").focus();
}
function setBusy(isBusy) {
  model.busy = isBusy;
  el("confirm").disabled = isBusy;
  el("dismiss").disabled = isBusy;
  el("mode").disabled = isBusy;
  el("connect").disabled = isBusy;
  el("houseVariant").disabled = isBusy;
  render();
}
dialog.addEventListener("cancel", (event) => {
  if (model.busy) event.preventDefault();
});
el("dismiss").onclick = () => dialog.close();
el("confirm").onclick = async () => {
  if (model.busy || !confirmAction) return;
  const label = el("confirm").textContent;
  setBusy(true);
  el("modalError").textContent = "";
  try {
    await confirmAction((x) => {
      el("confirm").textContent = x;
    });
    dialog.close();
    await updateNetwork();
    await renderActivity();
  } catch (err) {
    el("modalError").textContent = message(err);
  } finally {
    setBusy(false);
    el("confirm").textContent = label;
  }
};
async function review(event) {
  event.preventDefault();
  if (model.busy) return;
  const mode = model.mode;
  try {
    const plan = readPlan();
    const o = {
      id: clientId(),
      margin: plan.total,
      leverage: plan.leverage,
      side: model.side,
      symbol: model.market.symbol,
      count: plan.count,
      entry: parseUSDC(model.market.sample),
    };
    const isDemo = mode === "demo";
    setBusy(true);
    let q;
    if (isDemo) {
      const account = await demoState();
      const available = account.reserve;
      if (plan.total > account.balance)
        throw Error(
          "Available demo balance is " +
            amount(account.balance) +
            " USDC. The split above previews the full amount.",
        );
      const snapshot = await priceDemo(o.symbol);
      o.entry = snapshot.entry;
      o.quotedAt = snapshot.asOf;
      o.run = account.run;
      if (available < plan.reserve)
        throw Error(
          "The house can accept up to " +
            amount(available / 5n) +
            " USDC of collateral at its current reserve.",
        );
    }
    if (!isDemo) q = await chainReview(o);
    const content = [
      row("Market", o.symbol + " / USD · " + o.side),
      row("Collateral", amount(o.margin) + " USDC"),
      row("Leverage", fmt(o.leverage) + "×"),
      row("Total exposure", "$" + amount(plan.exposure)),
      row("Positions", fmt(plan.count)),
      row(
        "Maximum profit",
        amount(
          !isDemo && wallet()?.staking
            ? plan.reserve - plan.reserve / 100n
            : plan.reserve,
        ) + " USDC",
      ),
      row(
        isDemo ? "Scenario entry" : "Entry price limit",
        "$" +
          (isDemo
            ? amount(o.entry)
            : amount(q.price * 10n ** BigInt(6 - q.scale))),
      ),
    ];
    if (!isDemo && wallet()?.staking)
      content.push(
        row(
          "Settlement fee",
          "1% of profit on a win. The house covers the fee on a loss.",
        ),
      );
    content.push(
      node(
        "p",
        isDemo
          ? "The simulated order opens at the shared scenario price when confirmed. The public demo board shows your positions under an anonymous trader ID."
          : "The test house opens every position in one transaction. A worse entry price reverts the order. Your wallet may first request an exact test USDC approval.",
      ),
    );
    showModal(
      "Review " + (isDemo ? "simulated" : "testnet") + " order",
      isDemo ? "Open simulated positions" : "Open testnet positions",
      content,
      async (progress) => {
        if (isDemo) await openDemo(o);
        else await openChain(o, q, progress);
        changeView("activity");
      },
    );
  } catch (err) {
    el("error").textContent = message(err);
    const msg = el("error").textContent;
    setBusy(false);
    el("error").textContent = msg;
    return;
  }
  setBusy(false);
}
el("ticket").addEventListener("submit", review);
function changeView(name) {
  model.view = name;
  updateNetwork();
  const titles = {
    terminal: "Order terminal",
    activity: "Activity",
    public: "Public data",
    staking: "Staking",
  };
  for (const view of Object.keys(titles)) el(view).hidden = view !== name;
  el("title").textContent = titles[name];
  el("crumb").textContent = name === "terminal" ? "Terminal" : titles[name];
  document
    .querySelectorAll("[data-view]")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  if (name === "activity") renderActivity();
  if (name === "public") board.refresh();
}
async function renderActivity() {
  const version = ++refreshVersion,
    mode = model.mode,
    isDemo = mode === "demo",
    box = el("history");
  if (model.view !== "activity") return;
  try {
    const orders = isDemo ? (await demoState()).orders : await chainHistory();
    if (version !== refreshVersion) return;
    el("activityMode").textContent = isDemo
      ? "Demo account · virtual USDC"
      : "Elysium testnet · this wallet";
    box.replaceChildren();
    if (!orders.length) {
      box.append(
        node(
          "p",
          "Your " +
            (isDemo ? "simulated" : "testnet") +
            " orders will appear here.",
          "empty",
        ),
      );
      return;
    }
    for (const o of orders) {
      const wrapper = node("div", undefined, "historyitem"),
        info = node("div"),
        button = node(
          "button",
          o.status === "open" ? "Close order" : "Check status",
          "secondary",
        );
      info.append(
        node(
          "b",
          o.symbol + " / USD · " + o.side + " · " + fmt(o.leverage) + "×",
        ),
        node(
          "small",
          amount(o.margin) +
            " USDC · " +
            fmt(o.count) +
            " position" +
            (o.count === 1n ? "" : "s") +
            " · " +
            o.status,
        ),
      );
      if (o.paid != null)
        info.append(node("small", "Settled " + amount(o.paid) + " USDC"));
      if (isDemo && o.status === "open") {
        const mark = node("small", "Reading simulated price…");
        mark.dataset.mark = o.symbol;
        mark.dataset.entry = o.entry;
        mark.dataset.margin = o.margin;
        mark.dataset.leverage = o.leverage;
        mark.dataset.side = o.side;
        info.append(mark);
      }
      wrapper.append(info);
      if (o.status === "open") {
        button.onclick = () => closeDialog(o, isDemo);
        wrapper.append(button);
      } else if (!isDemo && o.status === "awaiting receipt") {
        button.onclick = async () => {
          button.disabled = true;
          try {
            await reconcile(o.id);
            await renderActivity();
          } catch (err) {
            info.append(node("small", message(err)));
            button.disabled = false;
          }
        };
        wrapper.append(button);
      }
      box.append(wrapper);
    }
    if (isDemo) refreshMarks();
  } catch (err) {
    if (version === refreshVersion)
      box.replaceChildren(node("p", message(err), "empty"));
  }
}
async function closeDialog(o, isDemo) {
  const content = [
    row("Order", o.symbol + " · " + o.side),
    row("Collateral", amount(o.margin) + " USDC"),
  ];
  if (isDemo) {
    try {
      const snap = await priceDemo(o.symbol);
      content.push(
        row("Entry price", "$" + amount(o.entry)),
        row("Current simulated price", "$" + amount(snap.entry)),
        row("Estimated payout", amount(payout(o, snap.entry)) + " USDC"),
        node(
          "p",
          "Final payout uses the shared simulation price when confirmed.",
        ),
      );
      showModal("Close simulated order", "Settle simulation", content, () =>
        closeDemo(o.id),
      );
    } catch (err) {
      el("history").prepend(node("p", message(err), "error"));
    }
  } else {
    content.push(
      node(
        "p",
        "All remaining positions close at the current testnet oracle price. Minimum payout is zero. A new price observation is required after entry.",
      ),
    );
    showModal("Close testnet order", "Close at testnet price", content, () =>
      closeChain(o.id),
    );
  }
}
async function updateNetwork() {
  const v = ++modeVersion;
  const isDemo = model.mode === "demo",
    s = wallet();
  el("houseSwitcher").hidden = isDemo || !s?.hasLegacy;
  if (s?.hasLegacy) el("houseVariant").value = s.variant;
  el("profitTerm").textContent =
    !isDemo && s?.staking ? "4.95× collateral after fee" : "5× collateral";
  el("networkPanel").hidden = isDemo || model.view === "public";
  el("demoPanel").hidden = !isDemo;
  if (model.view === "staking") staking.refresh();
  el("footerMode").textContent =
    "Elysium workspace · " + (isDemo ? "Simulation" : "Testnet");
  el("modeHint").textContent = isDemo
    ? "Simulation uses virtual USDC."
    : "Testnet uses test USDC and test HYPE.";
  if (isDemo) {
    try {
      const demo = await demoState();
      if (v === modeVersion)
        el("demoBalance").textContent = amount(demo.balance) + " USDC";
      if (v === modeVersion)
        el("reserve").textContent = amount(demo.reserve) + " USDC";
    } catch {
      if (v === modeVersion) el("reserve").textContent = "Unavailable";
    }
    return;
  }
  el("reserve").textContent = "—";
  el("connect").hidden = false;
  if (!s) {
    el("networkStatus").textContent =
      "Elysium testnet · Connect a wallet to use test USDC.";
    el("connect").textContent = "Connect wallet";
    return;
  }
  if (!s.exchange) {
    el("networkStatus").textContent = s.setupPending
      ? "Test house deployment is awaiting confirmation."
      : "Connected · Create a house with test collateral and a funded test reserve.";
    el("connect").textContent = s.setupPending
      ? "Refresh deployment"
      : "Set up test house";
    return;
  }
  el("connect").hidden = true;
  el("networkStatus").textContent = "Reading test house…";
  try {
    const [balance, reserve] = await Promise.all([
      s.token.balanceOf(s.address),
      s.exchange.freeReserve(),
    ]);
    if (v === modeVersion)
      el("reserve").textContent = amount(reserve) + " test USDC";
    if (v === modeVersion)
      el("networkStatus").textContent =
        s.address.slice(0, 6) +
        "…" +
        s.address.slice(-4) +
        " · Test balance " +
        amount(balance) +
        " USDC · Free house reserve " +
        amount(reserve) +
        " USDC";
  } catch (err) {
    if (v === modeVersion) el("networkStatus").textContent = message(err);
  }
}
el("houseVariant").onchange = async () => {
  setBusy(true);
  try {
    await connect(el("houseVariant").value);
    await updateNetwork();
    await renderActivity();
  } catch (err) {
    el("networkStatus").textContent = message(err);
    if (wallet()?.variant) el("houseVariant").value = wallet().variant;
  } finally {
    setBusy(false);
  }
};
el("connect").onclick = async () => {
  if (model.busy) return;
  if (!wallet() || wallet().setupPending) {
    setBusy(true);
    try {
      await connect();
      await updateNetwork();
      await renderActivity();
    } catch (err) {
      el("networkStatus").textContent = message(err);
    } finally {
      setBusy(false);
    }
    return;
  }
  showModal(
    "Set up test house",
    "Deploy with test HYPE",
    [
      row("Network", "Elysium testnet · 99801"),
      row("Test staking tokens", "100,000 test HYPERTRADE"),
      row("Your test collateral", "1,000,000 test USDC"),
      row("Virtual house reserve", "25,000,000 test USDC"),
      node(
        "p",
        "This creates a new test exchange and token using test HYPE for gas. Prices come from the HyperCore testnet receiver. A missing or stale feed blocks trading.",
      ),
    ],
    async (progress) => {
      progress("Confirm test deployment…");
      await setupHouse();
    },
  );
};
el("market").replaceChildren(
  ...markets.map((m) => {
    const option = node("option", m.name + " / USD");
    option.value = m.symbol;
    return option;
  }),
);
el("market").onchange = () => {
  model.market = markets.find((m) => m.symbol === el("market").value);
  render();
};
el("collateral").oninput = render;
el("collateral").onblur = () => {
  try {
    el("collateral").value = amount(parseUSDC(el("collateral").value));
  } catch {}
};
el("leverage").oninput = render;
el("slider").oninput = () => {
  el("leverage").value = el("slider").value;
  render();
};
document.querySelectorAll("[data-lev]").forEach(
  (b) =>
    (b.onclick = () => {
      el("leverage").value = b.dataset.lev;
      render();
    }),
);
document.querySelectorAll("[data-side]").forEach(
  (b) =>
    (b.onclick = () => {
      model.side = b.dataset.side;
      render();
    }),
);
document
  .querySelectorAll("[data-view]")
  .forEach((b) => (b.onclick = () => changeView(b.dataset.view)));
document.querySelector(".brand").onclick = (e) => {
  e.preventDefault();
  changeView("terminal");
};
el("mode").onchange = async () => {
  model.mode = el("mode").value;
  if (model.view === "public") board.reset();
  render();
  await updateNetwork();
  await renderActivity();
};
function walletChanged() {
  resetWallet();
  if (dialog.open && !model.busy) dialog.close();
  updateNetwork();
  renderActivity();
}
window.ethereum?.on?.("accountsChanged", walletChanged);
window.ethereum?.on?.("chainChanged", walletChanged);
const staking = initStaking(() => model, showModal);
const board = initBoard(
  () => model.mode,
  () => wallet()?.exchange?.target,
);
el("reset").onclick = async () => {
  try {
    const acct = await demoState();
    showModal(
      "Reset demo balance",
      "Reset to 10,000 USDC",
      [
        row("New available balance", "10,000 virtual USDC"),
        node(
          "p",
          "This starts a new ranked run. Previous trades stay in public history. Close any open orders first.",
        ),
      ],
      () => resetDemo(acct.run),
    );
  } catch (err) {
    el("error").textContent = message(err);
  }
};
const link = new URL(location.href);
if (link.searchParams.has("house")) {
  model.mode = "chain";
  el("mode").value = "chain";
  el("houseAddress").value = link.searchParams.get("house");
}
if (link.searchParams.has("house") || link.hash === "#public")
  changeView("public");
else if (link.hash === "#staking") changeView("staking");
render();
updateNetwork();

let marksPending = false;
async function refreshMarks() {
  if (
    marksPending ||
    document.hidden ||
    model.mode !== "demo" ||
    model.view !== "activity"
  )
    return;
  const nodes = [...document.querySelectorAll("[data-mark]")];
  marksPending = true;
  try {
    await Promise.all(
      [...new Set(nodes.map((n) => n.dataset.mark))].map(async (symbol) => {
        try {
          const snap = await priceDemo(symbol);
          for (const n of nodes.filter((n) => n.dataset.mark === symbol)) {
            const d = n.dataset,
              m = BigInt(d.margin);
            const value = payout(
              {
                entry: BigInt(d.entry),
                margin: m,
                leverage: BigInt(d.leverage),
                side: d.side,
              },
              snap.entry,
            );
            n.textContent =
              "Simulated mark $" +
              amount(snap.entry) +
              " · Unrealized P&L " +
              amount(value - m) +
              " USDC";
          }
        } catch {
          for (const n of nodes.filter((n) => n.dataset.mark === symbol))
            n.textContent = "Simulated price unavailable";
        }
      }),
    );
  } finally {
    marksPending = false;
  }
}
setInterval(refreshMarks, 4000);
