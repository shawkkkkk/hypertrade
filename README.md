# Hypertrade

Hypertrade is an Elysium testnet prototype for trading BTC, ETH, HYPE, SOL, ZEC and NEAR against a USDC-denominated house. A trader enters collateral once. The ticket previews the smallest number of positions needed and the house opens the entire group atomically. The browser simulation works immediately. All testnet contracts use a newly created faucet token.

## Run

Use Node 22 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for the planner, settlement and local EVM tests, and `npm run build` to compile the contracts and create the static web application in `dist/`.

## Order sizing

The prototype uses a $10 million exposure ceiling per position, leverage from 1× to 1,000× and a 10 USDC minimum order. There is no additional maximum in the collateral input. At 1,000×, 50,000 USDC becomes five positions of 10,000 USDC each. The planner divides in integer micro-USDC. The larger children receive one extra micro-USDC when necessary. It stores a count and two sizes, so the UI and contract do not allocate an array proportional to the order size.

On chain, a single open transfers collateral and records the group, or reverts with no positions opened. A client ID scoped to the wallet prevents replay of that order. The group shares its market, side, leverage and entry. The contract exposes each child by index and supports closing the next N children. The interface currently closes all remaining children together. Other contracts cannot acquire a trader's positions.

## House settlement

Before accepting an order, the house reserves five times its collateral. Maximum profit per order is therefore 5× the original margin, and the maximum total payment, including returned collateral, is 6×. These are prototype product terms. Losses are limited to committed margin. A loss reaching the full margin allows permissionless liquidation at the current oracle price. Settlement returns available collateral and realized profit directly in the same transaction. There is no queue, reward token or dependence on future trading losses. Capacity is the smaller of the trader's available balance and free house reserve divided by five.

The simulation uses editable exit scenarios and example entry prices. It saves activity in IndexedDB on the current browser and serializes balance changes across tabs. Simulation funds have no value.

## Elysium testnet

In the web interface select **Elysium testnet**, connect a browser wallet and choose **Set up test house**. The wallet needs test HYPE for gas. Deployment creates an isolated house on chain 99801, sends the wallet one million test USDC, and seeds the reserve with 25 million test USDC. The app remembers this deployment in this browser. Each separate setup creates a separate test house. It never requests a private key.

The adapter reads the experimental HyperCore price receiver at `0x12DdFB5e2Bf3544B5BE0Ac5aC9437d3c81fAdF47`. Setup resolves market IDs and decimal scales against the Hyperliquid **testnet** market directory. Missing markets stay unavailable. The timestamp check uses the source observation time, includes bridge delay, and requires an observation no older than 300 seconds. Closing and liquidation require an observation newer than entry. The receiver needs external price updates; the application does not operate a price publisher. A stale feed blocks opening and settlement until a fresh observation arrives. The UI previews the entry limit and requests an exact test-token approval if needed.

The 300-second window and asynchronous relay are only for functional testing. The liquidation model uses sampled prices and can miss moves between observations. Current code is restricted to Elysium testnet or local chain 31337 and has no mainnet deployment. Mainnet work includes a suitably fast price feed, order sequencing, liquidation operations, funding and stress-testing a shared reserve, and independent contract review. All exposure is synthetic and faces the house; the integration reads HyperCore prices and does not submit orders to a HyperCore book.

[Upstream testnet price receiver and update instructions](https://github.com/chainstacklabs/elysium-hypercore-reads) · [Elysium](https://elysium.kinetiq.xyz)
