import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { sepolia } from 'wagmi/chains';
import { fallback, http } from 'viem';

const configuredSepoliaRpc = process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL;
const sepoliaTransport = fallback([
  ...(configuredSepoliaRpc ? [http(configuredSepoliaRpc)] : []),
  http('https://ethereum-sepolia-rpc.publicnode.com'),
  http(),
]);

export const config = getDefaultConfig({
  appName: 'ETH Yield Vault',
  projectId: process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID as string,
  chains: [sepolia],
  transports: {
    [sepolia.id]: sepoliaTransport,
  },
  ssr: true,
});
