import { getAddress } from "viem";

function configuredAddress(value: string | undefined): `0x${string}` | undefined {
  if (!value) return undefined;
  return getAddress(value);
}

export const VAULT_ADDRESS = configuredAddress(process.env.NEXT_PUBLIC_VAULT_ADDRESS);
export const DAI_ADDRESS = configuredAddress(process.env.NEXT_PUBLIC_DAI_ADDRESS);
