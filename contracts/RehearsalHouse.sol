// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Hypertrade, IMarketFeed} from "./Hypertrade.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// Local / Elysium testnet candidate. The inherited chain guard also applies here.
/// A separate ERC-20 represents the Montra token. All trader and reward payouts use collateral.
contract RehearsalHouse is Hypertrade, Ownable2Step {
    using SafeERC20 for IERC20;

    IERC20 public immutable stakeToken;
    uint256 public constant ACTIVATION_DELAY = 1 days;
    uint256 private constant INDEX_SCALE = 1e36;
    uint256 private constant FEE_DIVISOR = 100; // 1% of absolute realized PnL.
    bool public acceptingOrders;
    mapping(address => uint64) public admittedUntil;
    mapping(uint8 => mapping(bool => uint256)) public notionalLimit;
    mapping(uint8 => mapping(bool => uint256)) public openNotional;

    struct Stake {
        uint256 active;
        uint256 pending;
        uint256 readyAt;
        uint256 index;
        uint256 credit;
        uint256 fraction;
    }
    mapping(address => Stake) public stakes;
    uint256 public totalActive;
    uint256 public rewardIndex;
    uint256 public rewardReserve;
    // Carry fractions across children of the same order, separately for gains and losses.
    mapping(uint256 => mapping(bool => uint256)) private feeRemainder;

    event AdmissionSet(address indexed account, uint64 until);
    event OrdersEnabled(bool enabled);
    event LimitSet(uint8 indexed market, bool isLong, uint256 limit);
    event StakeQueued(address indexed account, uint256 amount, uint256 readyAt);
    event StakeActivated(address indexed account, uint256 amount);
    event Unstaked(address indexed account, uint256 active, uint256 pending);
    event SettlementFee(uint256 indexed orderId, bool traderProfit, uint256 fee, uint256 forStakers);
    event RewardsClaimed(address indexed account, uint256 usdc);

    constructor(IERC20 usdc, IMarketFeed source, uint64 freshness, IERC20 token, address operator)
        Hypertrade(usdc, source, freshness) Ownable(operator)
    {
        require(IERC20Metadata(address(usdc)).decimals() == 6, "collateral decimals");
        require(address(token).code.length != 0 && address(token) != address(usdc), "invalid stake token");
        require(freshness <= 10, "rehearsal price window");
        stakeToken = token;
    }

    function setAdmission(address account, uint64 until) external onlyOwner {
        admittedUntil[account] = until;
        emit AdmissionSet(account, until);
    }

    function setLimit(uint8 market, bool isLong, uint256 limit) external onlyOwner {
        require(market < 6, "unsupported market");
        notionalLimit[market][isLong] = limit;
        emit LimitSet(market, isLong, limit);
    }

    function setAcceptingOrders(bool enabled) external onlyOwner {
        acceptingOrders = enabled;
        emit OrdersEnabled(enabled);
    }

    function _requireAdmission(address account) private view {
        require(acceptingOrders && admittedUntil[account] > block.timestamp, "admission closed");
    }

    function _admit(address trader, uint8 market, bool isLong, uint256 notional) internal override {
        _requireAdmission(trader);
        uint256 next = openNotional[market][isLong] + notional;
        require(next <= notionalLimit[market][isLong], "market exposure limit");
        openNotional[market][isLong] = next;
    }

    function _settleEconomics(uint256 id, Route storage r, uint256 margin, uint256 gross)
        internal override returns (uint256 payout, uint256 allocated)
    {
        openNotional[r.market][r.isLong] -= margin * r.leverage;
        bool profit = gross > margin;
        uint256 basis = (profit ? gross - margin : margin - gross) + feeRemainder[id][profit];
        uint256 fee = basis / FEE_DIVISOR;
        feeRemainder[id][profit] = basis % FEE_DIVISOR;
        payout = profit ? gross - fee : gross;
        if (totalActive != 0 && fee != 0) {
            rewardIndex += Math.mulDiv(fee, INDEX_SCALE, totalActive);
            rewardReserve += fee;
            allocated = fee;
        }
        if (fee != 0) emit SettlementFee(id, profit, fee, allocated);
    }

    // Top-ups restart the wait for pending tokens. Existing active stake keeps earning.
    function stake(uint256 amount) external nonReentrant {
        _requireAdmission(msg.sender);
        require(amount != 0, "zero stake");
        uint256 beforeBalance = stakeToken.balanceOf(address(this));
        stakeToken.safeTransferFrom(msg.sender, address(this), amount);
        require(stakeToken.balanceOf(address(this)) - beforeBalance == amount, "stake transfer mismatch");
        Stake storage s = stakes[msg.sender];
        s.pending += amount;
        s.readyAt = block.timestamp + ACTIVATION_DELAY;
        emit StakeQueued(msg.sender, amount, s.readyAt);
    }

    function activate() external nonReentrant {
        _requireAdmission(msg.sender);
        Stake storage s = stakes[msg.sender];
        uint256 amount = s.pending;
        require(amount != 0 && block.timestamp >= s.readyAt, "stake not ready");
        _checkpoint(s);
        s.pending = 0;
        s.readyAt = 0;
        s.active += amount;
        totalActive += amount;
        emit StakeActivated(msg.sender, amount);
    }

    function unstake(uint256 activeAmount, uint256 pendingAmount) external nonReentrant {
        Stake storage s = stakes[msg.sender];
        require(activeAmount != 0 || pendingAmount != 0, "zero unstake");
        require(activeAmount <= s.active && pendingAmount <= s.pending, "insufficient stake");
        _checkpoint(s);
        s.active -= activeAmount;
        s.pending -= pendingAmount;
        if (s.pending == 0) s.readyAt = 0;
        totalActive -= activeAmount;
        stakeToken.safeTransfer(msg.sender, activeAmount + pendingAmount);
        emit Unstaked(msg.sender, activeAmount, pendingAmount);
    }

    function _accrued(Stake storage s) private view returns (uint256 whole, uint256 fraction) {
        uint256 delta = rewardIndex - s.index;
        uint256 scaledRemainder = mulmod(s.active, delta, INDEX_SCALE) + s.fraction;
        whole = s.credit + Math.mulDiv(s.active, delta, INDEX_SCALE) + scaledRemainder / INDEX_SCALE;
        fraction = scaledRemainder % INDEX_SCALE;
    }

    function _checkpoint(Stake storage s) private {
        (s.credit, s.fraction) = _accrued(s);
        s.index = rewardIndex;
    }

    function claimable(address account) external view returns (uint256 usdc) {
        (usdc,) = _accrued(stakes[account]);
    }

    function claim() external nonReentrant {
        Stake storage s = stakes[msg.sender];
        _checkpoint(s);
        uint256 usdc = s.credit;
        require(usdc != 0, "no rewards");
        s.credit = 0;
        rewardReserve -= usdc;
        collateral.safeTransfer(msg.sender, usdc);
        emit RewardsClaimed(msg.sender, usdc);
    }
}
