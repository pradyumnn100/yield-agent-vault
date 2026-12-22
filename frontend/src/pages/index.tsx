import Head from "next/head";
import { VaultDashboard } from "../../components/VaultDashboard";

export default function Home() {
  return (
    <>
      <Head>
        <title>ETH Yield Vault | Sepolia</title>
        <meta name="description" content="Deposit native ETH into a WETH-backed strategy vault." />
      </Head>
      <VaultDashboard />
    </>
  );
}
