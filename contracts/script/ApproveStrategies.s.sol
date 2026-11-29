// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script} from "forge-std/Script.sol";
import {Vault} from "../src/Vault.sol";

/// @dev Run at least one hour after DeployPhase3, using the deployed vault and adapter addresses.
contract ApproveStrategies is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address vaultAddress = vm.envAddress("VAULT_ADDRESS");
        address aaveAdapterAddress = vm.envAddress("AAVE_ADAPTER_ADDRESS");
        address compoundAdapterAddress = vm.envAddress("COMPOUND_ADAPTER_ADDRESS");

        vm.startBroadcast(deployerKey);
        Vault vault = Vault(vaultAddress);
        vault.approveStrategy(aaveAdapterAddress);
        vault.approveStrategy(compoundAdapterAddress);
        vm.stopBroadcast();
    }
}
