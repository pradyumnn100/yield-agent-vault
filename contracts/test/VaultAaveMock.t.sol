// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {Vault} from "../src/Vault.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {MockAavePool, MockAToken} from "./mocks/MockAavePool.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockAsset is ERC20 {
    constructor() ERC20("Mock Asset", "mASSET") {
        _mint(msg.sender, 1_000_000e18);
    }
}

contract VaultAaveMockTest is Test {
    Vault vault;
    AaveAdapter adapter;
    MockAavePool pool;
    MockAsset asset;
    address user = address(0xBEEF);

    function setUp() public {
        asset = new MockAsset();
        pool = new MockAavePool(address(asset));

        vault = new Vault(asset, "Yield Vault ETH", "yvETH", address(0));
        adapter = new AaveAdapter(address(asset), address(pool.aToken()), address(vault), address(pool));
        vault.setStrategy(address(adapter));

        asset.transfer(user, 1_000e18);
    }

    function testDepositAndWithdraw() public {
        vm.startPrank(user);
        asset.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();

        assertEq(vault.totalAssets(), 100e18);
        console.log("Total assets after deposit:", vault.totalAssets());

        vm.startPrank(user);
        vault.redeem(vault.balanceOf(user), user, user);
        vm.stopPrank();

        assertEq(asset.balanceOf(user), 1_000e18);
        console.log("User balance after withdraw:", asset.balanceOf(user));
    }

    function testIdleAssetsAreIncludedAndWithdrawable() public {
        vm.startPrank(user);
        asset.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();

        asset.transfer(address(vault), 10e18);
        assertEq(vault.totalAssets(), 110e18);

        uint256 shares = vault.balanceOf(user);
        vm.prank(user);
        vault.redeem(shares, user, user);

        assertEq(asset.balanceOf(user), 1_010e18 - 1);
        assertEq(vault.totalAssets(), 1);
    }
}
