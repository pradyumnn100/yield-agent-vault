// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IStrategyAdapter} from "./IStrategyAdapter.sol";

contract Vault is ERC4626, AccessControl, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant AGENT_ROLE = keccak256("AGENT_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    IStrategyAdapter public activeStrategy;
    uint256 public constant MAX_FEE_BPS = 500; // hard cap at 5%, sanity bound against admin error
    uint256 public withdrawalFeeBps; // e.g. 50 = 0.5%. Defaults to 0.
    address public feeCollector;
    uint256 public constant STRATEGY_TIMELOCK = 1 hours;
    mapping(address => uint256) public strategyProposedAt;

    event StrategyProposed(address indexed strategy, uint256 executeAfter);
    event StrategyApproved(address indexed strategy);
    event FeeCollected(address indexed collector, uint256 amount);
    mapping(address => bool) public isApprovedStrategy;
    uint256 public depositCap;
    uint256 public maxRebalanceAmount = type(uint256).max;
    uint256 public rebalanceCooldown;
    uint256 public maxSlippageBps = 100;
    uint256 public lastRebalanceAt;
    uint256 public performanceFeeBps;
    uint256 public highWaterMarkPerShare;
    uint256 public constant MAX_PERFORMANCE_FEE_BPS = 2_000;

    event SafetyParametersUpdated(uint256 depositCap, uint256 maxRebalanceAmount, uint256 cooldown, uint256 slippageBps);
    event PerformanceFeeCollected(uint256 amount, uint256 highWaterMarkPerShare);

    constructor(IERC20 asset_, string memory name_, string memory symbol_, address strategy_)
        ERC4626(asset_)
        ERC20(name_, symbol_)
    {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(PAUSER_ROLE, msg.sender);
        highWaterMarkPerShare = 1e18;
        if (strategy_ != address(0)) {
            _validateStrategy(strategy_);
            isApprovedStrategy[strategy_] = true;
            emit StrategyApproved(strategy_);
        }
        activeStrategy = IStrategyAdapter(strategy_);
    }

    /// @dev Bootstrap configuration is allowed only before the vault has shareholders.
    /// Live strategy changes must use the timelocked approval and rebalance flow.
    function setStrategy(address newStrategy) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(totalSupply() == 0, "vault already funded");
        require(newStrategy != address(0), "zero address");
        _validateStrategy(newStrategy);
        activeStrategy = IStrategyAdapter(newStrategy);
        isApprovedStrategy[newStrategy] = true;
        emit StrategyApproved(newStrategy);
    }

    function proposeStrategy(address strategy) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(strategy != address(0), "zero address");
        _validateStrategy(strategy);
        strategyProposedAt[strategy] = block.timestamp;
        emit StrategyProposed(strategy, block.timestamp + STRATEGY_TIMELOCK);
    }

    function approveStrategy(address strategy) external onlyRole(DEFAULT_ADMIN_ROLE) {
        uint256 proposedAt = strategyProposedAt[strategy];
        require(proposedAt != 0, "not proposed");
        require(block.timestamp >= proposedAt + STRATEGY_TIMELOCK, "timelock not elapsed");
        _validateStrategy(strategy);
        isApprovedStrategy[strategy] = true;
        emit StrategyApproved(strategy);
    }

    function cancelStrategyProposal(address strategy) external onlyRole(DEFAULT_ADMIN_ROLE) {
        delete strategyProposedAt[strategy];
    }

    function setWithdrawalFee(uint256 feeBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(feeBps <= MAX_FEE_BPS, "fee too high");
        require(feeBps == 0 || feeCollector != address(0), "fee collector not set");
        withdrawalFeeBps = feeBps;
    }

    function setFeeCollector(address collector) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(collector != address(0), "zero address");
        feeCollector = collector;
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(PAUSER_ROLE) { _unpause(); }

    function setSafetyParameters(uint256 cap, uint256 maxRebalance, uint256 cooldown, uint256 slippageBps)
        external onlyRole(DEFAULT_ADMIN_ROLE)
    {
        require(slippageBps <= 1_000, "slippage too high");
        depositCap = cap;
        maxRebalanceAmount = maxRebalance;
        rebalanceCooldown = cooldown;
        maxSlippageBps = slippageBps;
        emit SafetyParametersUpdated(cap, maxRebalance, cooldown, slippageBps);
    }

    function setPerformanceFee(uint256 feeBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(feeBps <= MAX_PERFORMANCE_FEE_BPS, "performance fee too high");
        require(feeBps == 0 || feeCollector != address(0), "fee collector not set");
        performanceFeeBps = feeBps;
    }

    function harvestPerformanceFee() external nonReentrant { _collectPerformanceFee(); }

    function rebalance(address newStrategy) external onlyRole(AGENT_ROLE) nonReentrant whenNotPaused {
        require(isApprovedStrategy[newStrategy], "not whitelisted");
        require(block.timestamp >= lastRebalanceAt + rebalanceCooldown, "rebalance cooldown");
        _validateStrategy(newStrategy);
        _collectPerformanceFee();
        uint256 strategyAssets = activeStrategy.totalDeposited();
        uint256 amount = strategyAssets + IERC20(asset()).balanceOf(address(this));
        require(amount <= maxRebalanceAmount, "rebalance exceeds limit");
        uint256 assetsBefore = totalAssets();

        if (strategyAssets > 0) {
            uint256 beforeBalance = IERC20(asset()).balanceOf(address(this));
            activeStrategy.withdraw(strategyAssets);
            require(IERC20(asset()).balanceOf(address(this)) - beforeBalance >= strategyAssets, "adapter returned less than expected");
        }
        if (amount > 0) {
            IERC20(asset()).forceApprove(newStrategy, amount);
        }

        activeStrategy = IStrategyAdapter(newStrategy);

        if (amount > 0) {
            activeStrategy.deposit(amount);
        }
        uint256 minimumAssets = Math.mulDiv(assetsBefore, 10_000 - maxSlippageBps, 10_000);
        require(totalAssets() >= minimumAssets, "rebalance slippage exceeded");
        lastRebalanceAt = block.timestamp;
    }

    function totalAssets() public view override returns (uint256) {
        uint256 idleAssets = IERC20(asset()).balanceOf(address(this));
        if (address(activeStrategy) == address(0)) return idleAssets;
        return idleAssets + activeStrategy.totalDeposited();
    }

    function maxDeposit(address receiver) public view override returns (uint256) {
        if (address(activeStrategy) == address(0) || paused()) return 0;
        uint256 inheritedMax = super.maxDeposit(receiver);
        if (depositCap == 0) return inheritedMax;
        uint256 assets = totalAssets();
        return assets >= depositCap ? 0 : Math.min(inheritedMax, depositCap - assets);
    }

    function maxMint(address receiver) public view override returns (uint256) {
        if (address(activeStrategy) == address(0) || paused()) return 0;
        return previewDeposit(maxDeposit(receiver));
    }

    function deposit(uint256 assets, address receiver) public override nonReentrant whenNotPaused returns (uint256) {
        _collectPerformanceFee();
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver) public override nonReentrant whenNotPaused returns (uint256) {
        _collectPerformanceFee();
        return super.mint(shares, receiver);
    }

    function withdraw(uint256 assets, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256 shares)
    {
        _collectPerformanceFee();
        uint256 maxAssets = maxWithdraw(owner);
        require(assets <= maxAssets, "exceeds max withdraw");

        uint256 grossAssets = _grossUpForFee(assets);
        shares = super.previewWithdraw(grossAssets);
        _executeWithdrawal(_msgSender(), receiver, owner, grossAssets, assets, shares);
    }

    function redeem(uint256 shares, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256 assets)
    {
        _collectPerformanceFee();
        uint256 maxShares = maxRedeem(owner);
        require(shares <= maxShares, "exceeds max redeem");

        uint256 grossAssets = super.previewRedeem(shares);
        assets = grossAssets - _feeOn(grossAssets);
        _executeWithdrawal(_msgSender(), receiver, owner, grossAssets, assets, shares);
    }

    function previewWithdraw(uint256 assets) public view override returns (uint256) {
        return super.previewWithdraw(_grossUpForFee(assets));
    }

    function previewRedeem(uint256 shares) public view override returns (uint256) {
        uint256 grossAssets = super.previewRedeem(shares);
        return grossAssets - _feeOn(grossAssets);
    }

    function maxWithdraw(address owner) public view override returns (uint256) {
        uint256 grossAssets = super.previewRedeem(super.maxRedeem(owner));
        return grossAssets - _feeOn(grossAssets);
    }

    function _deposit(address caller, address receiver, uint256 assets, uint256 shares) internal override {
        require(address(activeStrategy) != address(0), "strategy not set");
        uint256 assetsBefore = totalAssets();
        super._deposit(caller, receiver, assets, shares);
        IERC20(asset()).forceApprove(address(activeStrategy), assets);
        activeStrategy.deposit(assets);
        require(totalAssets() >= assetsBefore + assets, "adapter deposited less than expected");
    }

    function _withdraw(address caller, address receiver, address owner, uint256 assets, uint256 shares)
        internal
        override
    {
        _executeWithdrawal(caller, receiver, owner, assets, assets - _feeOn(assets), shares);
    }

    function _executeWithdrawal(
        address caller,
        address receiver,
        address owner,
        uint256 grossAssets,
        uint256 netAssets,
        uint256 shares
    ) private {
        uint256 idleAssets = IERC20(asset()).balanceOf(address(this));
        if (grossAssets > idleAssets) {
            uint256 beforeBalance = idleAssets;
            activeStrategy.withdraw(grossAssets - idleAssets);
            require(IERC20(asset()).balanceOf(address(this)) - beforeBalance >= grossAssets - idleAssets, "adapter returned less than expected");
        }

        if (caller != owner) {
            _spendAllowance(owner, caller, shares);
        }
        _burn(owner, shares);

        uint256 fee = grossAssets - netAssets;

        IERC20(asset()).safeTransfer(receiver, netAssets);

        if (fee > 0) {
            IERC20(asset()).safeTransfer(feeCollector, fee);
            emit FeeCollected(feeCollector, fee);
        }

        _updateHighWaterMark();

        emit Withdraw(caller, receiver, owner, netAssets, shares);
    }

    function _collectPerformanceFee() internal {
        uint256 supply = totalSupply();
        if (supply == 0) return;
        uint256 assets = totalAssets();
        uint256 highWaterAssets = Math.mulDiv(supply, highWaterMarkPerShare, 1e18);
        if (assets > highWaterAssets && performanceFeeBps > 0) {
            uint256 fee = Math.mulDiv(assets - highWaterAssets, performanceFeeBps, 10_000);
            if (fee > 0) {
                uint256 idle = IERC20(asset()).balanceOf(address(this));
                if (fee > idle) activeStrategy.withdraw(fee - idle);
                IERC20(asset()).safeTransfer(feeCollector, fee);
                emit PerformanceFeeCollected(fee, highWaterMarkPerShare);
            }
        }
        _updateHighWaterMark();
    }

    function _updateHighWaterMark() internal {
        uint256 supply = totalSupply();
        if (supply == 0) {
            highWaterMarkPerShare = 1e18;
            return;
        }
        uint256 current = Math.mulDiv(totalAssets(), 1e18, supply);
        if (current > highWaterMarkPerShare) highWaterMarkPerShare = current;
    }

    function _feeOn(uint256 grossAssets) internal view returns (uint256) {
        return Math.mulDiv(grossAssets, withdrawalFeeBps, 10_000);
    }

    function _grossUpForFee(uint256 netAssets) internal view returns (uint256) {
        if (withdrawalFeeBps == 0) return netAssets;
        uint256 feeDenominator = 10_000 - withdrawalFeeBps;
        return Math.mulDiv(netAssets, 10_000, feeDenominator, Math.Rounding.Ceil);
    }

    function _grossRedeemAssets(uint256 shares) internal view returns (uint256) {
        return super.previewRedeem(shares);
    }

    function _validateStrategy(address strategy) private view {
        require(strategy.code.length > 0, "strategy has no code");
        require(IStrategyAdapter(strategy).asset() == IERC20(asset()), "strategy asset mismatch");
        require(IStrategyAdapter(strategy).vault() == address(this), "strategy vault mismatch");
    }
}
