// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vault} from "../src/Vault.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {CompoundAdapter} from "../src/CompoundAdapter.sol";
import {IComet} from "../src/IComet.sol";

/// @notice Opt-in read integration check against configured live protocol deployments.
/// @dev Set RUN_FORK_TESTS=true and supply the exact market addresses in contracts/.env.
contract VaultForkTest is Test {
    function testConfiguredAaveAndCompoundForkReads() public {
        if (!vm.envOr("RUN_FORK_TESTS", false)) return;

        vm.createSelectFork(vm.envString("FORK_RPC_URL"));
        IERC20 asset = IERC20(vm.envAddress("FORK_ASSET_ADDRESS"));
        address pool = vm.envAddress("FORK_AAVE_POOL_ADDRESS");
        address aToken = vm.envAddress("FORK_AAVE_ATOKEN_ADDRESS");
        address comet = vm.envAddress("FORK_COMET_ADDRESS");
        uint256 amount = vm.envOr("FORK_TEST_AMOUNT", uint256(100e18));
        assertGt(address(asset).code.length, 0, "asset contract missing");
        assertGt(pool.code.length, 0, "Aave pool missing");
        assertGt(aToken.code.length, 0, "aToken missing");
        assertGt(comet.code.length, 0, "Comet market missing");
        assertEq(vm.envAddress("FORK_ASSET_ADDRESS"), IComet(comet).baseToken(), "Comet base token must match vault asset");

        Vault vault = new Vault(asset, "Fork Vault", "fvDAI", address(0));
        AaveAdapter aave = new AaveAdapter(address(asset), aToken, address(vault), pool);
        CompoundAdapter compound = new CompoundAdapter(address(asset), comet, address(vault));
        vault.setStrategy(address(aave));

        assertEq(address(aave.asset()), address(asset));
        assertEq(aave.vault(), address(vault));
        assertEq(address(compound.asset()), address(asset));
        assertEq(compound.vault(), address(vault));
        // Exercise the real protocol rate and balance selectors. This verifies ABI compatibility;
        // protocol-specific deposit/withdraw behavior still needs market-specific funded fork tests.
        aave.currentAPY();
        compound.currentAPY();
        aave.totalDeposited();
        compound.totalDeposited();

        deal(address(asset), address(this), amount * 2);
        asset.approve(address(vault), amount);
        vault.deposit(amount, address(this));
        vault.redeem(vault.balanceOf(address(this)), address(this), address(this));
        assertGe(asset.balanceOf(address(this)), amount, "Aave fork round trip lost principal");

        Vault compoundVault = new Vault(asset, "Fork Comet Vault", "fcDAI", address(0));
        CompoundAdapter compoundRoundTrip = new CompoundAdapter(address(asset), comet, address(compoundVault));
        compoundVault.setStrategy(address(compoundRoundTrip));
        asset.approve(address(compoundVault), amount);
        compoundVault.deposit(amount, address(this));
        compoundVault.redeem(compoundVault.balanceOf(address(this)), address(this), address(this));
        assertGe(asset.balanceOf(address(this)), amount * 2, "Compound fork round trip lost principal");
    }
}
