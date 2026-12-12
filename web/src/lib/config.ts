/** Everything the site knows about the deployment. All of it is public. */
export const config = {
  chainId: 11155111,
  chainName: "Sepolia",
  rpcUrl: process.env.NEXT_PUBLIC_SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com",
  /** Tried when the first RPC does not answer (some phone browsers and networks block it). Both allow browser requests and full log ranges. */
  rpcBackupUrl: "https://sepolia.gateway.tenderly.co",
  contract: "0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb" as const,
  /** The contract's operator: the auctioneer's laptop. It also signs in to the tap-to-claim relay. */
  operator: "0x157d42B2F09E65b096E013A20dC199CD326d19da" as const,
  deployBlock: 12317459n,
  deployTx: "0x2a63a7900699423d334c7b2ed8353c5614872410ab5e29185ac5837c3f5bd38c",
  explorer: "https://sepolia.etherscan.io",
  sourcify: "https://repo.sourcify.dev/11155111/0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb",
  repo: "https://github.com/Madxfury/BaoBid",
  /** 1 auction price unit = 0.000001 ETH = 10^12 wei. */
  unitWei: 1_000_000_000_000n,
} as const;

export const txUrl = (hash: string) => `${config.explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${config.explorer}/address/${address}`;
