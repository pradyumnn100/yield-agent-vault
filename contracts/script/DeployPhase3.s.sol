// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {Vault} from "../src/Vault.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {CompoundAdapter} from "../src/CompoundAdapter.sol";
import {MockAavePool} from "../test/mocks/MockAavePool.sol";
import {MockCompoundPool} from "../test/mocks/MockCompoundPool.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockDAI is ERC20 {
    mapping(address => uint256) public lastFaucetAt;
    constructor() ERC20("Mock DAI", "mDAI") {
        _mint(msg.sender, 1_000_000e18);
    }

    function faucet() external {
        require(block.timestamp >= lastFaucetAt[msg.sender] + 1 days, "faucet cooldown");
        lastFaucetAt[msg.sender] = block.timestamp;
        _mint(msg.sender, 1_000e18);
    }
}

contract DeployPhase3 is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address agentAddress = vm.envAddress("AGENT_ADDRESS");
        address feeCollector = vm.envOr("FEE_COLLECTOR", vm.addr(deployerKey));
        uint256 withdrawalFeeBps = vm.envOr("WITHDRAWAL_FEE_BPS", uint256(50));
        uint256 performanceFeeBps = vm.envOr("PERFORMANCE_FEE_BPS", uint256(1_000));
        vm.startBroadcast(deployerKey);

        MockDAI dai = new MockDAI();
        MockAavePool aavePool = new MockAavePool(address(dai));
        MockCompoundPool compoundPool = new MockCompoundPool(address(dai));

        Vault vault = new Vault(dai, "Yield Vault DAI", "yvDAI", address(0));
        AaveAdapter aaveAdapter =
            new AaveAdapter(address(dai), address(aavePool.aToken()), address(vault), address(aavePool));
        CompoundAdapter compoundAdapter = new CompoundAdapter(address(dai), address(compoundPool), address(vault));

        vault.setStrategy(address(aaveAdapter));
        vault.setFeeCollector(feeCollector);
        vault.setWithdrawalFee(withdrawalFeeBps);
        vault.setPerformanceFee(performanceFeeBps);
        vault.setSafetyParameters(100_000e18, type(uint256).max, 1 hours, 100);
        vault.proposeStrategy(address(aaveAdapter));
        vault.proposeStrategy(address(compoundAdapter));
        vault.grantRole(vault.AGENT_ROLE(), agentAddress);
        if (vm.envOr("USE_MOCK_APY", false)) {
            aaveAdapter.setMockAPY(vm.envOr("MOCK_AAVE_APY_BPS", uint256(0)));
            compoundAdapter.setMockAPY(vm.envOr("MOCK_COMPOUND_APY_BPS", uint256(0)));
            aaveAdapter.setMockAPYEnabled(true);
            compoundAdapter.setMockAPYEnabled(true);
        }

        console.log("DAI:", address(dai));
        console.log("Vault:", address(vault));
        console.log("AaveAdapter:", address(aaveAdapter));
        console.log("CompoundAdapter:", address(compoundAdapter));

        vm.stopBroadcast();
    }
}
