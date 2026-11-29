// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IStrategyAdapter {
    function asset() external view returns (IERC20);
    function vault() external view returns (address);
    function deposit(uint256 amount) external;
    function withdraw(uint256 amount) external;
    function totalDeposited() external view returns (uint256);
    function currentAPY() external view returns (uint256);
}
