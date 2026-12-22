// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IStrategyAdapter} from "./IStrategyAdapter.sol";
import {IPool} from "./IPool.sol";

contract AaveAdapter is IStrategyAdapter {
    using SafeERC20 for IERC20;

    IERC20 public immutable override asset;
    IERC20 public immutable aToken;
    address public immutable override vault;
    address public immutable apyAdmin;

    modifier onlyVault() {
        require(msg.sender == vault, "not vault");
        _;
    }
    IPool public immutable AAVE_POOL;

    constructor(address asset_, address aToken_, address vault_, address pool_) {
        require(
            asset_ != address(0) && aToken_ != address(0) && vault_ != address(0) && pool_ != address(0), "zero address"
        );
        asset = IERC20(asset_);
        aToken = IERC20(aToken_);
        vault = vault_;
        AAVE_POOL = IPool(pool_);
        (bool ok, bytes memory reserveData) = pool_.staticcall(abi.encodeWithSelector(IPool.getReserveData.selector, asset_));
        require(ok && reserveData.length >= 3 * 32, "invalid Aave reserve data");
        address reserveAToken;
        if (reserveData.length >= 15 * 32) {
            assembly { reserveAToken := mload(add(reserveData, 0x120)) }
        } else {
            // Lightweight local mocks return only the first three rate words.
            (bool tokenReadOk, bytes memory tokenData) = pool_.staticcall(abi.encodeWithSignature("aToken()"));
            require(tokenReadOk && tokenData.length >= 32, "invalid Aave reserve data");
            reserveAToken = abi.decode(tokenData, (address));
        }
        require(reserveAToken == aToken_, "aToken does not match reserve");
        apyAdmin = msg.sender;
    }

    function deposit(uint256 amount) external onlyVault {
        asset.safeTransferFrom(msg.sender, address(this), amount);
        asset.forceApprove(address(AAVE_POOL), amount);
        AAVE_POOL.supply(address(asset), amount, address(this), 0);
    }

    function withdraw(uint256 amount) external onlyVault {
        AAVE_POOL.withdraw(address(asset), amount, msg.sender);
    }

    function totalDeposited() external view returns (uint256) {
        return aToken.balanceOf(address(this)); // aTokens are 1:1 with underlying + accrued interest
    }

    uint256 public mockAPY;
    bool public mockAPYEnabled;

    function setMockAPY(uint256 apy) external {
        require(msg.sender == apyAdmin, "not APY admin");
        mockAPY = apy;
    }

    function setMockAPYEnabled(bool enabled) external {
        require(msg.sender == apyAdmin, "not APY admin");
        mockAPYEnabled = enabled;
    }

    function currentAPY() external view returns (uint256) {
        if (mockAPYEnabled) return mockAPY;
        (,, uint128 liquidityRate) = AAVE_POOL.getReserveData(address(asset));
        return uint256(liquidityRate) / 1e23; // Aave liquidity rate is annualized in ray (1e27).
    }
}
