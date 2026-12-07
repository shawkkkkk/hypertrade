# Hypertrade

Hypertrade is an Elysium testnet prototype for trading BTC, ETH, HYPE, SOL, ZEC and NEAR against a USDC-denominated house. A trader enters collateral once. The ticket previews the smallest number of positions needed and the house opens the entire group atomically. The hosted demo starts each visitor with 10,000 virtual USDC. Each browser-created test house uses test USDC and newly created houses also include a separate test staking token.

## Run

Use Node 22.13 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for the planner, settlement and local EVM tests, and `npm run build` to compile the contracts, bundle the frontend and build a Cloudflare-compatible Worker in `dist/server/index.js`. The Worker expects a D1 binding named `DB` with the migration in `drizzle/`. The local dev server runs the same API against Node SQLite.

## Order sizing

The prototype uses a $10 million exposure ceiling per position, leverage from 1× to 1,000× and a 10 USDC minimum order. There is no additional maximum in the collateral input. At 1,000×, 50,000 USDC becomes five positions of 10,000 USDC each. The planner divides in integer micro-USDC. The larger children receive one extra micro-USDC when necessary. It stores a count and two sizes, so the UI and contract do not allocate an array proportional to the order size.

On chain, a single open transfers collateral and records the group, or reverts with no positions opened. A client ID scoped to the wallet prevents replay of that order. The group shares its market, side, leverage and entry. The contract exposes each child by index and supports closing the next N children. The interface currently closes all remaining children together. Other contracts cannot acquire a trader's positions.

## House settlement

Before accepting an order, the house reserves five times its collateral. Maximum profit per order is therefore 5× the original margin, and the maximum total payment, including returned collateral, is 6×. These are prototype product terms. Losses are limited to committed margin. A loss reaching the full margin allows permissionless liquidation at the current oracle price. Settlement returns available collateral and realized profit directly in the same transaction. The house pays settlements from funds already reserved. The demo and original test house pay gross PnL. The staking rehearsal below deducts a fee on realized gains. Capacity is the smaller of the trader's available balance and free house reserve divided by five.

## Demo account and public data

Each demo account receives 10,000 virtual USDC. An HTTP-only session cookie identifies the account. Orders debit available demo balance and the shared house reserve atomically; closing pays the server-calculated result back to the account. Every demo trader sees the same time-driven synthetic market per asset. The activity screen shows current simulated marks and indicative P&L. Simulation settlement uses the sampled exit price and does not simulate a continuously running liquidation keeper.

Reset restores the balance to 10,000 and starts a fresh ranking run once open positions are closed. Prior trades stay in history. **Public data** shows all open demo positions, settled trades, and rankings by current-run realized P&L. Selecting a trader filters its positions or history. The owner-facing Activity panel lists all open groups and the most recent 50 closes. The public feed supports pagination. Virtual funds have no monetary value.

The public Elysium testnet explorer also works without a wallet. Set the environment to Elysium testnet, enter an exchange address under Public data, and share the resulting house link. Contract views expose the house's open groups, settlement history and trader totals. Rankings aggregate realized payouts minus settled margin and use a single block for the entire read. The testnet and simulated leaderboards are independent.

## Elysium testnet

In the web interface select **Elysium testnet**, connect a browser wallet and choose **Set up test house**. The wallet needs test HYPE for gas. Deployment creates an isolated house on chain 99801, sends the wallet one million test USDC, and seeds the reserve with 25 million test USDC. The app remembers this deployment in this browser. Each separate setup creates a separate test house. It never requests a private key.

The adapter reads the experimental HyperCore price receiver at `0x12DdFB5e2Bf3544B5BE0Ac5aC9437d3c81fAdF47`. Setup resolves market IDs and decimal scales against the Hyperliquid **testnet** market directory. Missing markets stay unavailable. The timestamp check uses the source observation time and includes bridge delay. The original test house allows a 300-second window and new staking test houses allow 10 seconds. Closing and liquidation require an observation newer than entry. The receiver needs external price updates; the application does not operate a price publisher. A stale feed blocks opening and settlement until a fresh observation arrives. The UI previews the entry limit and requests an exact test-token approval if needed.

The 300-second window and asynchronous relay are only for functional testing. The liquidation model uses sampled prices and can miss moves between observations. Current code is restricted to Elysium testnet or local chain 31337 and has no mainnet deployment. Mainnet work includes a suitably fast price feed, order sequencing, liquidation operations, funding and stress-testing a shared reserve, and independent contract review. All exposure is synthetic and faces the house; the integration reads HyperCore prices and does not submit orders to a HyperCore book.

[Upstream testnet price receiver and update instructions](https://github.com/chainstacklabs/elysium-hypercore-reads) · [Elysium](https://elysium.kinetiq.xyz)

## $HYPERTRADE staking rehearsal

In the web app select **Elysium testnet**, connect a wallet, set up a test house, and open **Staking**. The new house gives the deploying wallet 100,000 test HYPERTRADE. Enter an amount, approve that amount and stake it. After 24 hours choose **Activate pending**. Withdrawing any active or pending amount takes one transaction. Earned test USDC can be claimed separately, including after a full withdrawal or an admission pause. Returning wallets can switch between **Original trading house** and **Staking test house**. Each keeps its own collateral and order history. The simulated 10,000 USDC account and the on-chain staking rehearsal have separate balances.

The proposed utility is a pro-rata claim on settled trading fees. The rehearsal charges **1% of realized absolute PnL**. For a 100 USDC gain, the trader receives 99 USDC profit plus the original margin. For a 100 USDC loss, the trader loses 100 USDC and the house allocates 1 USDC from its gain. The full fee goes to active stake at settlement, or stays in the house when there are no active stakes. A wallet with 2% of the active tokens earns 2 USDC from a 100 USDC distribution. Returns depend on actual settlements. The contract has no loss-triggered mint, LP overflow sweep or promised APY. Cash backing open positions and accrued staker rewards is excluded from free house capacity. The staking token can be withdrawn independently of the price feed.

The 1% fee, 24-hour activation delay and six test-market limits are rehearsal terms. Topping up restarts the delay for pending stake only. A fixed-point accumulator distributes fees in constant time, retains each account's fractional entitlement and leaves distribution-rounding dust in the reward reserve. Each split order carries fee remainders across its partial closes, with separate gain and loss totals. The public trading board uses net trader payouts and excludes staking income.

The bare RehearsalHouse begins closed. Its operator admits wallets with an expiry and sets an aggregate notional limit per market and direction. Opening one large order or opening several orders consumes the same shared limit. Pausing admission blocks new orders, stakes and activations. Closing, liquidation, unstaking and claims still work. The test-only StakingTestHouse fixture configures these controls for a private wallet rehearsal. It sets each directional limit to $1B notional, admits its deploying wallet for one year, and nominates the wallet as operator. Call RehearsalHouse.acceptOwnership() from that wallet before admitting another tester. Both the fixture and the underlying house enforce the test-chain restriction.

## Preparing the Montra launch

The staking asset is an immutable ERC-20 address supplied when creating the house. The trading contract has no authority to create it. The faucet staking asset in a browser-created test house is a fixture. After the intended token launches, run the read-only asset check against Elysium mainnet with `npm run verify:assets`. Set `HYPERTRADE_TOKEN`, `HYPERTRADE_CREATOR` and `HYPERTRADE_LAUNCH_TX` from the approved launch. An archival RPC that serves finalized blocks can be supplied with `ELYSIUM_RPC`.

The check verifies chain 99901, the six-decimal bridged USDC contract and its L1 address, then resolves Montra's factory from the published registry. It checks the finalized launch receipt against the canonical block, factory **at the launch block**, expected creator, token and pool ID, plus on-chain token metadata. Missing evidence exits nonzero. A successful asset check verifies provenance only. It does not enable trading or send a transaction.

Real-money release still needs an identified operator and markets authorized for leveraged trading and token revenue sharing, finalized token and custody arrangements, a funded treasury, execution-grade prices with sequencing, monitored liquidation and outage recovery, and independent review of settlement and staking. The testnet uses sampled prices and can miss an intervening liquidation. The experimental receiver can prevent opening and settlement when quotes go stale. Lowering max quote age helps reject old data but cannot resolve either issue.

[Papertrade emissions](https://docs.papertrade.xyz/learn/paper-emissions/) · [Papertrade staking distributions](https://docs.papertrade.xyz/learn/staking-dividends/) · [Montra contract registry](https://montramarkets.xyz/docs/contracts) · [Montra contract ABIs](https://montramarkets.xyz/docs/abis.json)
