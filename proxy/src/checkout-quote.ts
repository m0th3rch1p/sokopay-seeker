import { isValidSolanaAddress } from "./safety-engine.ts";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BUILD_URL = "https://api.jup.ag/swap/v2/build";
const SLIPPAGE_BPS = 100;
const USDC_ACCOUNT_LIMIT = new Set(["64", "40", "28"]);

export class QuoteError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type JupiterBuild = Record<string, any>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function jupiterBuild(
  query: Record<string, string>,
  apiKey: string,
  fetchImpl: FetchLike,
  waitMs: number,
): Promise<JupiterBuild> {
  const url = `${BUILD_URL}?${new URLSearchParams(query).toString()}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 429) {
      // Without an API key Jupiter allows one request every 2 seconds.
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    const body = (await res.json().catch(() => null)) as JupiterBuild | null;
    if (!body?.outAmount || !body.swapInstruction) {
      throw new QuoteError(502, `No swap route for this token and amount (${body?.error ?? res.status})`);
    }
    return body;
  }
  throw new QuoteError(503, "Jupiter is rate limiting this service. Try again in a few seconds");
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * Finds how much of a token to sell so that the swap returns at least the bill, even after the full
 * slippage allowance. The app then pays the merchant the exact bill inside the same transaction.
 */
export async function quoteCheckout(params: {
  inputMint: string;
  billRaw: string;
  taker: string;
  maxAccounts?: string;
  apiKey?: string;
  fetchImpl?: FetchLike;
  waitMs?: number;
}): Promise<{
  inAmount: string;
  outAmount: string;
  minOutAmount: string;
  slippageBps: number;
  route: string[];
  build: JupiterBuild;
}> {
  const { inputMint, billRaw, taker } = params;
  const maxAccounts = params.maxAccounts ?? "64";
  if (!isValidSolanaAddress(inputMint) || !isValidSolanaAddress(taker)) {
    throw new QuoteError(400, "Valid inputMint and taker addresses are required");
  }
  if (inputMint === USDC_MINT) throw new QuoteError(400, "USDC needs no swap");
  if (!/^[1-9]\d{0,14}$/.test(billRaw))
    throw new QuoteError(400, "billRaw must be a positive integer of USDC base units");
  if (!USDC_ACCOUNT_LIMIT.has(maxAccounts)) throw new QuoteError(400, "maxAccounts must be 64, 40 or 28");

  const bill = BigInt(billRaw);
  const run = (query: Record<string, string>) =>
    jupiterBuild(
      { taker, slippageBps: String(SLIPPAGE_BPS), maxAccounts, ...query },
      params.apiKey ?? "",
      params.fetchImpl ?? fetch,
      params.waitMs ?? 2200,
    );

  // Ask the reverse question first: how much of the token does the bill buy?
  const probe = await run({
    inputMint: USDC_MINT,
    outputMint: inputMint,
    amount: billRaw,
  });
  let amount = ceilDiv(BigInt(probe.outAmount) * 10200n, 10000n);
  for (let attempt = 0; attempt < 2; attempt++) {
    const build = await run({
      inputMint,
      outputMint: USDC_MINT,
      amount: amount.toString(),
    });
    if (BigInt(build.otherAmountThreshold) >= bill) {
      return {
        inAmount: amount.toString(),
        outAmount: String(build.outAmount),
        minOutAmount: String(build.otherAmountThreshold),
        slippageBps: SLIPPAGE_BPS,
        route: (build.routePlan ?? []).map((r: any) => String(r?.swapInfo?.label ?? "unknown")),
        build: {
          setupInstructions: build.setupInstructions ?? [],
          swapInstruction: build.swapInstruction,
          cleanupInstruction: build.cleanupInstruction ?? null,
          otherInstructions: build.otherInstructions ?? [],
          addressesByLookupTableAddress: build.addressesByLookupTableAddress ?? {},
        },
      };
    }
    amount = ceilDiv(amount * bill * 10150n, BigInt(build.outAmount) * 10000n);
  }
  throw new QuoteError(
    502,
    "This token's price is moving too fast to guarantee the bill. Try again or pick another token",
  );
}
