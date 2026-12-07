/**
 * The chains in the index, with public keyless read endpoints (checked live before the first snapshot) and the size
 * of each window and sample. Changing any of these numbers changes the method: bump METHOD_VERSION in snapshot.ts.
 */

export type Family = "evm" | "bitcoin" | "solana" | "starknet";

interface Base {
  id: string;
  name: string;
  family: Family;
  symbol: string;
  decimals: number;
  /** Addresses to draw. */
  sampleSize: number;
  /** Consecutive blocks (Solana: produced slots) in the window; on EVM chains the minimum. */
  windowBlocks: number;
  /** How far behind the tip the window ends, so it sits on settled blocks. */
  confirmations: number;
  endpoints: string[];
  /** Minimum gap between requests to one host. */
  minIntervalMs: number;
}

export interface EvmChainConfig extends Base {
  family: "evm";
  chainId: number;
  /**
   * The window grows backwards from its newest block, one block at a time past `windowBlocks`, until the transactions
   * in it name CANDIDATE_FACTOR x sampleSize distinct addresses or it reaches this many blocks.
   */
  maxWindowBlocks: number;
}

/** EVM windows grow until they hold this many candidates per address to draw. */
export const CANDIDATE_FACTOR = 4;
export interface BitcoinConfig extends Base {
  family: "bitcoin";
  /** Pages of 25 transactions drawn per block. */
  pagesPerBlock: number;
}
export interface SolanaConfig extends Base {
  family: "solana";
}
export interface StarknetConfig extends Base {
  family: "starknet";
  /** The chain id felt ("SN_MAIN" as a short string). */
  chainId: string;
  /** The window grows backwards until its senders name CANDIDATE_FACTOR / 2 x sampleSize addresses or it reaches this. */
  maxWindowBlocks: number;
}
export type ChainConfig = EvmChainConfig | BitcoinConfig | SolanaConfig | StarknetConfig;

export const CHAINS: readonly ChainConfig[] = [
  {
    id: "bitcoin", name: "Bitcoin", family: "bitcoin", symbol: "BTC", decimals: 8,
    sampleSize: 300, windowBlocks: 3, confirmations: 2, pagesPerBlock: 8, minIntervalMs: 400,
    endpoints: ["https://mempool.space/api", "https://blockstream.info/api"],
  },
  {
    id: "ethereum", name: "Ethereum", family: "evm", chainId: 1, symbol: "ETH", decimals: 18,
    sampleSize: 300, windowBlocks: 5, confirmations: 12, minIntervalMs: 120, maxWindowBlocks: 60,
    endpoints: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://mainnet.rpc.sentio.xyz"],
  },
  {
    id: "base", name: "Base", family: "evm", chainId: 8453, symbol: "ETH", decimals: 18,
    sampleSize: 300, windowBlocks: 3, confirmations: 30, minIntervalMs: 120, maxWindowBlocks: 150,
    endpoints: ["https://base.drpc.org", "https://base-rpc.publicnode.com", "https://base.rpc.sentio.xyz"],
  },
  {
    id: "arbitrum", name: "Arbitrum One", family: "evm", chainId: 42161, symbol: "ETH", decimals: 18,
    sampleSize: 300, windowBlocks: 40, confirmations: 120, minIntervalMs: 120, maxWindowBlocks: 400,
    endpoints: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one.rpc.sentio.xyz"],
  },
  {
    id: "bsc", name: "BNB Chain", family: "evm", chainId: 56, symbol: "BNB", decimals: 18,
    sampleSize: 300, windowBlocks: 5, confirmations: 30, minIntervalMs: 120, maxWindowBlocks: 80,
    endpoints: ["https://bsc-rpc.publicnode.com", "https://rpc-bsc.48.club", "https://bsc.rpc.sentio.xyz"],
  },
  {
    id: "avalanche", name: "Avalanche C-Chain", family: "evm", chainId: 43114, symbol: "AVAX", decimals: 18,
    sampleSize: 300, windowBlocks: 20, confirmations: 30, minIntervalMs: 120, maxWindowBlocks: 600,
    endpoints: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org"],
  },
  {
    id: "solana", name: "Solana", family: "solana", symbol: "SOL", decimals: 9,
    sampleSize: 400, windowBlocks: 10, confirmations: 0, minIntervalMs: 400,
    endpoints: ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"],
  },
  {
    id: "starknet", name: "Starknet", family: "starknet", chainId: "0x534e5f4d41494e", symbol: "STRK", decimals: 18,
    sampleSize: 300, windowBlocks: 10, confirmations: 10, minIntervalMs: 150, maxWindowBlocks: 300,
    endpoints: ["https://starknet-rpc.publicnode.com", "https://api.zan.top/public/starknet-mainnet/rpc/v0_10"],
  },
];

export function chainConfig(id: string): ChainConfig {
  const c = CHAINS.find((x) => x.id === id);
  if (!c) throw new Error(`unknown chain "${id}" (known: ${CHAINS.map((x) => x.id).join(", ")})`);
  return c;
}
