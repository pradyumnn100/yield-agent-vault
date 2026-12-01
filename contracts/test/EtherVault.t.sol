// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {EtherVault} from "../src/EtherVault.sol";

contract EtherVaultTest is Test {
    EtherVault private vault;
    address private user = address(0xBEEF);

    function setUp() public {
        vault = new EtherVault();
        vm.deal(user, 10 ether);
    }

    function testDepositNativeEthMintsOneToOneShares() public {
        vm.prank(user);
        uint256 shares = vault.deposit{value: 2 ether}(user);

        assertEq(shares, 2 ether);
        assertEq(vault.balanceOf(user), 2 ether);
        assertEq(vault.totalAssets(), 2 ether);
    }

    function testWithdrawReturnsEthAndBurnsShares() public {
        vm.prank(user);
        vault.deposit{value: 3 ether}(user);

        uint256 before = user.balance;
        vm.prank(user);
        uint256 shares = vault.withdraw(1 ether, payable(user));

        assertEq(shares, 1 ether);
        assertEq(user.balance - before, 1 ether);
        assertEq(vault.balanceOf(user), 2 ether);
        assertEq(vault.totalAssets(), 2 ether);
    }

    function testRedeemReturnsEthAndBurnsAllShares() public {
        vm.prank(user);
        vault.deposit{value: 2 ether}(user);

        uint256 before = user.balance;
        vm.prank(user);
        uint256 assets = vault.redeem(2 ether, payable(user));

        assertEq(assets, 2 ether);
        assertEq(user.balance - before, 2 ether);
        assertEq(vault.balanceOf(user), 0);
        assertEq(vault.totalAssets(), 0);
    }

    function testRejectsZeroDeposit() public {
        vm.prank(user);
        vm.expectRevert(EtherVault.ZeroAmount.selector);
        vault.deposit{value: 0}(user);
    }

    function testCannotWithdrawMoreThanOwnedShares() public {
        vm.prank(user);
        vault.deposit{value: 1 ether}(user);

        vm.prank(user);
        vm.expectRevert();
        vault.withdraw(2 ether, payable(user));
    }
}
