import {
  Interface,
  ZeroAddress,
  getAddress,
  isHexString,
  toQuantity,
} from "ethers";
import { pathToFileURL } from "node:url";

const USDC = getAddress("0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65");
const L1_USDC = getAddress("0xb88339cb7199b77e23db6e890353e22632ba630f");
const REGISTRY = getAddress("0xf1e2fa75422f889e565f3142bdbf60b28dce2aa7");
const launch = new Interface([
  "event TokenLaunched(address indexed token,address indexed creator,bytes32 indexed poolId,uint256 configId,address quote,bool quoteIsCurrency0,uint256 supply,int24 startTick,address feeRecipient,bool feeLocked,uint256 firstBuyIn,uint256 firstBuyOut)",
]);
const views = new Interface([
  "function decimals() view returns(uint8)",
  "function l1Address() view returns(address)",
  "function FACTORY() view returns(bytes32)",
  "function get(bytes32) view returns(address)",
  "function creator() view returns(address)",
  "function factory() view returns(address)",
  "function poolId() view returns(bytes32)",
  "function symbol() view returns(string)",
]);
function requireThat(test, message) {
  if (!test) throw Error(message);
}

export async function verifyAssets(rpc, identity, report = () => {}) {
  requireThat(
    BigInt(await rpc("eth_chainId", [])) === 99901n,
    "Expected Elysium mainnet, chain 99901.",
  );
  const read = async (to, name, block, args = []) => {
    const data = views.encodeFunctionData(name, args);
    return views.decodeFunctionResult(
      name,
      await rpc("eth_call", [{ to, data }, block]),
    )[0];
  };
  const code = async (to, block) =>
    requireThat(
      !/^0x0*$/.test(await rpc("eth_getCode", [to, block])),
      "Missing contract code at " + to,
    );
  const head = await rpc("eth_getBlockByNumber", ["latest", false]);
  const block = head.number;
  await code(USDC, block);
  requireThat(
    (await read(USDC, "decimals", block)) === 6n &&
      (await read(USDC, "l1Address", block)) === L1_USDC,
    "USDC identity mismatch.",
  );
  await code(REGISTRY, block);
  const factoryAt = async (tag) =>
    read(REGISTRY, "get", tag, [await read(REGISTRY, "FACTORY", tag)]);
  const factory = await factoryAt(block);
  requireThat(factory !== ZeroAddress, "Empty factory registry entry.");
  await code(factory, block);
  report({
    chain: 99901,
    block: BigInt(block).toString(),
    collateral: USDC,
    montraRegistry: REGISTRY,
    factory,
  });
  requireThat(
    identity.token && identity.creator && identity.tx,
    "Token launch pending. Supply the expected HYPERTRADE_TOKEN, HYPERTRADE_CREATOR and HYPERTRADE_LAUNCH_TX to verify it.",
  );
  const token = getAddress(identity.token),
    creator = getAddress(identity.creator);
  requireThat(
    token !== ZeroAddress &&
      creator !== ZeroAddress &&
      isHexString(identity.tx, 32),
    "Invalid launch identity.",
  );
  const receipt = await rpc("eth_getTransactionReceipt", [identity.tx]);
  requireThat(
    receipt &&
      BigInt(receipt.status) === 1n &&
      receipt.transactionHash.toLowerCase() === identity.tx.toLowerCase(),
    "Missing or unsuccessful launch receipt.",
  );
  const finalized = await rpc("eth_getBlockByNumber", ["finalized", false]);
  requireThat(
    finalized && BigInt(receipt.blockNumber) <= BigInt(finalized.number),
    "Launch is awaiting finality.",
  );
  const launchBlock = toQuantity(BigInt(receipt.blockNumber));
  const canonical = await rpc("eth_getBlockByNumber", [launchBlock, false]);
  requireThat(
    canonical && canonical.hash === receipt.blockHash,
    "Launch receipt is off the canonical chain.",
  );
  const launchFactory = await factoryAt(launchBlock);
  await code(launchFactory, launchBlock);
  const topic = launch.getEvent("TokenLaunched").topicHash;
  const matches = receipt.logs
    .filter(
      (log) =>
        !log.removed &&
        getAddress(log.address) === launchFactory &&
        log.topics[0] === topic,
    )
    .map((log) => launch.parseLog(log).args)
    .filter((args) => args.token === token && args.creator === creator);
  requireThat(
    matches.length === 1 && matches[0].supply > 0n,
    "No unique matching Montra launch.",
  );
  const tag = finalized.number;
  await code(token, tag);
  requireThat(
    (await read(token, "creator", tag)) === creator &&
      (await read(token, "factory", tag)) === launchFactory &&
      (await read(token, "poolId", tag)) === matches[0].poolId &&
      (await read(token, "symbol", tag)) === "HYPERTRADE" &&
      (await read(token, "decimals", tag)) === 18n,
    "Token metadata or launch provenance mismatch.",
  );
  return {
    token,
    creator,
    poolId: matches[0].poolId,
    launchFactory,
    launchTx: identity.tx,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const endpoint = process.env.ELYSIUM_RPC || "https://rpc.elysium.kinetiq.xyz";
  let next = 0;
  const rpc = async (method, params) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++next, method, params }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw Error("RPC HTTP " + response.status);
    const reply = await response.json();
    if (reply.error) throw Error(method + ": " + reply.error.message);
    return reply.result;
  };
  try {
    const result = await verifyAssets(
      rpc,
      {
        token: process.env.HYPERTRADE_TOKEN,
        creator: process.env.HYPERTRADE_CREATOR,
        tx: process.env.HYPERTRADE_LAUNCH_TX,
      },
      (info) => console.log(JSON.stringify(info, null, 2)),
    );
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
