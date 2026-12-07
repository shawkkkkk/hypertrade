import { formatEther, parseEther } from "ethers";
import { wallet, readStake, updateStake } from "./chain.js";
import { amount } from "./planner.js";

const el = (id) => document.getElementById(id);
const tokens = (value) => formatEther(value).replace(/\.0$/, "");
const labels = {
  stake: "Stake",
  activate: "Activate pending stake",
  withdrawPending: "Withdraw pending stake",
  withdrawActive: "Withdraw active stake",
  claim: "Claim test USDC",
};

export function initStaking(model, showModal) {
  const status = el("stakeStatus"),
    panel = el("stakeAccount");
  const buttons = [...document.querySelectorAll("[data-stake]")];
  let version = 0,
    snapshot;
  async function refresh() {
    const current = ++version,
      s = wallet();
    snapshot = undefined;
    panel.hidden = true;
    el("refreshStake").hidden = true;
    if (model().mode !== "chain") {
      status.textContent =
        "Select Elysium testnet to try staking with test tokens. The 10,000 USDC trading simulation is independent.";
      return;
    }
    if (!s?.staking) {
      status.textContent = s?.exchange
        ? "Choose Staking test house above to set one up alongside your original trading house."
        : "Connect your wallet and set up a test house to try staking.";
      return;
    }
    el("refreshStake").hidden = false;
    status.textContent = "Reading your testnet stake…";
    try {
      const state = await readStake(s);
      if (version !== current || wallet() !== s) return;
      snapshot = { s, state };
      for (const key of ["Balance", "Pending", "Active", "Total"]) {
        el("stake" + key).textContent = tokens(state[key.toLowerCase()]);
      }
      el("stakeRewards").textContent = amount(state.rewards);
      for (const btn of buttons) {
        const action = btn.dataset.stake;
        btn.disabled =
          action === "activate"
            ? !state.pending || state.timestamp < state.readyAt
            : action === "claim"
              ? !state.rewards
              : action === "withdrawPending"
                ? !state.pending
                : action === "withdrawActive"
                  ? !state.active
                  : !state.balance;
      }
      status.textContent =
        state.pending && state.timestamp < state.readyAt
          ? "Pending stake can be activated " +
            new Date(Number(state.readyAt) * 1000).toLocaleString() +
            "."
          : "Elysium testnet · Test tokens only";
      panel.hidden = false;
    } catch (err) {
      if (version === current)
        status.textContent = err.reason || err.shortMessage || err.message;
    }
  }
  for (const button of buttons)
    button.onclick = () => {
      if (model().busy || !snapshot) return;
      const { s, state } = snapshot,
        action = button.dataset.stake;
      let value = 0n,
        detail;
      try {
        if (action === "claim")
          detail = amount(state.rewards) + " test USDC available to claim.";
        else if (action === "activate")
          detail =
            tokens(state.pending) +
            " test HYPERTRADE will start earning from future settlements.";
        else {
          const input = el("stakeValue").value.trim();
          if (!/^\d+(?:\.\d{1,18})?$/.test(input))
            throw Error("Enter a positive amount with up to 18 decimals.");
          value = parseEther(input);
          const available =
            action === "stake"
              ? state.balance
              : action === "withdrawActive"
                ? state.active
                : state.pending;
          if (value <= 0n || value > available)
            throw Error("Amount exceeds the available balance or is zero.");
          detail =
            tokens(value) +
            " test HYPERTRADE. " +
            (action === "stake"
              ? "Your pending stake will be eligible for activation in 24 hours."
              : "Tokens return to this wallet.");
        }
        const p = document.createElement("p");
        p.textContent = detail;
        showModal(labels[action], labels[action], [p], (progress) =>
          updateStake(s, action, value, progress),
        );
      } catch (err) {
        status.textContent = err.message;
      }
    };
  el("refreshStake").onclick = refresh;
  return { refresh };
}
