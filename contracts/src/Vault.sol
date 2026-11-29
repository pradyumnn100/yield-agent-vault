// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IStrategyAdapter} from "./IStrategyAdapter.sol";

contract Vault is ERC4626, AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant AGENT_ROLE = keccak256("AGENT_ROLE");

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

    constructor(IERC20 asset_, string memory name_, string memory symbol_, address strategy_)
        ERC4626(asset_)
        ERC20(name_, symbol_)
    {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        if (strategy_ != address(0)) _validateStrategy(strategy_);
        activeStrategy = IStrategyAdapter(strategy_);
    }

    /// @dev Bootstrap configuration is allowed only before the vault has shareholders.
    /// Live strategy changes must use the timelocked approval and rebalance flow.
    function setStrategy(address newStrategy) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(totalSupply() == 0, "vault already funded");
        require(newStrategy != address(0), "zero address");
        _validateStrategy(newStrategy);
        activeStrategy = IStrategyAdapter(newStrategy);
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

    function rebalance(address newStrategy) external onlyRole(AGENT_ROLE) nonReentrant {
        require(isApprovedStrategy[newStrategy], "not whitelisted");
        _validateStrategy(newStrategy);
        uint256 strategyAssets = activeStrategy.totalDeposited();
        uint256 amount = strategyAssets + IERC20(asset()).balanceOf(address(this));

        if (strategyAssets > 0) {
            activeStrategy.withdraw(strategyAssets);
        }
        if (amount > 0) {
            IERC20(asset()).forceApprove(newStrategy, amount);
        }

        activeStrategy = IStrategyAdapter(newStrategy);

        if (amount > 0) {
            activeStrategy.deposit(amount);
        }
    }

    function totalAssets() public view override returns (uint256) {
        uint256 idleAssets = IERC20(asset()).balanceOf(address(this));
        if (address(activeStrategy) == address(0)) return idleAssets;
        return idleAssets + activeStrategy.totalDeposited();
    }

    function maxDeposit(address receiver) public view override returns (uint256) {
        if (address(activeStrategy) == address(0)) return 0;
        return super.maxDeposit(receiver);
    }

    function maxMint(address receiver) public view override returns (uint256) {
        if (address(activeStrategy) == address(0)) return 0;
        return super.maxMint(receiver);
    }

    function deposit(uint256 assets, address receiver) public override nonReentrant returns (uint256) {
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver) public override nonReentrant returns (uint256) {
        return super.mint(shares, receiver);
    }

    function withdraw(uint256 assets, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256 shares)
    {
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
        super._deposit(caller, receiver, assets, shares);
        IERC20(asset()).forceApprove(address(activeStrategy), assets);
        activeStrategy.deposit(assets);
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
            activeStrategy.withdraw(grossAssets - idleAssets);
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

        emit Withdraw(caller, receiver, owner, netAssets, shares);
    }

    function _feeOn(uint256 grossAssets) private view returns (uint256) {
        return Math.mulDiv(grossAssets, withdrawalFeeBps, 10_000);
    }

    function _grossUpForFee(uint256 netAssets) private view returns (uint256) {
        if (withdrawalFeeBps == 0) return netAssets;
        uint256 feeDenominator = 10_000 - withdrawalFeeBps;
        return Math.mulDiv(netAssets, 10_000, feeDenominator, Math.Rounding.Ceil);
    }

    function _validateStrategy(address strategy) private view {
        require(strategy.code.length > 0, "strategy has no code");
        require(IStrategyAdapter(strategy).asset() == IERC20(asset()), "strategy asset mismatch");
        require(IStrategyAdapter(strategy).vault() == address(this), "strategy vault mismatch");
    }
}
