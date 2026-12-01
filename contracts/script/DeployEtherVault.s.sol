// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {EtherVault} from "../src/EtherVault.sol";

contract DeployEtherVault is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("ETH_VAULT_DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        EtherVault vault = new EtherVault();
        console.log("EtherVault:", address(vault));
        vm.stopBroadcast();
    }
}
