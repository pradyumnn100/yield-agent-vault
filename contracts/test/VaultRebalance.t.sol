// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {Vault} from "../src/Vault.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {CompoundAdapter} from "../src/CompoundAdapter.sol";
import {MockAavePool} from "./mocks/MockAavePool.sol";
import {MockCompoundPool} from "./mocks/MockCompoundPool.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockDAI is ERC20 {
    constructor() ERC20("Mock DAI", "mDAI") {
        _mint(msg.sender, 1_000_000e18);
    }
}

contract VaultRebalanceTest is Test {
    Vault vault;
    AaveAdapter aaveAdapter;
    CompoundAdapter compoundAdapter;
    MockAavePool aavePool;
    MockCompoundPool compoundPool;
    MockDAI dai;
    address user = address(0xBEEF);

    function setUp() public {
        dai = new MockDAI();
        aavePool = new MockAavePool(address(dai));
        compoundPool = new MockCompoundPool(address(dai));

        vault = new Vault(dai, "Yield Vault DAI", "yvDAI", address(0));
        aaveAdapter = new AaveAdapter(address(dai), address(aavePool.aToken()), address(vault), address(aavePool));
        compoundAdapter = new CompoundAdapter(address(dai), address(compoundPool), address(vault));

        vault.setStrategy(address(aaveAdapter));
        vault.grantRole(vault.AGENT_ROLE(), address(this));
        vault.proposeStrategy(address(compoundAdapter));
        vm.warp(block.timestamp + vault.STRATEGY_TIMELOCK() + 1);
        vault.approveStrategy(address(compoundAdapter));

        dai.transfer(user, 1_000e18);
    }

    function testRebalanceMovesFundsBetweenStrategies() public {
        vm.startPrank(user);
        dai.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();

        assertEq(aaveAdapter.totalDeposited(), 100e18);
        assertEq(compoundAdapter.totalDeposited(), 0);
        dai.transfer(address(vault), 10e18);
        console.log("Before rebalance - Aave:", aaveAdapter.totalDeposited());

        vault.rebalance(address(compoundAdapter));

        assertEq(aaveAdapter.totalDeposited(), 0);
        assertEq(compoundAdapter.totalDeposited(), 110e18);
        console.log("After rebalance - Compound:", compoundAdapter.totalDeposited());

        assertEq(vault.totalAssets(), 110e18); // strategy move preserves idle and invested assets

        vm.startPrank(user);
        vault.redeem(vault.balanceOf(user), user, user);
        vm.stopPrank();

        assertEq(dai.balanceOf(user), 1_010e18 - 1);
        console.log("User balance after withdraw:", dai.balanceOf(user));
    }

    function testCannotApproveStrategyBeforeTimelock() public {
        MockAavePool otherPool = new MockAavePool(address(dai));
        AaveAdapter pendingAdapter =
            new AaveAdapter(address(dai), address(otherPool.aToken()), address(vault), address(otherPool));
        vault.proposeStrategy(address(pendingAdapter));

        vm.expectRevert("timelock not elapsed");
        vault.approveStrategy(address(pendingAdapter));
    }

    function testCannotProposeStrategyWithoutCode() public {
        vm.expectRevert("strategy has no code");
        vault.proposeStrategy(address(0x9999));
    }

    function testCannotProposeStrategyForDifferentAsset() public {
        MockDAI otherAsset = new MockDAI();
        CompoundAdapter wrongAssetAdapter =
            new CompoundAdapter(address(otherAsset), address(compoundPool), address(vault));

        vm.expectRevert("strategy asset mismatch");
        vault.proposeStrategy(address(wrongAssetAdapter));
    }

    function testCannotProposeStrategyBoundToDifferentVault() public {
        Vault otherVault = new Vault(dai, "Other Vault", "ovDAI", address(0));
        AaveAdapter wrongVaultAdapter =
            new AaveAdapter(address(dai), address(aavePool.aToken()), address(otherVault), address(aavePool));

        vm.expectRevert("strategy vault mismatch");
        vault.proposeStrategy(address(wrongVaultAdapter));
    }

    function testCannotBootstrapStrategyAfterSharesExist() public {
        vm.startPrank(user);
        dai.approve(address(vault), 1e18);
        vault.deposit(1e18, user);
        vm.stopPrank();

        vm.expectRevert("vault already funded");
        vault.setStrategy(address(compoundAdapter));
    }

    function testOnlyAdapterDeployerCanSetMockAPY() public {
        vm.prank(user);
        vm.expectRevert("not APY admin");
        aaveAdapter.setMockAPY(500);

        aaveAdapter.setMockAPY(500);
        aaveAdapter.setMockAPYEnabled(true);
        assertEq(aaveAdapter.currentAPY(), 500);
    }

    function testInitialStrategyIsWhitelistedAtBootstrap() public view {
        assertTrue(vault.isApprovedStrategy(address(aaveAdapter)));
    }

    function testDepositCapLimitsMaximumDeposit() public {
        vault.setSafetyParameters(150e18, type(uint256).max, 0, 100);
        vm.startPrank(user);
        dai.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();
        assertEq(vault.maxDeposit(user), 50e18);
        vm.prank(user);
        vm.expectRevert();
        vault.deposit(50e18 + 1, user);
    }

    function testPauseRoleStopsDepositsAndCanResume() public {
        vault.pause();
        vm.startPrank(user);
        dai.approve(address(vault), 1e18);
        vm.expectRevert();
        vault.deposit(1e18, user);
        vm.stopPrank();
        vault.unpause();
        vm.prank(user);
        vault.deposit(1e18, user);
        assertEq(vault.balanceOf(user), 1e18);
    }

    function testPausedVaultStillAllowsShareholdersToExit() public {
        vm.startPrank(user);
        dai.approve(address(vault), 1e18);
        vault.deposit(1e18, user);
        vm.stopPrank();

        vault.pause();
        uint256 shares = vault.balanceOf(user);
        vm.prank(user);
        vault.redeem(shares, user, user);
        assertEq(dai.balanceOf(user), 1_000e18);
    }

    function testRebalanceAmountLimitAndCooldown() public {
        vm.startPrank(user);
        dai.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();
        vault.setSafetyParameters(0, 99e18, 1 hours, 100);
        vm.expectRevert("rebalance exceeds limit");
        vault.rebalance(address(compoundAdapter));
        vault.setSafetyParameters(0, type(uint256).max, 1 hours, 100);
        vault.rebalance(address(compoundAdapter));
        vm.expectRevert("rebalance cooldown");
        vault.rebalance(address(aaveAdapter));
    }

    function testRebalanceRevertsWhenAdapterReturnsLessThanRequested() public {
        vm.startPrank(user);
        dai.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();
        aavePool.setWithdrawalFee(100);
        vm.expectRevert("adapter returned less than expected");
        vault.rebalance(address(compoundAdapter));
    }

    function testPerformanceFeeOnlyChargesGainsAndPreservesHighWaterMark() public {
        address collector = address(0xCAFE);
        vault.setFeeCollector(collector);
        vault.setPerformanceFee(1_000);
        vm.startPrank(user);
        dai.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();

        aavePool.aToken().mint(address(aaveAdapter), 20e18);
        vault.harvestPerformanceFee();
        assertEq(dai.balanceOf(collector), 2e18);
        assertEq(vault.totalAssets(), 118e18);
        uint256 mark = vault.highWaterMarkPerShare();

        aavePool.aToken().burn(address(aaveAdapter), 10e18);
        aavePool.aToken().mint(address(aaveAdapter), 10e18);
        vault.harvestPerformanceFee();
        assertEq(dai.balanceOf(collector), 2e18);
        assertEq(vault.highWaterMarkPerShare(), mark);
    }

    function testAdaptersReadAnnualizedMarketRates() public {
        aavePool.setLiquidityRate(5e25);
        assertEq(aaveAdapter.currentAPY(), 500);
        compoundPool.setSupplyRate(1_585_489_599, 0);
        assertApproxEqAbs(compoundAdapter.currentAPY(), 500, 1);
    }
}
