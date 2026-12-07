// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Hypertrade, IMarketFeed} from "./Hypertrade.sol";

contract TestUSDC is ERC20 {
    constructor() ERC20("Hypertrade Test USDC", "tUSDC") {
        require(block.chainid == 99801 || block.chainid == 31337, "test networks only");
    }
    function decimals() public pure override returns (uint8) { return 6; }
    function faucet(uint256 value) external { _mint(msg.sender, value); }
}

interface IHyperCoreReceiver {
    function readingOf(uint32 index) external view returns (uint64 price, uint64 coreBlock, uint64 readAt, uint64 arrivedAt);
}

// Raw price units may differ by market. PnL only uses ratios within the same market.
contract ReceiverFeed is IMarketFeed {
    IHyperCoreReceiver public immutable receiver;
    uint32[6] public indices;
    constructor(IHyperCoreReceiver source, uint32[6] memory ids) {
        require(address(source).code.length > 0, "unknown receiver");
        receiver = source;
        indices = ids;
    }
    function quote(uint8 market) external view returns (uint64 price, uint64 observedAt) {
        require(market < 6 && indices[market] != type(uint32).max, "market unavailable on feed");
        (price,, observedAt,) = receiver.readingOf(indices[market]);
    }
}

/// One testnet transaction creates an isolated house, seeds its payout reserve,
/// and gives the deploying wallet play collateral. No real USDC is accepted.
contract TestHouse {
    TestUSDC public immutable token;
    Hypertrade public immutable exchange;
    constructor(IHyperCoreReceiver receiver, uint32[6] memory ids) {
        token = new TestUSDC();
        ReceiverFeed adapter = new ReceiverFeed(receiver, ids);
        exchange = new Hypertrade(token, adapter, 300);
        token.faucet(25_000_000e6);
        token.approve(address(exchange), 25_000_000e6);
        exchange.fund(25_000_000e6);
        token.faucet(1_000_000e6);
        token.transfer(msg.sender, 1_000_000e6);
    }
}
