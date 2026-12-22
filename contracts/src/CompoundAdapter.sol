// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IStrategyAdapter} from "./IStrategyAdapter.sol";
import {IComet} from "./IComet.sol";

contract CompoundAdapter is IStrategyAdapter {
    using SafeERC20 for IERC20;

    IERC20 public immutable override asset;
    IComet public immutable comet;
    address public immutable override vault;
    address public immutable apyAdmin;

    modifier onlyVault() {
        require(msg.sender == vault, "not vault");
        _;
    }

    constructor(address asset_, address comet_, address vault_) {
        require(asset_ != address(0) && comet_ != address(0) && vault_ != address(0), "zero address");
        asset = IERC20(asset_);
        comet = IComet(comet_);
        require(comet.baseToken() == asset_, "Comet base asset mismatch");
        vault = vault_;
        apyAdmin = msg.sender;
    }

    function deposit(uint256 amount) external onlyVault {
        asset.safeTransferFrom(msg.sender, address(this), amount);
        asset.forceApprove(address(comet), amount);
        comet.supply(address(asset), amount);
    }

    function withdraw(uint256 amount) external onlyVault {
        comet.withdrawTo(msg.sender, address(asset), amount); // sends straight back to vault
    }

    function totalDeposited() external view returns (uint256) {
        return comet.balanceOf(address(this));
    }

    uint256 public mockAPY;
    bool public mockAPYEnabled;

    function setMockAPY(uint256 apy) external {
        require(msg.sender == apyAdmin, "not APY admin");
        mockAPY = apy;
    }

    function setMockAPYEnabled(bool enabled) external {
        require(msg.sender == apyAdmin, "not APY admin");
        mockAPYEnabled = enabled;
    }

    function currentAPY() external view returns (uint256) {
        if (mockAPYEnabled) return mockAPY;
        uint256 utilization = comet.getUtilization();
        uint256 perSecondRate = comet.getSupplyRate(utilization);
        return perSecondRate * 365 days * 10_000 / 1e18;
    }
}
