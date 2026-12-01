// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice A simple native ETH vault. Shares track deposited ETH 1:1; this vault does not farm yield.
contract EtherVault is ERC20 {
    error ZeroAmount();
    error InsufficientAssets();

    event Deposit(address indexed caller, address indexed receiver, uint256 assets, uint256 shares);
    event Withdraw(address indexed caller, address indexed receiver, uint256 assets, uint256 shares);

    constructor() ERC20("Sepolia Ether Vault", "yvETH") {}

    function totalAssets() public view returns (uint256) { return address(this).balance; }

    function deposit(address receiver) external payable returns (uint256 shares) {
        if (msg.value == 0) revert ZeroAmount();
        shares = msg.value;
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, msg.value, shares);
    }

    function withdraw(uint256 assets, address payable receiver) external returns (uint256 shares) {
        if (assets == 0) revert ZeroAmount();
        if (assets > address(this).balance) revert InsufficientAssets();
        shares = assets;
        _burn(msg.sender, shares);
        (bool ok,) = receiver.call{value: assets}("");
        require(ok, "ETH transfer failed");
        emit Withdraw(msg.sender, receiver, assets, shares);
    }

    function redeem(uint256 shares, address payable receiver) external returns (uint256 assets) {
        if (shares == 0) revert ZeroAmount();
        if (shares > address(this).balance) revert InsufficientAssets();
        assets = shares;
        _burn(msg.sender, shares);
        (bool ok,) = receiver.call{value: assets}("");
        require(ok, "ETH transfer failed");
        emit Withdraw(msg.sender, receiver, assets, shares);
    }

    receive() external payable { revert("Use deposit"); }
}
