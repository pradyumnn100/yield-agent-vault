// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract MockCompoundPool {
    IERC20 public asset;
    mapping(address => uint256) public balances;
    uint64 public supplyRatePerSecond;
    uint256 public utilization;

    constructor(address asset_) {
        asset = IERC20(asset_);
    }

    function supply(address, uint256 amount) external {
        asset.transferFrom(msg.sender, address(this), amount);
        balances[msg.sender] += amount;
    }

    function withdrawTo(address to, address, uint256 amount) external {
        balances[msg.sender] -= amount;
        asset.transfer(to, amount);
    }

    function balanceOf(address account) external view returns (uint256) {
        return balances[account];
    }

    function setSupplyRate(uint64 rate, uint256 utilization_) external {
        supplyRatePerSecond = rate;
        utilization = utilization_;
    }

    function getUtilization() external view returns (uint256) { return utilization; }
    function getSupplyRate(uint256) external view returns (uint64) { return supplyRatePerSecond; }
    function baseToken() external view returns (address) { return address(asset); }
}
