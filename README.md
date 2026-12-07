# Hypertrade

Hypertrade is an Elysium testnet prototype for trading BTC, ETH, HYPE, SOL, ZEC and NEAR against a USDC-denominated house. A trader enters collateral once. The ticket previews the smallest number of positions needed and the house opens the entire group atomically. The hosted demo starts each visitor with 10,000 virtual USDC. All testnet contracts use a newly created faucet token.

## Run

Use Node 22.13 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for the planner, settlement and local EVM tests, and `npm run build` to compile the contracts, bundle the frontend and build a Cloudflare-compatible Worker in `dist/server/index.js`. The Worker expects a D1 binding named `DB` with the migration in `drizzle/`. The local dev server runs the same API against Node SQLite.

## Order sizing

The prototype uses a $10 million exposure ceiling per position, leverage from 1× to 1,000× and a 10 USDC minimum order. There is no additional maximum in the collateral input. At 1,000×, 50,000 USDC becomes five positions of 10,000 USDC each. The planner divides in integer micro-USDC. The larger children receive one extra micro-USDC when necessary. It stores a count and two sizes, so the UI and contract do not allocate an array proportional to the order size.

On chain, a single open transfers collateral and records the group, or reverts with no positions opened. A client ID scoped to the wallet prevents replay of that order. The group shares its market, side, leverage and entry. The contract exposes each child by index and supports closing the next N children. The interface currently closes all remaining children together. Other contracts cannot acquire a trader's positions.

## House settlement

Before accepting an order, the house reserves five times its collateral. Maximum profit per order is therefore 5× the original margin, and the maximum total payment, including returned collateral, is 6×. These are prototype product terms. Losses are limited to committed margin. A loss reaching the full margin allows permissionless liquidation at the current oracle price. Settlement returns available collateral and realized profit directly in the same transaction. There is no queue, reward token or dependence on future trading losses. Capacity is the smaller of the trader's available balance and free house reserve divided by five.

## Demo account and public data

Each demo account receives 10,000 virtual USDC. An HTTP-only session cookie identifies the account. Orders debit available demo balance and the shared house reserve atomically; closing pays the server-calculated result back to the account. Every demo trader sees the same time-driven synthetic market per asset. The activity screen shows current simulated marks and indicative P&L. Simulation settlement uses the sampled exit price and does not simulate a continuously running liquidation keeper.

Reset restores the balance to 10,000 and starts a fresh ranking run once open positions are closed. Prior trades stay in history. **Public data** shows all open demo positions, settled trades, and rankings by current-run realized P&L. Selecting a trader filters its positions or history. The owner-facing Activity panel lists all open groups and the most recent 50 closes. The public feed supports pagination. Virtual funds have no monetary value.

The public Elysium testnet explorer also works without a wallet. Set the environment to Elysium testnet, enter an exchange address under Public data, and share the resulting house link. Contract views expose the house's open groups, settlement history and trader totals. Rankings aggregate realized payouts minus settled margin and use a single block for the entire read. The testnet and simulated leaderboards are independent.

## Elysium testnet

In the web interface select **Elysium testnet**, connect a browser wallet and choose **Set up test house**. The wallet needs test HYPE for gas. Deployment creates an isolated house on chain 99801, sends the wallet one million test USDC, and seeds the reserve with 25 million test USDC. The app remembers this deployment in this browser. Each separate setup creates a separate test house. It never requests a private key.

The adapter reads the experimental HyperCore price receiver at `0x12DdFB5e2Bf3544B5BE0Ac5aC9437d3c81fAdF47`. Setup resolves market IDs and decimal scales against the Hyperliquid **testnet** market directory. Missing markets stay unavailable. The timestamp check uses the source observation time, includes bridge delay, and requires an observation no older than 300 seconds. Closing and liquidation require an observation newer than entry. The receiver needs external price updates; the application does not operate a price publisher. A stale feed blocks opening and settlement until a fresh observation arrives. The UI previews the entry limit and requests an exact test-token approval if needed.

The 300-second window and asynchronous relay are only for functional testing. The liquidation model uses sampled prices and can miss moves between observations. Current code is restricted to Elysium testnet or local chain 31337 and has no mainnet deployment. Mainnet work includes a suitably fast price feed, order sequencing, liquidation operations, funding and stress-testing a shared reserve, and independent contract review. All exposure is synthetic and faces the house; the integration reads HyperCore prices and does not submit orders to a HyperCore book.

[Upstream testnet price receiver and update instructions](https://github.com/chainstacklabs/elysium-hypercore-reads) · [Elysium](https://elysium.kinetiq.xyz)
