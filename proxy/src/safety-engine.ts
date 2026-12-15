export type RiskLevel = "SAFE" | "CAUTION" | "DANGER";

export interface SafetyCheckItem {
  id: string;
  label: string;
  status: "PASS" | "WARN" | "FAIL" | "UNKNOWN";
  detail: string;
}

export interface TokenAuditInput {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  gtScore: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  authoritySource?: string;
  permanentDelegateActive?: boolean | null;
  transferFeeBps?: number | null;
  scaledUiAmountMultiplier?: number | null;
  isToken2022?: boolean;
  mintAuthority?: string | null;
  top10HolderPct: number | null;
  poolVaultsExcludedCount?: number;
  oldestPoolAgeHours: number | null;
  sellPressureRatio: number | null; // 0..1 (sells / total trades)
  ohlcvVolatility24hPct?: number | null;
  ohlcvMaxHourlyDropPct?: number | null;
  closes24h?: number[];
  topPoolDex: string | null;
  fiatCode: string;
  fiatPerUsd: number;
  paymentAmountFiat: number | null;
}

export interface TokenAuditVerdict {
  mint: string;
  symbol: string;
  name: string;
  verdict: RiskLevel;
  score: number; // 0..100
  summary: string;
  priceUsd: number | null;
  priceFiat: number | null;
  fiatCode: string;
  fiatPerUsd: number;
  priceChange24hPct: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  gtScore: number | null;
  top10HolderPct: number | null;
  poolVaultsExcludedCount: number;
  oldestPoolAgeHours: number | null;
  sellPressureRatio: number | null;
  ohlcvVolatility24hPct: number | null;
  ohlcvMaxHourlyDropPct: number | null;
  closes24h: number[];
  topPoolDex: string | null;
  isToken2022: boolean;
  isRwaXStock: boolean;
  scaledUiAmountMultiplier: number | null;
  transferFeeBps: number | null;
  paymentQuote: {
    amountFiat: number;
    amountUsd: number;
    tokenAmountRequired: number | null;
    estimatedSlippagePct: number | null;
  } | null;
  checks: SafetyCheckItem[];
}

export interface WalletHoldingInput {
  mint: string;
  symbol: string;
  name: string;
  balance: number;
  priceUsd: number | null;
  valueUsd: number | null;
  reserveUsd: number | null;
  decimals: number | null;
}

export interface PaymentRouteCandidate {
  mint: string;
  symbol: string;
  name: string;
  decimals: number | null;
  priceUsd: number | null;
  balance: number;
  valueUsd: number;
  valueFiat: number;
  requiredTokenAmount: number | null;
  canCoverBill: boolean;
  estimatedSlippagePct: number | null;
  settlementKind: "DIRECT_USDC" | "DIRECT_STABLE" | "INSTANT_SOL" | "SWAP_TO_USDC" | "BLOCKED_ILLIQUID";
  recommended: boolean;
  reason: string;
}

export const KNOWN_VERIFIED_STABLES_AND_MAJORS = new Set<string>([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // Mainnet USDC
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", // Devnet USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // Mainnet USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD (Token-2022 regulated)
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "So11111111111111111111111111111111111111112", // Wrapped SOL
  "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3", // Solana Mobile $SKR
]);

export const USDC_MINTS = new Set<string>([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
]);

export const STABLECOIN_MINTS = new Set<string>([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo",
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA",
]);

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const SKR_TOKEN_MINT = "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3";
export const SEEKER_GENESIS_GROUP = "GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te";

/** How CoinGecko's wallet API identifies native SOL */
const NATIVE_SOL_MINT = "11111111111111111111111111111111";
/** Mint authority shared by xStocks tokens. Names and symbols can be copied; this cannot. */
export const XSTOCKS_MINT_AUTHORITY = "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj";
const TRUSTED_SYMBOLS = new Set(["USDC", "USDT", "PYUSD", "USDS", "SOL", "WSOL", "SKR"]);

/** CoinGecko token info reports mint and freeze authority as "yes" or "no". Anything else is unknown. */
export function parseAuthorityFlag(value: unknown): boolean | null {
  return value === "yes" ? true : value === "no" ? false : null;
}

export function isValidSolanaAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

export function estimateSlippagePct(orderUsd: number, liquidityUsd: number | null): number | null {
  if (liquidityUsd === null || liquidityUsd <= 0 || orderUsd <= 0) return null;
  const raw = (orderUsd / (2 * liquidityUsd)) * 100;
  return Math.round(Math.min(raw, 99.9) * 100) / 100;
}

/**
 * CoinGecko Wallet-Driven Payment Router:
 * Given a payer's Solana holdings and a merchant's local fiat bill, scores every held asset
 * by liquidity depth and exit slippage to pick the cleanest token in the payer's pocket.
 */
export function evaluateWalletPaymentRoutes(params: {
  holdings: WalletHoldingInput[];
  amountFiat: number;
  fiatPerUsd: number;
}): {
  amountUsd: number;
  recommendedMint: string | null;
  routes: PaymentRouteCandidate[];
} {
  const amountUsd = params.fiatPerUsd > 0 ? Math.round((params.amountFiat / params.fiatPerUsd) * 10000) / 10000 : 0;

  const scored: (PaymentRouteCandidate & { rankScore: number })[] = [];

  const isNativeSol = (mint: string) => mint === "" || mint === NATIVE_SOL_MINT;
  const hasNativeSol = params.holdings.some((h) => isNativeSol(h.mint) && h.balance > 0);

  for (const h of params.holdings) {
    if (!h.balance || h.balance <= 0) continue;
    if (h.mint === WSOL_MINT && hasNativeSol) continue; // listed once, as SOL
    const valUsd = h.valueUsd ?? (h.priceUsd ? h.balance * h.priceUsd : 0);
    if (valUsd < 0.05) continue;

    const valFiat = Math.round(valUsd * params.fiatPerUsd * 100) / 100;
    const requiredTokenAmount =
      h.priceUsd && h.priceUsd > 0 && amountUsd > 0
        ? Math.round((amountUsd / h.priceUsd) * 1_000_000) / 1_000_000
        : null;
    const canCoverBill = amountUsd > 0 ? valUsd >= amountUsd * 0.995 : true;

    // Identify tokens by mint address only. Anyone can create a token called USDC.
    const isUsdc = USDC_MINTS.has(h.mint);
    const isStable = STABLECOIN_MINTS.has(h.mint);
    const isSol = h.mint === WSOL_MINT || isNativeSol(h.mint);
    const isLookalike =
      !isStable && !isSol && h.mint !== SKR_TOKEN_MINT && TRUSTED_SYMBOLS.has(h.symbol.trim().toUpperCase());

    let settlementKind: PaymentRouteCandidate["settlementKind"] = "SWAP_TO_USDC";
    let estSlip: number | null = isStable ? 0.0 : isSol ? 0.05 : estimateSlippagePct(amountUsd || 10, h.reserveUsd);
    let rankScore = 0;
    let reason = "";

    if (isLookalike) {
      settlementKind = "BLOCKED_ILLIQUID";
      rankScore = -200;
      reason = `Blocked: calls itself ${h.symbol} but is a different token`;
    } else if (isUsdc) {
      settlementKind = "DIRECT_USDC";
      estSlip = 0;
      rankScore = canCoverBill ? 1000 : 400;
      reason = canCoverBill
        ? "Direct 1:1 SPL USDC transfer — 0% swap slippage"
        : `Holds $${valUsd.toFixed(2)} USDC (below $${amountUsd.toFixed(2)} bill)`;
    } else if (isStable) {
      // The merchant is always paid in USDC, so other stablecoins are swapped too
      settlementKind = "SWAP_TO_USDC";
      estSlip = 0.02;
      rankScore = canCoverBill ? 920 : 350;
      reason = canCoverBill
        ? `${h.symbol} swapped to USDC (~0.02% spread)`
        : `Holds $${valUsd.toFixed(2)} ${h.symbol} (insufficient for bill)`;
    } else if (isSol) {
      settlementKind = "INSTANT_SOL";
      estSlip = 0.05;
      rankScore = canCoverBill ? 850 : 320;
      reason = canCoverBill
        ? "SOL swapped to USDC (~0.05% impact)"
        : `Holds ${h.balance.toFixed(4)} SOL (~$${valUsd.toFixed(2)})`;
    } else if ((h.reserveUsd !== null && h.reserveUsd < 25_000) || (estSlip !== null && estSlip > 4.0)) {
      settlementKind = "BLOCKED_ILLIQUID";
      rankScore = -100;
      reason =
        h.reserveUsd !== null && h.reserveUsd < 25_000
          ? `Blocked: thin DEX liquidity ($${Math.round(h.reserveUsd).toLocaleString()})`
          : `Blocked: high exit slippage (${estSlip?.toFixed(2)}%)`;
    } else {
      settlementKind = "SWAP_TO_USDC";
      rankScore = canCoverBill ? Math.max(100, 700 - (estSlip ?? 2) * 50) : 120;
      reason = canCoverBill
        ? `Liquid SPL swap to USDC (~${estSlip !== null ? estSlip.toFixed(2) : "<1.0"}% est. impact)`
        : `Liquid SPL ($${valUsd.toFixed(2)} held — partial balance)`;
    }

    scored.push({
      mint: isSol ? WSOL_MINT : h.mint,
      symbol: h.symbol,
      name: h.name,
      decimals: isSol ? 9 : h.decimals,
      priceUsd: h.priceUsd,
      balance: Math.round(h.balance * 1_000_000) / 1_000_000,
      valueUsd: Math.round(valUsd * 100) / 100,
      valueFiat: valFiat,
      requiredTokenAmount,
      canCoverBill,
      estimatedSlippagePct: estSlip,
      settlementKind,
      recommended: false,
      reason,
      rankScore,
    });
  }

  scored.sort((a, b) => b.rankScore - a.rankScore || b.valueUsd - a.valueUsd);
  const top = scored.find((r) => r.canCoverBill && r.settlementKind !== "BLOCKED_ILLIQUID") || null;
  if (top) top.recommended = true;

  return {
    amountUsd,
    recommendedMint: top?.mint ?? null,
    routes: scored.slice(0, 8).map(({ rankScore: _ignore, ...rest }) => rest),
  };
}

export function evaluateTokenSafety(input: TokenAuditInput): TokenAuditVerdict {
  const isVerifiedMajor = KNOWN_VERIFIED_STABLES_AND_MAJORS.has(input.mint);
  const isRwaXStock = input.mintAuthority === XSTOCKS_MINT_AUTHORITY;
  const checks: SafetyCheckItem[] = [];
  let penalty = 0;
  let hardFail = false;

  const priceFiat =
    input.priceUsd !== null && Number.isFinite(input.priceUsd)
      ? Math.round(input.priceUsd * input.fiatPerUsd * 10000) / 10000
      : null;

  let paymentQuote: TokenAuditVerdict["paymentQuote"] = null;
  if (input.paymentAmountFiat !== null && input.paymentAmountFiat > 0 && input.fiatPerUsd > 0) {
    const amountUsd = Math.round((input.paymentAmountFiat / input.fiatPerUsd) * 10000) / 10000;
    const tokenAmountRequired =
      input.priceUsd !== null && input.priceUsd > 0
        ? Math.round((amountUsd / input.priceUsd) * 1_000_000) / 1_000_000
        : null;
    const estSlippage = STABLECOIN_MINTS.has(input.mint) ? 0.01 : estimateSlippagePct(amountUsd, input.liquidityUsd);
    paymentQuote = {
      amountFiat: input.paymentAmountFiat,
      amountUsd,
      tokenAmountRequired,
      estimatedSlippagePct: estSlippage,
    };
  }

  // Check A: Liquidity depth
  if (input.liquidityUsd === null) {
    checks.push({
      id: "liquidity",
      label: "DEX Pool Liquidity",
      status: isVerifiedMajor ? "PASS" : "UNKNOWN",
      detail: isVerifiedMajor ? "Core Solana asset" : "n/a (no active DEX pool returned)",
    });
    if (!isVerifiedMajor) penalty += 20;
  } else if (input.liquidityUsd < 10_000 && !isVerifiedMajor) {
    checks.push({
      id: "liquidity",
      label: "DEX Pool Liquidity",
      status: "FAIL",
      detail: `Critically thin liquidity ($${Math.round(input.liquidityUsd).toLocaleString()})`,
    });
    penalty += 45;
    hardFail = true;
  } else if (input.liquidityUsd < 75_000 && !isVerifiedMajor) {
    checks.push({
      id: "liquidity",
      label: "DEX Pool Liquidity",
      status: "WARN",
      detail: `Moderate liquidity ($${Math.round(input.liquidityUsd).toLocaleString()})`,
    });
    penalty += 18;
  } else {
    checks.push({
      id: "liquidity",
      label: "DEX Pool Liquidity",
      status: "PASS",
      detail: `Deep liquidity ($${Math.round(input.liquidityUsd).toLocaleString()})`,
    });
  }

  // Check B: Order slippage impact
  if (paymentQuote?.estimatedSlippagePct !== null && paymentQuote?.estimatedSlippagePct !== undefined) {
    const slip = paymentQuote.estimatedSlippagePct;
    if (slip > 5.0) {
      checks.push({
        id: "slippage",
        label: "Exit Price Impact",
        status: "FAIL",
        detail: `High slippage (~${slip.toFixed(2)}%) for ${input.fiatCode.toUpperCase()} ${paymentQuote.amountFiat.toLocaleString()}`,
      });
      penalty += 35;
      hardFail = true;
    } else if (slip > 1.5) {
      checks.push({
        id: "slippage",
        label: "Exit Price Impact",
        status: "WARN",
        detail: `Noticeable slippage (~${slip.toFixed(2)}%) on this payment size`,
      });
      penalty += 15;
    } else {
      checks.push({
        id: "slippage",
        label: "Exit Price Impact",
        status: "PASS",
        detail: `Low swap impact (~${slip.toFixed(2)}%)`,
      });
    }
  }

  // Check C: Mint & Freeze authority (ground-truth Solana RPC + CoinGecko)
  const authSuffix = input.authoritySource ? ` (${input.authoritySource})` : "";
  if (input.mintAuthorityActive === null && input.freezeAuthorityActive === null) {
    checks.push({
      id: "authorities",
      label: "Mint & Freeze Authority",
      status: isVerifiedMajor ? "PASS" : "UNKNOWN",
      detail: isVerifiedMajor ? "Verified institutional/core Solana mint" : "Could not read mint and freeze authority",
    });
  } else if (isVerifiedMajor) {
    checks.push({
      id: "authorities",
      label: "Mint & Freeze Authority",
      status: "PASS",
      detail: `Regulated issuer / core Solana asset${authSuffix}`,
    });
  } else if (isRwaXStock) {
    checks.push({
      id: "authorities",
      label: "Mint & Freeze Authority",
      status: "WARN",
      detail: "Issuer-controlled: the xStocks issuer can mint, freeze or move these tokens",
    });
    penalty += 15;
  } else if (input.mintAuthorityActive || input.freezeAuthorityActive) {
    const flags = [
      input.mintAuthorityActive ? "Mint active" : null,
      input.freezeAuthorityActive ? "Freeze active" : null,
    ].filter(Boolean);
    checks.push({
      id: "authorities",
      label: "Mint & Freeze Authority",
      status: "FAIL",
      detail: `Issuer controls enabled: ${flags.join(", ")}${authSuffix}`,
    });
    penalty += 35;
    hardFail = true;
  } else {
    checks.push({
      id: "authorities",
      label: "Mint & Freeze Authority",
      status: "PASS",
      detail: `Mint & freeze authorities revoked${authSuffix}`,
    });
  }

  // Check C2: Token-2022 Extensions (Permanent Delegate / Transfer Tax Rug / xStocks RWA)
  if (input.isToken2022) {
    if (
      input.transferFeeBps !== null &&
      input.transferFeeBps !== undefined &&
      input.transferFeeBps > 500 &&
      !isVerifiedMajor
    ) {
      checks.push({
        id: "t22_tax",
        label: "Token-2022 Transfer Tax",
        status: "FAIL",
        detail: `Predatory transfer tax: ${(input.transferFeeBps / 100).toFixed(2)}% per transfer`,
      });
      penalty += 40;
      hardFail = true;
    } else if (
      input.transferFeeBps !== null &&
      input.transferFeeBps !== undefined &&
      input.transferFeeBps > 0 &&
      !isVerifiedMajor
    ) {
      checks.push({
        id: "t22_tax",
        label: "Token-2022 Transfer Tax",
        status: "WARN",
        detail: `Transfer fee enabled: ${(input.transferFeeBps / 100).toFixed(2)}%`,
      });
      penalty += 12;
    }

    if (input.permanentDelegateActive && !isVerifiedMajor && !isRwaXStock) {
      checks.push({
        id: "t22_delegate",
        label: "Token-2022 Permanent Delegate",
        status: "FAIL",
        detail: "Permanent delegate can seize/burn holder balances at will",
      });
      penalty += 40;
      hardFail = true;
    } else if (isRwaXStock) {
      checks.push({
        id: "t22_rwa",
        label: "RWA / xStocks Token-2022",
        status: "PASS",
        detail: `ScaledUiAmountConfig active (multiplier: ${input.scaledUiAmountMultiplier ?? 1}x corporate actions)`,
      });
    }
  }

  // Check D: Top-10 Holder Concentration (DEX Pool Vaults Excluded!)
  const exclNote =
    input.poolVaultsExcludedCount && input.poolVaultsExcludedCount > 0
      ? ` (${input.poolVaultsExcludedCount} DEX pool vault${input.poolVaultsExcludedCount > 1 ? "s" : ""} excluded)`
      : "";
  if (input.top10HolderPct === null) {
    checks.push({
      id: "holders",
      label: "Top-10 Whale Concentration",
      status: "UNKNOWN",
      detail: "Holder distribution n/a",
    });
  } else if (input.top10HolderPct > 65 && !isVerifiedMajor && !isRwaXStock) {
    checks.push({
      id: "holders",
      label: "Top-10 Whale Concentration",
      status: "FAIL",
      detail: `Extreme concentration: top 10 non-LP wallets hold ${input.top10HolderPct.toFixed(1)}%${exclNote}`,
    });
    penalty += 30;
    hardFail = true;
  } else if (input.top10HolderPct > 35 && !isVerifiedMajor) {
    checks.push({
      id: "holders",
      label: "Top-10 Whale Concentration",
      status: "WARN",
      detail: `Elevated concentration: top 10 non-LP wallets hold ${input.top10HolderPct.toFixed(1)}%${exclNote}`,
    });
    penalty += 14;
  } else {
    checks.push({
      id: "holders",
      label: "Top-10 Whale Concentration",
      status: "PASS",
      detail: `Distributed supply: top 10 hold ${input.top10HolderPct.toFixed(1)}%${exclNote}`,
    });
  }

  // Check E: Pool age
  if (input.oldestPoolAgeHours === null) {
    checks.push({
      id: "pool_age",
      label: "Pool Age",
      status: "UNKNOWN",
      detail: "Pool creation timestamp n/a",
    });
  } else if (input.oldestPoolAgeHours < 24 && !isVerifiedMajor) {
    checks.push({
      id: "pool_age",
      label: "Pool Age",
      status: "FAIL",
      detail: `Brand-new pool (${input.oldestPoolAgeHours.toFixed(1)}h old — high rug risk)`,
    });
    penalty += 30;
    hardFail = true;
  } else if (input.oldestPoolAgeHours < 168 && !isVerifiedMajor) {
    checks.push({
      id: "pool_age",
      label: "Pool Age",
      status: "WARN",
      detail: `Young pool (${Math.round(input.oldestPoolAgeHours / 24)} days old)`,
    });
    penalty += 12;
  } else {
    const days = Math.round(input.oldestPoolAgeHours / 24);
    checks.push({
      id: "pool_age",
      label: "Pool Age",
      status: "PASS",
      detail: `Established pool (${days} days live)`,
    });
  }

  // Check F: 24h Hourly OHLCV Volatility & Dump Candle
  if (input.ohlcvMaxHourlyDropPct !== null && input.ohlcvMaxHourlyDropPct !== undefined) {
    const vol = input.ohlcvVolatility24hPct ?? 0;
    if (input.ohlcvMaxHourlyDropPct <= -20 && !isVerifiedMajor) {
      checks.push({
        id: "ohlcv_vol",
        label: "24h OHLCV Volatility",
        status: "FAIL",
        detail: `Flash-dump candle detected (${input.ohlcvMaxHourlyDropPct.toFixed(1)}% in 1h; 24h range ${vol.toFixed(1)}%)`,
      });
      penalty += 25;
      hardFail = true;
    } else if (vol > 25 && !isVerifiedMajor) {
      checks.push({
        id: "ohlcv_vol",
        label: "24h OHLCV Volatility",
        status: "WARN",
        detail: `Elevated 24h swing (${vol.toFixed(1)}% high/low range; worst 1h ${input.ohlcvMaxHourlyDropPct.toFixed(1)}%)`,
      });
      penalty += 10;
    } else {
      checks.push({
        id: "ohlcv_vol",
        label: "24h OHLCV Volatility",
        status: "PASS",
        detail: `Stable 24h candles (${vol.toFixed(1)}% range; worst 1h ${input.ohlcvMaxHourlyDropPct.toFixed(1)}%)`,
      });
    }
  }

  // Check G: Recent sell pressure
  if (input.sellPressureRatio === null) {
    checks.push({
      id: "sell_pressure",
      label: "24h Sell Pressure",
      status: "UNKNOWN",
      detail: "Recent trade direction n/a",
    });
  } else if (input.sellPressureRatio > 0.82 && !isVerifiedMajor) {
    checks.push({
      id: "sell_pressure",
      label: "24h Sell Pressure",
      status: "FAIL",
      detail: `Heavy dumping: ${(input.sellPressureRatio * 100).toFixed(0)}% of recent trades are sells`,
    });
    penalty += 25;
  } else if (input.sellPressureRatio > 0.68 && !isVerifiedMajor) {
    checks.push({
      id: "sell_pressure",
      label: "24h Sell Pressure",
      status: "WARN",
      detail: `Elevated sell flow (${(input.sellPressureRatio * 100).toFixed(0)}% sells)`,
    });
    penalty += 10;
  } else {
    checks.push({
      id: "sell_pressure",
      label: "24h Sell Pressure",
      status: "PASS",
      detail: `Balanced flow (${(input.sellPressureRatio * 100).toFixed(0)}% sells)`,
    });
  }

  // Check H: CoinGecko GT Score
  if (input.gtScore !== null) {
    if (input.gtScore < 45 && !isVerifiedMajor) {
      checks.push({
        id: "gt_score",
        label: "CoinGecko GT Score",
        status: "FAIL",
        detail: `Low security/market score (${input.gtScore.toFixed(0)}/100)`,
      });
      penalty += 25;
    } else if (input.gtScore < 65 && !isVerifiedMajor) {
      checks.push({
        id: "gt_score",
        label: "CoinGecko GT Score",
        status: "WARN",
        detail: `Mid GT score (${input.gtScore.toFixed(0)}/100)`,
      });
      penalty += 10;
    } else {
      checks.push({
        id: "gt_score",
        label: "CoinGecko GT Score",
        status: "PASS",
        detail: `Strong GT score (${input.gtScore.toFixed(0)}/100)`,
      });
    }
  }

  const labels = (status: SafetyCheckItem["status"]) => checks.filter((c) => c.status === status).map((c) => c.label);
  // A check that could not run is not a check that passed
  const unverified = checks
    .filter((c) => c.status === "UNKNOWN" && ["liquidity", "authorities", "holders"].includes(c.id))
    .map((c) => c.label);

  // 77 is the top of the CAUTION range
  const score = Math.max(0, Math.min(unverified.length > 0 ? 77 : 100, 100 - penalty));

  let verdict: RiskLevel = "SAFE";
  if (hardFail || score < 50) {
    verdict = "DANGER";
  } else if (score < 78 || unverified.length > 0 || isRwaXStock) {
    verdict = "CAUTION";
  }

  const watch = labels("WARN");
  let summary: string;
  if (verdict === "DANGER") {
    const failed = labels("FAIL");
    summary = `High risk: do not buy or accept ${input.symbol} blindly. Problems: ${(failed.length ? failed : watch).join(", ")}.`;
  } else if (unverified.length > 0) {
    summary = `Could not verify ${unverified.join(", ")} for ${input.symbol}. Treat it as unproven.`;
  } else if (isRwaXStock) {
    summary = `${input.symbol} is an issuer-controlled stock token. The issuer can mint, freeze or move it.`;
  } else {
    summary =
      `${input.symbol} passed ${labels("PASS").length} of ${checks.length} checks.` +
      (watch.length > 0 ? ` Watch: ${watch.join(", ")}.` : "");
  }

  return {
    mint: input.mint,
    symbol: input.symbol,
    name: input.name,
    verdict,
    score,
    summary,
    priceUsd: input.priceUsd,
    priceFiat,
    fiatCode: input.fiatCode.toUpperCase(),
    fiatPerUsd: input.fiatPerUsd,
    priceChange24hPct: input.priceChange24hPct,
    liquidityUsd: input.liquidityUsd,
    fdvUsd: input.fdvUsd,
    volume24hUsd: input.volume24hUsd,
    gtScore: input.gtScore,
    top10HolderPct: input.top10HolderPct,
    poolVaultsExcludedCount: input.poolVaultsExcludedCount ?? 0,
    oldestPoolAgeHours: input.oldestPoolAgeHours,
    sellPressureRatio: input.sellPressureRatio,
    ohlcvVolatility24hPct: input.ohlcvVolatility24hPct ?? null,
    ohlcvMaxHourlyDropPct: input.ohlcvMaxHourlyDropPct ?? null,
    closes24h: Array.isArray(input.closes24h) ? input.closes24h : [],
    topPoolDex: input.topPoolDex,
    isToken2022: Boolean(input.isToken2022),
    isRwaXStock,
    scaledUiAmountMultiplier: input.scaledUiAmountMultiplier ?? null,
    transferFeeBps: input.transferFeeBps ?? null,
    paymentQuote,
    checks,
  };
}
