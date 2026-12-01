This is a [RainbowKit](https://rainbowkit.com) + [wagmi](https://wagmi.sh) + [Next.js](https://nextjs.org/) project bootstrapped with [`create-rainbowkit`](/packages/create-rainbowkit).

## Getting Started

First, run the development server:

```bash
cd frontend
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

For the vault page, configure `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID`,
`NEXT_PUBLIC_VAULT_ADDRESS`, and `NEXT_PUBLIC_DAI_ADDRESS` in `.env.local` with
the addresses from the Phase 3 Sepolia deployment. The dashboard uses the DAI
ERC-4626 vault, Aave and Compound adapters, and a strategy agent.

The dashboard supports DAI approval and deposits, withdrawals, redeem-all,
strategy status, and recent vault and agent activity. Keep Sepolia ETH in the
wallet for transaction gas. The mock deployment simulates APY signals; it does
not model real yield accrual.

You can start editing the page by modifying `pages/index.tsx`. The page auto-updates as you edit the file.

## Learn More

To learn more about this stack, take a look at the following resources:

- [RainbowKit Documentation](https://rainbowkit.com) - Learn how to customize your wallet connection flow.
- [wagmi Documentation](https://wagmi.sh) - Learn how to interact with Ethereum.
- [Next.js Documentation](https://nextjs.org/docs) - Learn how to build a Next.js application.

You can check out [the RainbowKit GitHub repository](https://github.com/rainbow-me/rainbowkit) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out the [Next.js deployment documentation](https://nextjs.org/docs/deployment) for more details.
