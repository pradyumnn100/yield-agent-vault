// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {Vault} from "../src/Vault.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {MockAavePool} from "./mocks/MockAavePool.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockAsset is ERC20 {
    constructor() ERC20("Mock Asset", "mASSET") {
        _mint(msg.sender, 1_000_000e18);
    }
}

contract VaultFeeTest is Test {
    Vault vault;
    AaveAdapter adapter;
    MockAavePool pool;
    MockAsset asset;
    address user = address(0xBEEF);
    address feeCollector = address(0xFEE5);

    function setUp() public {
        asset = new MockAsset();
        pool = new MockAavePool(address(asset));

        vault = new Vault(asset, "Yield Vault ETH", "yvETH", address(0));
        adapter = new AaveAdapter(address(asset), address(pool.aToken()), address(vault), address(pool));
        vault.setStrategy(address(adapter));

        vault.setFeeCollector(feeCollector);
        vault.setWithdrawalFee(50); // 0.5%

        asset.transfer(user, 1_000e18);
    }

    function testWithdrawalFeeSplitsCorrectly() public {
        vm.startPrank(user);
        asset.approve(address(vault), 100e18);
        vault.deposit(100e18, user);

        uint256 userBalBefore = asset.balanceOf(user);
        vault.redeem(vault.balanceOf(user), user, user);
        vm.stopPrank();

        uint256 userReceived = asset.balanceOf(user) - userBalBefore;
        uint256 feeCollected = asset.balanceOf(feeCollector);

        // 0.5% of 100 ETH = 0.5 ETH fee, 99.5 ETH to user
        assertEq(feeCollected, 0.5e18);
        assertEq(userReceived, 99.5e18);
        assertEq(feeCollected + userReceived, 100e18); // no funds lost or created

        console.log("User received:", userReceived);
        console.log("Fee collected:", feeCollected);
    }

    function testZeroFeeByDefault() public {
        // Confirms existing behavior is unaffected when fee isn't configured
        Vault freshVault = new Vault(asset, "No Fee Vault", "nfETH", address(0));
        AaveAdapter freshAdapter =
            new AaveAdapter(address(asset), address(pool.aToken()), address(freshVault), address(pool));
        freshVault.setStrategy(address(freshAdapter));

        vm.startPrank(user);
        asset.approve(address(freshVault), 50e18);
        freshVault.deposit(50e18, user);
        uint256 before = asset.balanceOf(user);
        freshVault.redeem(freshVault.balanceOf(user), user, user);
        vm.stopPrank();

        assertEq(asset.balanceOf(user) - before, 50e18); // full amount back, zero fee
    }

    function testWithdrawPreviewAndPayoutIncludeFee() public {
        vm.startPrank(user);
        asset.approve(address(vault), 100e18);
        vault.deposit(100e18, user);

        uint256 shares = vault.previewWithdraw(99.5e18);
        assertEq(shares, 100e18);
        assertEq(vault.maxWithdraw(user), 99.5e18);

        uint256 before = asset.balanceOf(user);
        vault.withdraw(99.5e18, user, user);
        vm.stopPrank();

        assertEq(asset.balanceOf(user) - before, 99.5e18);
        assertEq(asset.balanceOf(feeCollector), 0.5e18);
        assertEq(vault.totalSupply(), 0);
    }

    function testCannotEnableFeeWithoutCollector() public {
        Vault freshVault = new Vault(asset, "No Collector", "ncETH", address(0));
        vm.expectRevert("fee collector not set");
        freshVault.setWithdrawalFee(50);
    }

    function testWithdrawTransfersExactlyRequestedAmountAtSmallScale() public {
        vm.startPrank(user);
        asset.approve(address(vault), 10_000);
        vault.deposit(10_000, user);

        uint256 before = asset.balanceOf(user);
        vault.withdraw(1, user, user);
        vm.stopPrank();

        assertEq(asset.balanceOf(user) - before, 1);
        assertEq(asset.balanceOf(feeCollector), 1);
    }
}
