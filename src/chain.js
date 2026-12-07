import {
  BrowserProvider,
  Contract,
  ContractFactory,
  ZeroAddress,
  hexlify,
  randomBytes,
  isAddress,
} from "ethers";
import { markets } from "./markets.js";
import { edit, read } from "./storage.js";
import factory from "./generated-house.json";
const CHAIN = 99801n;
const RECEIVER = "0x12DdFB5e2Bf3544B5BE0Ac5aC9437d3c81fAdF47";
const HOUSE = [
  "function exchange() view returns(address)",
  "function token() view returns(address)",
  "function stakingToken() view returns(address)",
];
const EXCHANGE = [
  "function quote(uint8) view returns(uint64 price,uint64 observedAt)",
  "function freeReserve() view returns(uint256)",
  "function acceptingOrders() view returns(bool)",
  "function admittedUntil(address) view returns(uint64)",
  "function notionalLimit(uint8,bool) view returns(uint256)",
  "function openNotional(uint8,bool) view returns(uint256)",
  "function collateral() view returns(address)",
  "function open(bytes32,uint8,bool,uint16,uint256,uint64,uint64) returns(uint256)",
  "function close(uint256,uint256,uint256,uint64)",
  "function used(address,bytes32) view returns(bool)",
  "function orders(uint256) view returns(address owner,uint8 market,bool isLong,uint16 leverage,uint64 entry,uint64 openedAt,uint256 margin,uint256 count,uint256 closed)",
  "event Opened(uint256 indexed id,address indexed owner,bytes32 indexed clientId,uint256 count,uint256 margin)",
];
const TOKEN = [
  "function balanceOf(address) view returns(uint256)",
  "function allowance(address,address) view returns(uint256)",
  "function approve(address,uint256) returns(bool)",
];
let session;
export const clientId = () => hexlify(randomBytes(32));
export function wallet() {
  return session;
}
export function resetWallet() {
  session = undefined;
}
async function providerCheck(s) {
  if (
    !s ||
    (await window.ethereum.request({ method: "eth_chainId" })) !== "0x185d9"
  )
    throw Error("Connect to Elysium testnet (99801).");
  const [active] = await window.ethereum.request({ method: "eth_accounts" });
  if (active?.toLowerCase() !== s.address.toLowerCase())
    throw Error("Reconnect your selected wallet.");
}
export async function connect(variant) {
  if (!window.ethereum)
    throw Error("Open this site in a browser with an Ethereum wallet.");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  if (
    BigInt(await window.ethereum.request({ method: "eth_chainId" })) !== CHAIN
  ) {
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x185d9" }],
      });
    } catch (err) {
      if (Number(err.code) !== 4902) throw err;
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0x185d9",
            chainName: "Elysium Testnet",
            nativeCurrency: { name: "Test HYPE", symbol: "HYPE", decimals: 18 },
            rpcUrls: ["https://testnet-rpc.elysium.kinetiq.xyz"],
          },
        ],
      });
    }
  }
  const provider = new BrowserProvider(window.ethereum);
  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  const s = {
    provider,
    signer,
    address,
    key: "testnet:" + address.toLowerCase(),
  };
  await providerCheck(s);
  const walletKey = s.key;
  const original = await read(walletKey + ":house");
  s.hasLegacy = Boolean(original && !original.staking);
  if (s.hasLegacy) {
    s.variant = variant ?? (await read(walletKey + ":variant")) ?? "legacy";
    if (s.variant !== "legacy" && s.variant !== "staking")
      throw Error("Unknown test house.");
    if (s.variant === "staking") s.key = walletKey + ":staking";
  }
  const config = s.key === walletKey ? original : await read(s.key + ":house");
  if (config) {
    if (config.hash && !config.address) {
      const receipt = await provider.getTransactionReceipt(config.hash);
      if (receipt?.status === 1) {
        const resolved = { ...config, address: receipt.contractAddress };
        await edit(s.key + ":house", () => resolved);
        await attach(s, resolved);
      } else if (!receipt) {
        s.setupPending = true;
      } else {
        await edit(s.key + ":house", () => null);
      }
    } else if (config.address) await attach(s, config);
  }
  await providerCheck(s);
  if (s.hasLegacy && variant) await edit(walletKey + ":variant", () => variant);
  session = s;
  return s;
}
async function attach(s, config) {
  if (
    !isAddress(config.address) ||
    (await s.provider.getCode(config.address)) === "0x"
  )
    throw Error("Test house could not be verified.");
  const house = new Contract(config.address, HOUSE, s.provider);
  const [ex, tok] = await Promise.all([house.exchange(), house.token()]);
  if (ex === ZeroAddress || tok === ZeroAddress)
    throw Error("Invalid test deployment.");
  s.exchange = new Contract(ex, EXCHANGE, s.signer);
  s.token = new Contract(tok, TOKEN, s.signer);
  if ((await s.exchange.collateral()).toLowerCase() !== tok.toLowerCase())
    throw Error("Collateral mismatch.");
  if (config.staking) {
    const staking = new Contract(ex, STAKING, s.signer);
    const stakeToken = await house.stakingToken();
    if (
      (await staking.stakeToken()) !== stakeToken ||
      stakeToken === tok ||
      (await s.provider.getCode(stakeToken)) === "0x"
    )
      throw Error("Test staking token mismatch.");
    s.staking = staking;
    s.stakeToken = new Contract(stakeToken, TOKEN, s.signer);
  }
  s.scales = config.scales;
}
export async function setupHouse() {
  const s = session;
  await providerCheck(s);
  if (s.exchange || s.setupPending)
    throw Error("A house is already deployed or pending.");
  if ((await s.provider.getCode(RECEIVER)) === "0x")
    throw Error("Testnet price receiver unavailable.");
  const res = await fetch("https://api.hyperliquid-testnet.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "meta" }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Market directory unavailable.");
  const { universe } = await res.json();
  if (!Array.isArray(universe) || !universe.length)
    throw Error("Invalid market directory.");
  const ids = markets.map((m) =>
    universe.findIndex((x) => x.name === m.symbol && !x.isDelisted),
  );
  const scales = ids.map((id) => (id < 0 ? null : 6 - universe[id].szDecimals));
  if (
    !scales.some((x) => x !== null) ||
    scales.some((x) => x !== null && (!Number.isInteger(x) || x < 0 || x > 6))
  )
    throw Error("Unsupported market precision.");
  const instance = await new ContractFactory(
    factory.abi,
    factory.bytecode,
    s.signer,
  ).deploy(
    RECEIVER,
    ids.map((i) => (i < 0 ? 4294967295 : i)),
  );
  const hash = instance.deploymentTransaction().hash;
  s.setupPending = true;
  await edit(s.key + ":house", () => ({ hash, scales, staking: true }));
  await instance.waitForDeployment();
  const config = {
    address: await instance.getAddress(),
    scales,
    hash,
    staking: true,
  };
  await edit(s.key + ":house", () => config);
  s.setupPending = false;
  await attach(s, config);
}
export async function chainReview(order) {
  const s = session;
  await providerCheck(s);
  if (!s.exchange) throw Error("Set up an Elysium test house first.");
  const index = markets.findIndex((m) => m.symbol === order.symbol);
  if (s.scales[index] == null)
    throw Error("This market is unavailable on the testnet feed.");
  const [priceInfo, reserve, balance] = await Promise.all([
    s.exchange.quote(index),
    s.exchange.freeReserve(),
    s.token.balanceOf(s.address),
  ]);
  if (s.staking) {
    const side = order.side === "Long";
    const [enabled, expiry, limit, open, block] = await Promise.all([
      s.exchange.acceptingOrders(),
      s.exchange.admittedUntil(s.address),
      s.exchange.notionalLimit(index, side),
      s.exchange.openNotional(index, side),
      s.provider.getBlock("latest"),
    ]);
    if (!enabled || expiry <= BigInt(block.timestamp))
      throw Error("This wallet is closed to new orders.");
    if (open + order.margin * order.leverage > limit)
      throw Error("Order exceeds available market exposure.");
  }
  if (balance < order.margin)
    throw Error("Insufficient test USDC in this wallet.");
  if (reserve < order.margin * 5n)
    throw Error("Insufficient free house reserve for this order.");
  return {
    index,
    price: priceInfo[0],
    scale: s.scales[index],
    account: s.address,
    exchange: s.exchange.target,
  };
}
export async function chainHistory() {
  if (!session) return [];
  return (await read(session.key + ":orders")) ?? [];
}
async function journal(s, id, fields) {
  return edit(s.key + ":orders", (items) => {
    const all = items ?? [];
    const row = all.find((x) => x.id === id);
    if (row) Object.assign(row, fields);
    else all.unshift({ id, ...fields });
    return all;
  });
}
export async function openChain(o, q, progress) {
  const s = session;
  await providerCheck(s);
  if (q.account !== s.address || q.exchange !== s.exchange.target)
    throw Error("Wallet changed. Review again.");
  const [old] = (await chainHistory()).filter((i) => i.id === o.id);
  if (old && old.status !== "rejected")
    throw Error("This order is already recorded. Check activity.");
  const ex = s.exchange.target;
  if ((await s.token.allowance(s.address, ex)) < o.margin) {
    progress("Approve test USDC in wallet…");
    await (await s.token.approve(ex, o.margin)).wait();
  }
  await providerCheck(s);
  // Bind to the reviewed quote; any adverse price change requires a fresh review.
  const args = [
    o.id,
    q.index,
    o.side === "Long",
    o.leverage,
    o.margin,
    q.price,
    BigInt(Math.floor(Date.now() / 1000) + 90),
  ];
  await s.exchange.open.staticCall(...args);
  const fromBlock = await s.provider.getBlockNumber();
  await journal(s, o.id, {
    ...o,
    fromBlock,
    exchange: ex,
    status: "awaiting receipt",
    openedAt: Date.now(),
  });
  progress("Confirm testnet order in wallet…");
  let tx;
  try {
    tx = await s.exchange.open(...args);
  } catch (err) {
    if (err.code === "ACTION_REJECTED" || err.code === 4001)
      await journal(s, o.id, { status: "rejected" });
    throw err;
  }
  await journal(s, o.id, { hash: tx.hash });
  await tx.wait();
  return reconcile(o.id);
}
export async function reconcile(id) {
  const s = session;
  await providerCheck(s);
  const row = (await chainHistory()).find((x) => x.id === id);
  if (!row || row.exchange !== s.exchange?.target)
    throw Error("Wrong test deployment.");
  if (row.chainId == null) {
    let receipt = row.hash
      ? await s.provider.getTransactionReceipt(row.hash)
      : null;
    if (receipt?.status === 0) {
      await journal(s, id, { status: "reverted" });
      return;
    }
    let ev;
    if (receipt)
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== s.exchange.target.toLowerCase())
          continue;
        const parsed = s.exchange.interface.parseLog(log);
        if (parsed?.name === "Opened" && parsed.args.clientId === id)
          ev = parsed;
      }
    if (!ev && (await s.exchange.used(s.address, id))) {
      const events = await s.exchange.queryFilter(
        s.exchange.filters.Opened(null, s.address, id),
        row.fromBlock,
        "latest",
      );
      ev = events[0];
    }
    if (!ev) return;
    row.chainId = ev.args.id;
  }
  const position = await s.exchange.orders(row.chainId);
  await journal(s, id, {
    chainId: row.chainId,
    count: position.count,
    entryRaw: position.entry,
    status: position.closed === position.count ? "closed" : "open",
  });
}
export async function closeChain(id) {
  const s = session;
  await providerCheck(s);
  const row = (await chainHistory()).find((o) => o.id === id);
  if (!row || row.chainId == null)
    throw Error("Order has no confirmed position ID.");
  const p = await s.exchange.orders(row.chainId);
  const args = [
    row.chainId,
    p.count - p.closed,
    0n,
    BigInt(Math.floor(Date.now() / 1000) + 90),
  ];
  await s.exchange.close.staticCall(...args);
  await (await s.exchange.close(...args)).wait();
  await reconcile(id);
}

const STAKING = [
  "function stakeToken() view returns(address)",
  "function totalActive() view returns(uint256)",
  "function claimable(address) view returns(uint256)",
  "function stakes(address) view returns(uint256 active,uint256 pending,uint256 readyAt,uint256 index,uint256 credit,uint256 fraction)",
  "function stake(uint256)",
  "function activate()",
  "function unstake(uint256,uint256)",
  "function claim()",
];

export async function readStake(s) {
  await providerCheck(s);
  const [stake, balance, total, rewards, block] = await Promise.all([
    s.staking.stakes(s.address),
    s.stakeToken.balanceOf(s.address),
    s.staking.totalActive(),
    s.staking.claimable(s.address),
    s.provider.getBlock("latest"),
  ]);
  return {
    active: stake.active,
    pending: stake.pending,
    readyAt: stake.readyAt,
    balance,
    total,
    rewards,
    timestamp: BigInt(block.timestamp),
  };
}

export async function updateStake(s, action, value, progress) {
  const check = async () => {
    if (s !== session || !s?.staking)
      throw Error("Reconnect and review staking again.");
    await providerCheck(s);
  };
  await check();
  if (
    action === "stake" &&
    (await s.stakeToken.allowance(s.address, s.staking.target)) < value
  ) {
    progress("Approve test HYPERTRADE in wallet…");
    await (await s.stakeToken.approve(s.staking.target, value)).wait();
    await check();
  }
  let method, args;
  switch (action) {
    case "stake":
      method = s.staking.stake;
      args = [value];
      break;
    case "activate":
      method = s.staking.activate;
      args = [];
      break;
    case "withdrawPending":
      method = s.staking.unstake;
      args = [0n, value];
      break;
    case "withdrawActive":
      method = s.staking.unstake;
      args = [value, 0n];
      break;
    case "claim":
      method = s.staking.claim;
      args = [];
      break;
    default:
      throw Error("Unknown staking action.");
  }
  await method.staticCall(...args);
  await check();
  progress("Confirm testnet transaction…");
  await (await method(...args)).wait();
}
