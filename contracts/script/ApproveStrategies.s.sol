// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script} from "forge-std/Script.sol";
import {Vault} from "../src/Vault.sol";

/// @dev Run at least one hour after DeployEtherVault, using the deployed vault and adapter addresses.
contract ApproveStrategies is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("ETH_VAULT_DEPLOYER_PRIVATE_KEY");
        address vaultAddress = vm.envAddress("VAULT_ADDRESS");
        address compoundAdapterAddress = vm.envAddress("COMPOUND_ADAPTER_ADDRESS");

        vm.startBroadcast(deployerKey);
        Vault vault = Vault(vaultAddress);
        vault.approveStrategy(compoundAdapterAddress);
        vm.stopBroadcast();
    }
}
