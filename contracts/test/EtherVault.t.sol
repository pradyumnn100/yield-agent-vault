// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {EtherVault} from "../src/EtherVault.sol";
import {MockWETH} from "../src/MockWETH.sol";
import {IWETH} from "../src/IWETH.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {MockAavePool} from "./mocks/MockAavePool.sol";

contract EtherVaultTest is Test {
    EtherVault private vault;
    MockWETH private weth;
    MockAavePool private pool;
    address private user = address(0xBEEF);

    function setUp() public {
        weth = new MockWETH();
        pool = new MockAavePool(address(weth));
        vault = new EtherVault(IWETH(address(weth)), address(0));
        AaveAdapter adapter = new AaveAdapter(address(weth), address(pool.aToken()), address(vault), address(pool));
        vault.setStrategy(address(adapter));
        vm.deal(user, 10 ether);
    }

    function testDepositNativeEthWrapsToWethAndMintsShares() public {
        vm.prank(user);
        uint256 shares = vault.depositETH{value: 2 ether}(user);
        assertEq(shares, 2 ether);
        assertEq(vault.balanceOf(user), 2 ether);
        assertEq(vault.totalAssets(), 2 ether);
        assertEq(weth.balanceOf(address(vault)), 0);
    }

    function testWithdrawETHReturnsNativeEth() public {
        vm.prank(user);
        vault.depositETH{value: 3 ether}(user);
        uint256 before = user.balance;
        vm.prank(user);
        uint256 shares = vault.withdrawETH(1 ether, payable(user), user);
        assertEq(shares, 1 ether);
        assertEq(user.balance - before, 1 ether);
        assertEq(vault.balanceOf(user), 2 ether);
        assertEq(vault.totalAssets(), 2 ether);
    }

    function testRedeemETHReturnsNativeEthAndBurnsAllShares() public {
        vm.prank(user);
        vault.depositETH{value: 2 ether}(user);
        uint256 before = user.balance;
        vm.prank(user);
        uint256 assets = vault.redeemETH(2 ether, payable(user), user);
        assertEq(assets, 2 ether);
        assertEq(user.balance - before, 2 ether);
        assertEq(vault.balanceOf(user), 0);
        assertEq(vault.totalAssets(), 0);
    }

    function testRejectsZeroDeposit() public {
        vm.prank(user);
        vm.expectRevert(EtherVault.ZeroAmount.selector);
        vault.depositETH{value: 0}(user);
    }

    function testCannotWithdrawMoreThanOwnedShares() public {
        vm.prank(user);
        vault.depositETH{value: 1 ether}(user);
        vm.prank(user);
        vm.expectRevert();
        vault.withdrawETH(2 ether, payable(user), user);
    }
}
