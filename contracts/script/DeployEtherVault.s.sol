// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {EtherVault} from "../src/EtherVault.sol";
import {IWETH} from "../src/IWETH.sol";
import {IComet} from "../src/IComet.sol";
import {MockWETH} from "../src/MockWETH.sol";
import {AaveAdapter} from "../src/AaveAdapter.sol";
import {CompoundAdapter} from "../src/CompoundAdapter.sol";
import {MockAavePool} from "../test/mocks/MockAavePool.sol";
import {MockCompoundPool} from "../test/mocks/MockCompoundPool.sol";

/// @notice Native ETH vault deployment. Mock markets are selected by default for Sepolia demos.
contract DeployEtherVault is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("ETH_VAULT_DEPLOYER_PRIVATE_KEY");
        address agentAddress = vm.envAddress("AGENT_ADDRESS");
        address feeCollector = vm.envOr("FEE_COLLECTOR", vm.addr(deployerKey));
        uint256 withdrawalFeeBps = vm.envOr("WITHDRAWAL_FEE_BPS", uint256(50));
        uint256 performanceFeeBps = vm.envOr("PERFORMANCE_FEE_BPS", uint256(1_000));
        bool useMockMarkets = vm.envOr("USE_MOCK_MARKETS", true);

        vm.startBroadcast(deployerKey);
        IWETH weth;
        address aavePoolAddress;
        address aTokenAddress;
        address compoundMarketAddress;

        if (useMockMarkets) {
            MockWETH mockWETH = new MockWETH();
            MockAavePool mockAavePool = new MockAavePool(address(mockWETH));
            MockCompoundPool mockCompoundMarket = new MockCompoundPool(address(mockWETH));
            weth = IWETH(address(mockWETH));
            aavePoolAddress = address(mockAavePool);
            aTokenAddress = address(mockAavePool.aToken());
            compoundMarketAddress = address(mockCompoundMarket);
            console.log("MockWETH:", address(mockWETH));
        } else {
            weth = IWETH(vm.envAddress("WETH_ADDRESS"));
            aavePoolAddress = vm.envAddress("AAVE_POOL_ADDRESS");
            aTokenAddress = vm.envAddress("AWETH_ADDRESS");
            compoundMarketAddress = vm.envAddress("COMPOUND_COMET_ADDRESS");
            require(IComet(compoundMarketAddress).baseToken() == address(weth), "Comet base token must match WETH");
        }

        EtherVault vault = new EtherVault(weth, address(0));
        AaveAdapter aaveAdapter = new AaveAdapter(address(weth), aTokenAddress, address(vault), aavePoolAddress);
        CompoundAdapter compoundAdapter = new CompoundAdapter(address(weth), compoundMarketAddress, address(vault));

        vault.setStrategy(address(aaveAdapter));
        vault.setFeeCollector(feeCollector);
        vault.setWithdrawalFee(withdrawalFeeBps);
        vault.setPerformanceFee(performanceFeeBps);
        vault.setSafetyParameters(100_000 ether, type(uint256).max, 1 hours, 100);
        vault.proposeStrategy(address(compoundAdapter));
        vault.grantRole(vault.AGENT_ROLE(), agentAddress);

        if (vm.envOr("USE_MOCK_APY", false)) {
            aaveAdapter.setMockAPY(vm.envOr("MOCK_AAVE_APY_BPS", uint256(0)));
            compoundAdapter.setMockAPY(vm.envOr("MOCK_COMPOUND_APY_BPS", uint256(0)));
            aaveAdapter.setMockAPYEnabled(true);
            compoundAdapter.setMockAPYEnabled(true);
        }

        console.log("WETH:", address(weth));
        console.log("EtherVault:", address(vault));
        console.log("AaveAdapter:", address(aaveAdapter));
        console.log("CompoundAdapter:", address(compoundAdapter));
        console.log("Agent:", agentAddress);
        console.log("Fee collector:", feeCollector);
        vm.stopBroadcast();
    }
}
