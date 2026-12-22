// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Vault} from "./Vault.sol";
import {IWETH} from "./IWETH.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice ERC-4626 WETH strategy vault with native ETH entry and exit functions.
/// @dev WETH is the accounting asset; native ETH is wrapped on deposit and unwrapped on exit.
contract EtherVault is Vault {
    using SafeERC20 for IERC20;

    IWETH public immutable wrappedNative;
    error ZeroAmount();
    error InvalidReceiver();
    error EthTransferFailed();

    constructor(IWETH weth_, address initialStrategy_)
        Vault(IERC20(address(weth_)), "Ether Yield Vault", "yvETH", initialStrategy_)
    {
        require(address(weth_).code.length != 0, "WETH has no code");
        wrappedNative = weth_;
    }

    function depositETH(address receiver) external payable nonReentrant whenNotPaused returns (uint256 shares) {
        if (msg.value == 0) revert ZeroAmount();
        if (receiver == address(0)) revert InvalidReceiver();
        _collectPerformanceFee();
        require(msg.value <= maxDeposit(receiver), "deposit exceeds max");
        uint256 assetsBefore = totalAssets();
        shares = previewDeposit(msg.value);
        require(shares != 0, "zero shares");

        wrappedNative.deposit{value: msg.value}();
        _mint(receiver, shares);
        emit Deposit(_msgSender(), receiver, msg.value, shares);
        IERC20(address(wrappedNative)).forceApprove(address(activeStrategy), msg.value);
        activeStrategy.deposit(msg.value);
        require(totalAssets() >= assetsBefore + msg.value, "adapter deposited less than expected");
    }

    function withdrawETH(uint256 assets, address payable receiver, address owner)
        external
        nonReentrant
        returns (uint256 shares)
    {
        if (assets == 0) revert ZeroAmount();
        if (receiver == address(0)) revert InvalidReceiver();
        _collectPerformanceFee();
        require(assets <= maxWithdraw(owner), "exceeds max withdraw");
        uint256 grossAssets = _grossUpForFee(assets);
        shares = previewWithdraw(assets);
        _withdrawAndUnwrap(_msgSender(), receiver, owner, grossAssets, assets, shares);
    }

    function redeemETH(uint256 shares, address payable receiver, address owner)
        external
        nonReentrant
        returns (uint256 assets)
    {
        if (shares == 0) revert ZeroAmount();
        if (receiver == address(0)) revert InvalidReceiver();
        _collectPerformanceFee();
        require(shares <= maxRedeem(owner), "exceeds max redeem");
        uint256 grossAssets = _grossRedeemAssets(shares);
        assets = grossAssets - _feeOn(grossAssets);
        _withdrawAndUnwrap(_msgSender(), receiver, owner, grossAssets, assets, shares);
    }

    function _withdrawAndUnwrap(
        address caller,
        address payable receiver,
        address owner,
        uint256 grossAssets,
        uint256 netAssets,
        uint256 shares
    ) private {
        uint256 idle = wrappedNative.balanceOf(address(this));
        if (grossAssets > idle) {
            uint256 beforeBalance = idle;
            activeStrategy.withdraw(grossAssets - idle);
            require(wrappedNative.balanceOf(address(this)) - beforeBalance >= grossAssets - idle, "adapter returned less than expected");
        }
        if (caller != owner) _spendAllowance(owner, caller, shares);
        _burn(owner, shares);

        uint256 fee = grossAssets - netAssets;
        if (fee > 0) {
            IERC20(address(wrappedNative)).safeTransfer(feeCollector, fee);
            emit FeeCollected(feeCollector, fee);
        }
        wrappedNative.withdraw(netAssets);
        (bool ok,) = receiver.call{value: netAssets}("");
        if (!ok) revert EthTransferFailed();
        _updateHighWaterMark();
        emit Withdraw(caller, receiver, owner, netAssets, shares);
    }

    receive() external payable {
        require(msg.sender == address(wrappedNative), "only WETH may send ETH");
    }
}
