/** Currencies CoinGecko quotes for USDC. TZS is not one of them, so it is not offered. */
export const SUPPORTED_FIATS = ["kes", "usd", "ngn", "ugx", "eur", "gbp"] as const;

export function isSupportedFiat(code: string): boolean {
  return (SUPPORTED_FIATS as readonly string[]).includes(code);
}

/**
 * Local-currency units per US dollar, from CoinGecko's USDC quote.
 * A currency CoinGecko did not return is left out. It is never filled in with a guess,
 * because a merchant would be charging real customers at that rate.
 */
export function parseRatesPerUsd(usdcQuote: Record<string, unknown> | null | undefined): Record<string, number> {
  const rates: Record<string, number> = { usd: 1 };
  for (const code of SUPPORTED_FIATS) {
    if (code === "usd") continue;
    const rate = Number(usdcQuote?.[code]);
    if (Number.isFinite(rate) && rate > 0) rates[code] = rate;
  }
  return rates;
}
