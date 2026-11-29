import Head from "next/head";
import { VaultDashboard } from "../../components/VaultDashboard";

export default function Home() {
  return (
    <>
      <Head>
        <title>Yield Vault | Sepolia</title>
        <meta name="description" content="Manage your DAI testnet vault position." />
      </Head>
      <VaultDashboard />
    </>
  );
}
