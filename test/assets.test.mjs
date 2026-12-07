import test from "node:test";
import assert from "node:assert/strict";
import { Interface, getAddress, id } from "ethers";
import { verifyAssets } from "../scripts/verify-assets.mjs";

const token = getAddress("0x" + "12".repeat(20));
const creator = getAddress("0x" + "34".repeat(20));
const factory = getAddress("0x" + "56".repeat(20));
const pool = id("demo pool"),
  tx = id("demo receipt"),
  blockHash = id("block");
const event = new Interface([
  "event TokenLaunched(address indexed token,address indexed creator,bytes32 indexed poolId,uint256 configId,address quote,bool quoteIsCurrency0,uint256 supply,int24 startTick,address feeRecipient,bool feeLocked,uint256 firstBuyIn,uint256 firstBuyOut)",
]);
const log = {
  address: factory,
  ...event.encodeEventLog("TokenLaunched", [
    token,
    creator,
    pool,
    1,
    creator,
    false,
    10n ** 27n,
    -200,
    creator,
    false,
    0,
    0,
  ]),
};
const identity = { token, creator, tx };
const calls = [
  ["decimals()", "uint8"],
  ["l1Address()", "address"],
  ["FACTORY()", "bytes32"],
  ["get(bytes32)", "address"],
  ["creator()", "address"],
  ["factory()", "address"],
  ["poolId()", "bytes32"],
  ["symbol()", "string"],
];
const iface = new Interface(
  calls.map(
    ([name, type]) => "function " + name + " view returns(" + type + ")",
  ),
);
function fixture(options = {}) {
  return async (method, params) => {
    switch (method) {
      case "eth_chainId":
        return options.chain || "0x1863d";
      case "eth_getBlockByNumber":
        return {
          number:
            params[0] === "finalized" && options.unfinalized ? "0x1" : "0x20",
          hash: blockHash,
        };
      case "eth_getCode":
        return "0x6001";
      case "eth_getTransactionReceipt":
        return {
          status: "0x1",
          transactionHash: tx,
          blockHash: options.orphan ? id("old block") : blockHash,
          blockNumber: "0x10",
          logs: [options.foreignLog ? { ...log, address: creator } : log],
        };
      case "eth_call": {
        const fn = iface.getFunction(params[0].data.slice(0, 10));
        const results = {
          decimals: params[0].to === token ? 18 : 6,
          l1Address: options.wrongBridge
            ? creator
            : "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
          FACTORY: id("factory"),
          get: factory,
          creator,
          factory,
          poolId: pool,
          symbol: "HYPERTRADE",
        };
        return iface.encodeFunctionResult(fn, [results[fn.name]]);
      }
      default:
        throw Error("Unexpected RPC request " + method);
    }
  };
}

test("asset check binds the token to a finalized launch by the expected creator in the registry's factory", async () => {
  assert.equal((await verifyAssets(fixture(), identity)).poolId, pool);
  for (const [flag, error] of [
    ["unfinalized", /finality/],
    ["orphan", /canonical/],
    ["foreignLog", /matching/],
    ["wrongBridge", /USDC identity/],
  ]) {
    await assert.rejects(
      verifyAssets(fixture({ [flag]: true }), identity),
      error,
    );
  }
  await assert.rejects(
    verifyAssets(fixture(), { ...identity, creator: factory }),
    /matching/,
  );
  await assert.rejects(
    verifyAssets(fixture({ chain: "0x1" }), identity),
    /chain 99901/,
  );
  await assert.rejects(verifyAssets(fixture(), {}), /launch pending/);
});
