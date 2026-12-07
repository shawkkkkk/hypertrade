// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IMarketFeed {
    function quote(uint8 market) external view returns (uint64 price, uint64 observedAt);
}

/// Elysium testnet prototype. Amounts use six collateral decimals.
/// Every logical position in an order shares its entry, leverage and direction.
contract Hypertrade is ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable collateral;
    IMarketFeed public immutable feed;
    uint64 public immutable maxAge;
    uint256 public constant POSITION_LIMIT = 10_000_000e6;
    uint256 public constant PROFIT_MULTIPLE = 5;
    uint256 public constant MIN_MARGIN = 10e6;
    uint256 public freeReserve;
    uint256 public nextId = 1;
    mapping(address => mapping(bytes32 => bool)) public used;
    struct Route {
        address owner;
        uint8 market;
        bool isLong;
        uint16 leverage;
        uint64 entry;
        uint64 openedAt;
        uint256 margin;
        uint256 count;
        uint256 closed;
    }
    mapping(uint256 => Route) public orders;
    struct TraderStats { uint256 settledMargin; uint256 paid; uint256 closes; }
    struct Fill { uint256 id; uint256 margin; uint256 paid; uint256 count; uint64 price; uint64 time; }
    mapping(address => TraderStats) public stats;
    address[] private traders;
    mapping(address => bool) private known;
    uint256[] private active;
    mapping(uint256 => uint256) private activeSlot;
    Fill[] private fills;

    function publicCounts() external view returns(uint256 accounts, uint256 positions, uint256 settlements) {
        return (traders.length, active.length, fills.length);
    }

    function traderPage(uint256 start, uint256 size) external view returns (address[] memory owners, TraderStats[] memory data) {
        uint256 n = _pageSize(traders.length, start, size);
        owners = new address[](n);
        data = new TraderStats[](n);
        for (uint256 i; i < n; i++) {
            owners[i] = traders[start + i];
            data[i] = stats[owners[i]];
        }
    }
    function openPage(uint256 start, uint256 size) external view returns (uint256[] memory ids, Route[] memory data) {
        uint256 n = _pageSize(active.length, start, size);
        ids = new uint256[](n);
        data = new Route[](n);
        for (uint256 i; i < n; i++) {
            ids[i] = active[active.length - 1 - start - i];
            data[i] = orders[ids[i]];
        }
    }
    function historyPage(uint256 start, uint256 size) external view returns (Fill[] memory records, Route[] memory routes) {
        uint256 n = _pageSize(fills.length, start, size);
        records = new Fill[](n);
        routes = new Route[](n);
        for (uint256 i; i < n; i++) {
            records[i] = fills[fills.length - 1 - start - i];
            routes[i] = orders[records[i].id];
        }
    }
    function _pageSize(uint256 total, uint256 start, uint256 size) internal pure returns (uint256) {
        require(size <= 64, "page too large");
        return start >= total ? 0 : Math.min(total - start, size);
    }
    event Opened(uint256 indexed id, address indexed owner, bytes32 indexed clientId, uint256 count, uint256 margin);
    event Settled(uint256 indexed id, uint256 first, uint256 count, uint256 payout, uint64 price, bool liquidated);
    event Funded(address indexed from, uint256 amount);

    constructor(IERC20 token, IMarketFeed source, uint64 freshness) {
        require(block.chainid == 99801 || block.chainid == 31337, "test networks only");
        require(address(token).code.length > 0 && address(source).code.length > 0 && freshness > 0, "invalid configuration");
        collateral = token;
        feed = source;
        maxAge = freshness;
    }

    // Test liquidity is contributed permanently. Deposits never mint transferable claims.
    function fund(uint256 value) external nonReentrant {
        require(value != 0, "zero funding");
        _receiveCollateral(value);
        freeReserve += value;
        emit Funded(msg.sender, value);
    }

    function _receiveCollateral(uint256 amount) private {
        uint256 beforeBalance = collateral.balanceOf(address(this));
        collateral.safeTransferFrom(msg.sender, address(this), amount);
        require(collateral.balanceOf(address(this)) - beforeBalance == amount, "collateral transfer mismatch");
    }

    function quote(uint8 market) public view returns (uint64 price, uint64 observedAt) {
        require(market < 6, "unsupported market");
        (price, observedAt) = feed.quote(market);
        require(price > 0 && observedAt != 0 && observedAt <= block.timestamp && block.timestamp - observedAt <= maxAge, "stale quote");
    }

    function preview(uint256 margin, uint16 leverage) public pure returns (uint256 count, uint256 base, uint256 extra) {
        require(margin >= MIN_MARGIN && leverage > 0 && leverage <= 1000, "invalid size or leverage");
        uint256 maxLeg = POSITION_LIMIT / leverage;
        count = (margin - 1) / maxLeg + 1;
        base = margin / count;
        extra = margin % count;
    }

    // Atomic open. A compact description of all children makes gas independent of child count.
    function open(bytes32 clientId, uint8 market, bool isLong, uint16 leverage, uint256 margin, uint64 limitPrice, uint64 deadline)
        external nonReentrant returns (uint256 id)
    {
        require(block.timestamp <= deadline && !used[msg.sender][clientId], "expired or duplicate");
        (uint256 count,,) = preview(margin, leverage);
        require(margin <= freeReserve / PROFIT_MULTIPLE, "insufficient payout reserve");
        (uint64 price,) = quote(market);
        require(limitPrice != 0 && (isLong ? price <= limitPrice : price >= limitPrice), "entry price limit");
        _admit(msg.sender, market, isLong, margin * uint256(leverage));
        used[msg.sender][clientId] = true;
        freeReserve -= margin * PROFIT_MULTIPLE;
        _receiveCollateral(margin);
        id = nextId++;
        orders[id] = Route(msg.sender, market, isLong, leverage, price, uint64(block.timestamp), margin, count, 0);
        if (!known[msg.sender]) { known[msg.sender] = true; traders.push(msg.sender); }
        activeSlot[id] = active.length;
        active.push(id);
        emit Opened(id, msg.sender, clientId, count, margin);
    }

    function leg(uint256 id, uint256 index) external view returns (uint256 margin, bool closed) {
        Route storage r = orders[id];
        require(index < r.count, "unknown position");
        return (r.margin / r.count + (index < r.margin % r.count ? 1 : 0), index < r.closed);
    }

    // Close the next n positions together. All available reserve and user balances reconcile at each close.
    function close(uint256 id, uint256 n, uint256 minPayout, uint64 deadline) external nonReentrant {
        Route storage r = orders[id];
        require(msg.sender == r.owner && block.timestamp <= deadline, "not owner or expired");
        _settle(id, r, n, minPayout, false);
    }

    function liquidate(uint256 id) external nonReentrant {
        Route storage r = orders[id];
        _settle(id, r, r.count - r.closed, 0, true);
    }

    function _settle(uint256 id, Route storage r, uint256 n, uint256 minPayout, bool liquidationOnly) internal {
        uint256 first = r.closed;
        require(n > 0 && n <= r.count - first, "invalid close count");
        (uint64 price, uint64 observedAt) = quote(r.market);
        require(observedAt > r.openedAt, "await newer observation");
        uint256 end = first + n;
        uint256 extra = r.margin % r.count;
        uint256 margin = (r.margin / r.count) * n + Math.min(end, extra) - Math.min(first, extra);
        uint256 reserve = margin * PROFIT_MULTIPLE;
        bool favorable = (price >= r.entry) == r.isLong;
        uint256 move = price >= r.entry ? price - r.entry : r.entry - price;
        uint256 scaledMove = move * r.leverage;
        bool bust = !favorable && scaledMove >= r.entry;
        require(!liquidationOnly || bust, "position above liquidation");
        uint256 payout;
        if (!bust) {
            if (favorable) {
                payout = margin + Math.mulDiv(margin, Math.min(scaledMove, uint256(r.entry) * PROFIT_MULTIPLE), r.entry);
            } else {
                payout = margin - Math.mulDiv(margin, scaledMove, r.entry, Math.Rounding.Ceil);
            }
        }
        uint256 stakerFee;
        (payout, stakerFee) = _settleEconomics(id, r, margin, payout);
        require(payout >= minPayout, "payout below minimum");
        r.closed = end;
        freeReserve += margin + reserve - payout - stakerFee;
        TraderStats storage account = stats[r.owner];
        account.settledMargin += margin;
        account.paid += payout;
        account.closes++;
        fills.push(Fill(id, margin, payout, n, price, uint64(block.timestamp)));
        if (end == r.count) {
            uint256 slot = activeSlot[id];
            uint256 last = active[active.length - 1];
            active[slot] = last;
            activeSlot[last] = slot;
            active.pop();
            delete activeSlot[id];
        }
        if (payout > 0) collateral.safeTransfer(r.owner, payout);
        emit Settled(id, first, n, payout, price, bust);
    }

    // The original test house has open admission and settles the full gross payout.
    function _admit(address, uint8, bool, uint256) internal virtual {}

    function _settleEconomics(uint256, Route storage, uint256, uint256 grossPayout)
        internal virtual returns (uint256 payout, uint256 stakerFee)
    {
        return (grossPayout, 0);
    }
}
