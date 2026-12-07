import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import ganache from "ganache";
import {
  BrowserProvider,
  Contract,
  ContractFactory,
  id,
  ZeroAddress,
} from "ethers";
import { compile } from "../scripts/compile.mjs";
import { planOrder, legMargin, UNIT } from "../src/planner.js";

const mocks = {
  "Receiver.sol": {
    content: `// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract Receiver {
 struct Tick{uint64 price;uint64 at;}
 mapping(uint32=>Tick) public ticks;
 function set(uint32 market,uint64 px,uint64 at) external{ticks[market]=Tick(px,at);}
 function readingOf(uint32 market) external view returns(uint64,uint64,uint64,uint64){Tick memory v=ticks[market];return(v.price,1,v.at,v.at);}
}`,
  },
};
let raw,
  provider,
  owner,
  other,
  exchange,
  token,
  receiver,
  now,
  contracts,
  orderId;
const ids = [3, 4, 159, 0, 88, 41],
  deadline = 2n ** 63n;
async function deploy(src, name, ...args) {
  const artifact = contracts[src][name];
  const c = await new ContractFactory(
    artifact.abi,
    artifact.evm.bytecode.object,
    owner,
  ).deploy(...args);
  await c.waitForDeployment();
  return c;
}
async function tick(index, px, age = 0) {
  await raw.request({ method: "evm_increaseTime", params: [2] });
  await raw.request({ method: "evm_mine", params: [] });
  const block = await raw.request({
    method: "eth_getBlockByNumber",
    params: ["latest", false],
  });
  now = Number(BigInt(block.timestamp));
  await (await receiver.set(ids[index], px, now - age)).wait();
}
before(async () => {
  raw = ganache.provider({
    logging: { quiet: true },
    chain: { chainId: 31337 },
    wallet: { totalAccounts: 3 },
  });
  provider = new BrowserProvider(raw);
  provider.pollingInterval = 20;
  owner = await provider.getSigner(0);
  other = await provider.getSigner(1);
  contracts = compile(mocks);
  receiver = await deploy("Receiver.sol", "Receiver");
  const house = await deploy("Testnet.sol", "TestHouse", receiver.target, ids);
  token = new Contract(
    await house.token(),
    contracts["Testnet.sol"].TestUSDC.abi,
    owner,
  );
  exchange = new Contract(
    await house.exchange(),
    contracts["Hypertrade.sol"].Hypertrade.abi,
    owner,
  );
  await (await token.approve(exchange.target, 1_000_000n * UNIT)).wait();
});
after(async () => {
  if (raw) await raw.disconnect();
});
test("configured test house, six feeds and six-decimal collateral", async () => {
  assert.notEqual(exchange.target, ZeroAddress);
  assert.equal(await token.decimals(), 6n);
  assert.equal(await exchange.freeReserve(), 25_000_000n * UNIT);
  for (let i = 0; i < 6; i++) {
    await tick(i, 1000000 + i);
    assert.equal((await exchange.quote(i))[0], BigInt(1000000 + i));
  }
});
test("atomic open, on-chain split parity, stable client ID and exact margin transfer", async () => {
  const m = 50_000n * UNIT + 1n,
    l = 1000n;
  const p = planOrder(m, l);
  await tick(0, 1000000);
  const args = [id("first"), 0, true, l, m, 1000000, deadline];
  const balance = await token.balanceOf(await owner.getAddress());
  orderId = await exchange.nextId();
  await (await exchange.open(...args)).wait();
  const r = await exchange.orders(orderId);
  assert.equal(r.count, 6n);
  assert.equal(balance - (await token.balanceOf(await owner.getAddress())), m);
  assert.equal(r.count, p.count);
  for (let i = 0n; i < p.count; i++)
    assert.equal((await exchange.leg(orderId, i))[0], legMargin(p, i));
  await assert.rejects(exchange.open.staticCall(...args));
  await assert.rejects(exchange.close.staticCall(orderId, 1n, 0, deadline));
});
test("partial close, price limit, ownership and permissionless liquidation pay the owner", async () => {
  await tick(0, 1000100);
  await assert.rejects(
    exchange.connect(other).close.staticCall(orderId, 1, 0, deadline),
  );
  await assert.rejects(exchange.liquidate.staticCall(orderId));
  await assert.rejects(
    exchange.close.staticCall(orderId, 1, 10n ** 18n, deadline),
  );
  await (await exchange.close(orderId, 1, 0, deadline)).wait();
  assert.equal((await exchange.orders(orderId)).closed, 1n);
  await tick(0, 999000);
  await (await exchange.connect(other).liquidate(orderId)).wait();
  const r = await exchange.orders(orderId);
  assert.equal(r.closed, r.count);
  assert.equal(
    await token.balanceOf(exchange.target),
    await exchange.freeReserve(),
  );
});
test("shorts settle fully from the pre-funded house even past the maximum profit", async () => {
  const m = 2000n * UNIT;
  await tick(2, 1000000);
  const i = await exchange.nextId(),
    trader = await owner.getAddress(),
    old = await token.balanceOf(trader);
  await (
    await exchange.open(id("short"), 2, false, 1000, m, 1000000, deadline)
  ).wait();
  await tick(2, 990000);
  await (await exchange.close(i, 1, m * 6n, deadline)).wait();
  assert.equal(await token.balanceOf(trader), old + 5n * m);
  assert.equal(
    await token.balanceOf(exchange.target),
    await exchange.freeReserve(),
  );
});
test("no partial transfer on stale feed, missing feed, inadequate reserve or changed entry", async () => {
  await tick(1, 1000, 400);
  const old = await token.balanceOf(exchange.target);
  await assert.rejects(
    exchange.open.staticCall(
      id("stale"),
      1,
      true,
      10,
      100n * UNIT,
      1000,
      deadline,
    ),
  );
  await tick(1, 1000);
  await assert.rejects(
    exchange.open.staticCall(
      id("limit"),
      1,
      true,
      10,
      100n * UNIT,
      999,
      deadline,
    ),
  );
  await assert.rejects(
    exchange.open.staticCall(
      id("house"),
      1,
      true,
      10,
      9_000_000n * UNIT,
      1000,
      deadline,
    ),
  );
  await assert.rejects(
    exchange.open.staticCall(
      id("market"),
      6,
      true,
      10,
      100n * UNIT,
      1000,
      deadline,
    ),
  );
  assert.equal(await token.balanceOf(exchange.target), old);
});

test("public pages reconstruct realized results, grouped positions and settlement history without a wallet", async () => {
  const [owners, stats] = await exchange.traderPage(0, 64);
  assert.equal(owners.length, 1);
  assert.equal(stats[0].closes, 3n);
  const [fills, routes] = await exchange.historyPage(0, 64);
  assert.equal(fills.length, 3);
  assert.equal(fills[0].paid, 12_000n * UNIT);
  assert.equal(routes[0].market, 2n);
  assert.equal(
    stats[0].paid,
    fills.reduce((sum, x) => sum + x.paid, 0n),
  );
  assert.equal(
    stats[0].settledMargin,
    fills.reduce((sum, x) => sum + x.margin, 0n),
  );
  assert.equal((await exchange.openPage(0, 25))[0].length, 0);
  await tick(3, 1000000);
  await (
    await exchange.open(
      id("public-order"),
      3,
      true,
      1000,
      20_000n * UNIT,
      1000000,
      deadline,
    )
  ).wait();
  const [, open] = await exchange.openPage(0, 25);
  assert.equal(open[0].market, 3n);
  assert.equal(open[0].count, 2n);
  await assert.rejects(exchange.historyPage(0, 65));
});
