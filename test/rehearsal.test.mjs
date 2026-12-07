import { before, beforeEach, after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import ganache from "ganache";
import {
  BrowserProvider,
  Contract,
  ContractFactory,
  MaxUint256,
  id,
  parseEther,
} from "ethers";
import { compile } from "../scripts/compile.mjs";

const U = 1_000_000n,
  deadline = 2n ** 63n;
const feedSource = `pragma solidity 0.8.30;
contract PriceFixture {
    uint64 public value = 1000000;
    uint64 public at;
    function set(uint64 price) external { value = price; at = uint64(block.timestamp); }
    function readingOf(uint32) external view returns (uint64,uint64,uint64,uint64) { return (value,1,at,at); }
}`;
let rpc,
  provider,
  trader,
  b,
  c,
  house,
  token,
  shares,
  feed,
  base,
  compiled,
  snap;
const send = async (tx) => (await tx).wait();
async function deploy(name, src, args = []) {
  const contract = compiled[src][name];
  const instance = await new ContractFactory(
    contract.abi,
    contract.evm.bytecode.object,
    trader,
  ).deploy(...args);
  return instance.waitForDeployment();
}
async function advance(seconds) {
  await rpc.request({ method: "evm_increaseTime", params: [seconds] });
  await rpc.request({ method: "evm_mine", params: [] });
}
async function deposit(signer, size) {
  await send(shares.connect(signer).approve(house.target, size));
  await send(house.connect(signer).stake(size));
}
async function open(label, margin = 100n * U, leverage = 10n) {
  await send(feed.set(1_000_000));
  const orderId = await house.nextId();
  await send(
    house.open(id(label), 0, true, leverage, margin, 1_000_000, deadline),
  );
  return orderId;
}
async function enableStake() {
  await deposit(b, parseEther("1"));
  await deposit(c, parseEther("3"));
  await advance(86_400);
  await send(house.connect(b).activate());
  await send(house.connect(c).activate());
}
before(async () => {
  rpc = ganache.provider({
    logging: { quiet: true },
    chain: { chainId: 31337 },
    miner: { timestampIncrement: 1 },
  });
  provider = new BrowserProvider(rpc);
  provider.pollingInterval = 10;
  [trader, b, c] = await Promise.all(
    [0, 1, 2].map((i) => provider.getSigner(i)),
  );
  compiled = compile({ "PriceFixture.sol": { content: feedSource } });
  feed = await deploy("PriceFixture", "PriceFixture.sol");
  const setup = await deploy("StakingTestHouse", "Testnet.sol", [
    feed.target,
    [0, 1, 2, 3, 4, 5],
  ]);
  house = new Contract(
    await setup.exchange(),
    compiled["RehearsalHouse.sol"].RehearsalHouse.abi,
    trader,
  );
  token = new Contract(
    await setup.token(),
    compiled["Testnet.sol"].TestUSDC.abi,
    trader,
  );
  shares = new Contract(
    await setup.stakingToken(),
    compiled["Testnet.sol"].TestHypertradeToken.abi,
    trader,
  );
  assert.equal(await house.stakeToken(), shares.target);
  await send(house.acceptOwnership());
  base = await house.freeReserve();
  for (const signer of [b, c]) {
    await send(house.setAdmission(signer.address, deadline));
    await send(shares.transfer(signer.address, parseEther("10")));
  }
  await send(token.approve(house.target, MaxUint256));
});
beforeEach(async () => {
  snap = await rpc.request({ method: "evm_snapshot", params: [] });
});
afterEach(async () => {
  await rpc.request({ method: "evm_revert", params: [snap] });
});
after(async () => {
  if (rpc) await rpc.disconnect();
});

test("winner and liquidation fees pay active stakes 1:3 while customer and house balances reconcile", async () => {
  await enableStake();
  const balance = await token.balanceOf(trader.address);
  const winner = await open("winner");
  await send(feed.set(1_100_000)); // 100 USDC gross profit.
  await assert.rejects(
    house.close.staticCall(winner, 1, 200n * U, deadline),
    /payout below minimum/,
  );
  await send(house.close(winner, 1, 199n * U, deadline));
  assert.equal(await token.balanceOf(trader.address), balance + 99n * U);
  assert.equal(await house.freeReserve(), base - 100n * U);
  const loser = await open("loss");
  await send(feed.set(900_000));
  await send(house.setAcceptingOrders(false));
  await send(house.setAdmission(b.address, 0));
  await send(house.connect(c).liquidate(loser));
  assert.equal(await house.claimable(b.address), U / 2n);
  assert.equal(await house.claimable(c.address), (3n * U) / 2n);
  assert.equal(await house.rewardReserve(), 2n * U);
  assert.equal(
    await token.balanceOf(house.target),
    (await house.freeReserve()) + 2n * U,
  );
  await send(house.connect(b).unstake(parseEther("1"), 0));
  await send(house.connect(b).claim());
  await assert.rejects(house.connect(b).claim.staticCall(), /no rewards/);
  await send(house.connect(c).claim());
  assert.equal(await token.balanceOf(b.address), U / 2n);
  assert.equal(await token.balanceOf(house.target), await house.freeReserve());
  const [, results] = await house.traderPage(0, 64);
  assert.equal(results[0].paid, 199n * U);
  assert.equal(results[0].settledMargin, 200n * U);
});

test("pending tokens can leave at once, cannot collect past fees, and conserve fractional rewards", async () => {
  await deposit(b, parseEther("1"));
  await assert.rejects(house.connect(b).activate.staticCall(), /not ready/);
  await send(house.connect(b).unstake(0, parseEther("0.5")));
  const early = await open("early");
  await send(feed.set(900_000));
  await send(house.liquidate(early));
  assert.equal(await house.rewardReserve(), 0n);
  await advance(86_400);
  await send(house.connect(b).activate());
  assert.equal(await house.claimable(b.address), 0n);
  await deposit(c, parseEther("0.5"));
  await advance(86_400);
  await send(house.connect(c).activate());
  // 10 USDC at 1x moving 10 price units realizes 100 micro-USDC; the fee is one micro-USDC.
  for (const label of ["one", "two"]) {
    const order = await open(label, 10n * U, 1n);
    await send(feed.set(1_000_010));
    await send(house.close(order, 1, 0, deadline));
    if (label === "one") {
      assert.equal(await house.claimable(b.address), 0n);
      await send(house.connect(b).unstake(1, 0)); // force a checkpoint between distributions
    }
  }
  assert.equal(await house.claimable(c.address), 1n);
  assert.ok(
    (await house.claimable(b.address)) + (await house.claimable(c.address)) <=
      (await house.rewardReserve()),
  );
});

test("risk limits cover the entire split order, partial exits release exposure and pause only blocks entry", async () => {
  const margin = 20_000n * U + 1n,
    notional = margin * 1000n;
  await send(house.setLimit(0, true, notional));
  await assert.rejects(house.connect(b).setLimit.staticCall(0, true, 10));
  const group = await open("split", margin, 1000n);
  const order = await house.orders(group);
  assert.equal(order.count, 3n);
  assert.equal(await house.openNotional(0, true), notional);
  await assert.rejects(
    house.open.staticCall(
      id("overflow"),
      0,
      true,
      1,
      10n * U,
      1_000_000,
      deadline,
    ),
    /exposure limit/,
  );
  await send(house.setAcceptingOrders(false));
  await send(house.setAdmission(trader.address, 0));
  await assert.rejects(house.stake.staticCall(1), /admission closed/);
  await send(feed.set(1_000_001));
  await send(house.close(group, 1, 0, deadline));
  const [legMargin] = await house.leg(group, 0);
  assert.equal(await house.openNotional(0, true), (margin - legMargin) * 1000n);
  await send(house.close(group, 2, 0, deadline));
  assert.equal(await house.openNotional(0, true), 0n);
  assert.equal(await token.balanceOf(house.target), await house.freeReserve());
  assert.equal(await house.rewardReserve(), 0n);
});

test("a fresh rehearsal requires explicit admission and exposure capacity and rejects stale prices", async () => {
  const adapter = await deploy("ReceiverFeed", "Testnet.sol", [
    feed.target,
    [0, 1, 2, 3, 4, 5],
  ]);
  const staged = await deploy("RehearsalHouse", "RehearsalHouse.sol", [
    token.target,
    adapter.target,
    10,
    shares.target,
    trader.address,
  ]);
  assert.equal(await staged.acceptingOrders(), false);
  assert.equal(await staged.notionalLimit(0, true), 0n);
  assert.equal(await staged.admittedUntil(trader.address), 0n);
  await send(feed.set(1_000_000));
  await advance(11);
  await assert.rejects(house.quote(0), /stale quote/);
});

test("one profitable split order charges the same micro-USDC fee for batched and separate closes", async () => {
  await enableStake();
  const margin = 20_000n * U + 56_789n;
  const orderId = await open("carry", margin, 1000n);
  await send(feed.set(1_000_001));
  const count = (await house.orders(orderId)).count;
  const fork = await rpc.request({ method: "evm_snapshot", params: [] });
  await send(house.close(orderId, count, 0, deadline));
  const batched = await house.rewardReserve();
  await rpc.request({ method: "evm_revert", params: [fork] });
  let grossProfit = 0n;
  for (let index = 0n; index < count; index++) {
    const [leg] = await house.leg(orderId, index);
    grossProfit += leg / 1000n;
    await send(house.close(orderId, 1, 0, deadline));
  }
  assert.equal(await house.rewardReserve(), grossProfit / 100n);
  assert.equal(await house.rewardReserve(), batched);
});
