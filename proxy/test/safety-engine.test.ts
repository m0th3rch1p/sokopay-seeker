import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateTokenSafety,
  evaluateWalletPaymentRoutes,
  isValidSolanaAddress,
  parseAuthorityFlag,
  XSTOCKS_MINT_AUTHORITY,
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

  it("rates an xStock CAUTION as issuer-controlled, and never trusts the name alone", () => {
    const xStock = {
      mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
      symbol: "NVDAx",
      name: "NVIDIA xStock",
      priceUsd: 140.5,
      priceChange24hPct: 1.2,
      liquidityUsd: 4_500_000,
      fdvUsd: 25_000_000,
      volume24hUsd: 900_000,
      gtScore: 86,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      mintAuthority: XSTOCKS_MINT_AUTHORITY,
      isToken2022: true,
      scaledUiAmountMultiplier: 1.0,
      permanentDelegateActive: true,
      top10HolderPct: 68.5,
      oldestPoolAgeHours: 800,
      sellPressureRatio: 0.48,
      topPoolDex: "orca",
      fiatCode: "kes",
      fiatPerUsd: 130.16,
      paymentAmountFiat: 2500,
    };
    const real = evaluateTokenSafety(xStock);
    assert.equal(real.verdict, "CAUTION");
    assert.equal(real.isRwaXStock, true);
    assert.match(real.summary, /issuer-controlled/);

    const fake = evaluateTokenSafety({
      ...xStock,
      mintAuthority: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
    });
    assert.equal(fake.verdict, "DANGER");
    assert.equal(fake.isRwaXStock, false);
  });

  it("never says SAFE when the authority check could not run", () => {
    const token = {
      mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      symbol: "JUP",
      name: "Jupiter",
      priceUsd: 0.9,
      priceChange24hPct: 1,
      liquidityUsd: 3_000_000,
      fdvUsd: 1_000_000_000,
      volume24hUsd: 900_000,
      gtScore: 90,
      mintAuthorityActive: null,
      freezeAuthorityActive: null,
      top10HolderPct: 30,
      oldestPoolAgeHours: 20_000,
      sellPressureRatio: 0.5,
      topPoolDex: "meteora",
      fiatCode: "kes",
      fiatPerUsd: 130.16,
      paymentAmountFiat: 250,
    };
    const unknown = evaluateTokenSafety(token);
    assert.equal(unknown.verdict, "CAUTION");
    assert.ok(unknown.score < 78);
    assert.match(unknown.summary, /Could not verify Mint & Freeze Authority/);

    const verified = evaluateTokenSafety({
      ...token,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
    });
    assert.equal(verified.verdict, "SAFE");
    assert.match(verified.summary, /passed 7 of 7 checks/);
  });

  it("reads CoinGecko authority flags and treats anything else as unknown", () => {
    assert.equal(parseAuthorityFlag("yes"), true);
    assert.equal(parseAuthorityFlag("no"), false);
    assert.equal(parseAuthorityFlag(undefined), null);
  });

  it("blocks a token that only calls itself USDC, and pays native SOL through its real mint", () => {
    const holding = { name: "", balance: 100, reserveUsd: 5_000_000 };
    const routed = evaluateWalletPaymentRoutes({
      amountFiat: 250,
      fiatPerUsd: 130,
      holdings: [
        // Seen live: this token was recommended as USDC
        {
          ...holding,
          mint: "Au6WKWkLR8t8HebQBCZBEauqNLi4uhTxcRQQqtpQFnaS",
          symbol: "USDC",
          priceUsd: 0.64,
          valueUsd: 64,
          decimals: 6,
        },
        {
          ...holding,
          mint: "11111111111111111111111111111111",
          symbol: "SOL",
          priceUsd: 55,
          valueUsd: 5500,
          decimals: 9,
        },
      ],
    });
    assert.equal(routed.recommendedMint, "So11111111111111111111111111111111111111112");
    const fake = routed.routes.find((r) => r.symbol === "USDC");
    assert.equal(fake?.settlementKind, "BLOCKED_ILLIQUID");
    assert.match(fake?.reason ?? "", /calls itself USDC but is a different token/);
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
