import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateTokenSafety,
  evaluateWalletPaymentRoutes,
  isValidSolanaAddress,
} from "../src/safety-engine.ts";

describe("SokoPay safety engine & wallet payment router", () => {
  it("flags Token-2022 predatory transfer tax + permanent delegate as DANGER", () => {
    const res = evaluateTokenSafety({
      mint: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
      symbol: "SCAM",
      name: "Rug Tax Token",
      priceUsd: 0.01,
      priceChange24hPct: -40,
      liquidityUsd: 55_000,
      fdvUsd: 1_000_000,
      volume24hUsd: 20_000,
      gtScore: 30,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      isToken2022: true,
      transferFeeBps: 1500, // 15% transfer tax
      permanentDelegateActive: true,
      top10HolderPct: 22,
      oldestPoolAgeHours: 120,
      sellPressureRatio: 0.55,
      ohlcvVolatility24hPct: 45,
      ohlcvMaxHourlyDropPct: -24.5,
      topPoolDex: "raydium",
      fiatCode: "kes",
      fiatPerUsd: 130.16,
      paymentAmountFiat: 2500,
    });
    assert.equal(res.verdict, "DANGER");
    assert.ok(res.checks.some((c) => c.id === "t22_tax" && c.status === "FAIL"));
    assert.ok(res.checks.some((c) => c.id === "t22_delegate" && c.status === "FAIL"));
    assert.ok(res.checks.some((c) => c.id === "ohlcv_vol" && c.status === "FAIL"));
  });

  it("recognizes Token-2022 xStocks RWA ScaledUiAmountConfig cleanly", () => {
    const res = evaluateTokenSafety({
      mint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB",
      symbol: "NVDAx",
      name: "NVIDIA xStock",
      priceUsd: 140.5,
      priceChange24hPct: 1.2,
      liquidityUsd: 4_500_000,
      fdvUsd: 25_000_000,
      volume24hUsd: 900_000,
      gtScore: 86,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      isToken2022: true,
      scaledUiAmountMultiplier: 1.0,
      permanentDelegateActive: false,
      top10HolderPct: 24,
      poolVaultsExcludedCount: 2,
      oldestPoolAgeHours: 800,
      sellPressureRatio: 0.48,
      ohlcvVolatility24hPct: 3.1,
      ohlcvMaxHourlyDropPct: -0.9,
      topPoolDex: "orca",
      fiatCode: "kes",
      fiatPerUsd: 130.16,
      paymentAmountFiat: 2500,
    });
    assert.equal(res.verdict, "SAFE");
    assert.equal(res.isRwaXStock, true);
    assert.equal(res.poolVaultsExcludedCount, 2);
  });

  it("ranks wallet holdings to pick 0%-slippage USDC over volatile SPL & blocks illiquid dust", () => {
    const routed = evaluateWalletPaymentRoutes({
      amountFiat: 2500,
      fiatPerUsd: 130.16,
      holdings: [
        {
          mint: "RugMint111111111111111111111111111111111111",
          symbol: "DUST",
          name: "Thin Meme",
          balance: 10000,
          priceUsd: 0.01,
          valueUsd: 100,
          reserveUsd: 1200,
          decimals: 6,
        },
        {
          mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
          symbol: "JUP",
          name: "Jupiter",
          balance: 100,
          priceUsd: 0.9,
          valueUsd: 90,
          reserveUsd: 2_800_000,
          decimals: 6,
        },
        {
          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          symbol: "USDC",
          name: "USD Coin",
          balance: 50,
          priceUsd: 1.0,
          valueUsd: 50,
          reserveUsd: 100_000_000,
          decimals: 6,
        },
      ],
    });
    assert.equal(routed.recommendedMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const dustRoute = routed.routes.find((r) => r.symbol === "DUST");
    assert.equal(dustRoute?.settlementKind, "BLOCKED_ILLIQUID");
  });

  it("validates Solana addresses accurately", () => {
    assert.equal(isValidSolanaAddress("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), true);
    assert.equal(isValidSolanaAddress("0x1234567890"), false);
  });
});
