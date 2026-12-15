import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { quoteCheckout, QuoteError, USDC_MINT } from "../src/checkout-quote.ts";
import { isSupportedFiat, parseRatesPerUsd } from "../src/rates.ts";

const SKR = "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3";
const TAKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

/** A market where one token unit is worth usdcPerToken, minus a fee on each trade */
function market(usdcPerToken: number, fee: number, opts: { limitFirst?: boolean } = {}) {
  const calls: URL[] = [];
  const fetchImpl = async (url: string) => {
    const u = new URL(url);
    calls.push(u);
    if (opts.limitFirst && calls.length === 1) return new Response("{}", { status: 429 });
    const amount = Number(u.searchParams.get("amount"));
    const selling = u.searchParams.get("outputMint") === USDC_MINT;
    const out = Math.floor(amount * (selling ? usdcPerToken : 1 / usdcPerToken) * (1 - fee));
    return new Response(
      JSON.stringify({
        outAmount: String(out),
        otherAmountThreshold: String(Math.floor(out * 0.99)),
        swapInstruction: { programId: "x" },
      }),
    );
  };
  return { calls, fetchImpl };
}

describe("checkout quote", () => {
  it("always guarantees at least the bill, without overselling", async () => {
    for (const fee of [0, 0.0025, 0.01, 0.03]) {
      const { fetchImpl } = market(0.0085, fee);
      const q = await quoteCheckout({
        inputMint: SKR,
        billRaw: "1920000",
        taker: TAKER,
        fetchImpl,
      });
      assert.ok(Number(q.minOutAmount) >= 1_920_000, `fee ${fee}: ${q.minOutAmount}`);
      assert.ok(Number(q.outAmount) <= 1_920_000 * 1.03, `fee ${fee}: ${q.outAmount}`);
    }
  });

  it("retries when Jupiter rate limits", async () => {
    const { calls, fetchImpl } = market(0.0085, 0.001, { limitFirst: true });
    await quoteCheckout({
      inputMint: SKR,
      billRaw: "1920000",
      taker: TAKER,
      fetchImpl,
      waitMs: 1,
    });
    assert.equal(calls.length, 3);
  });

  it("rejects bad input and missing routes", async () => {
    const noRoute = async () =>
      new Response(JSON.stringify({ error: "No routes found" }), {
        status: 400,
      });
    const ask = (o: object) =>
      quoteCheckout({
        inputMint: SKR,
        billRaw: "1920000",
        taker: TAKER,
        fetchImpl: noRoute,
        ...o,
      });
    await assert.rejects(
      ask({}),
      (e: unknown) => e instanceof QuoteError && e.status === 502 && /No routes found/.test(e.message),
    );
    await assert.rejects(ask({ billRaw: "1.5" }), /positive integer/);
    await assert.rejects(ask({ billRaw: "0" }), /positive integer/);
    await assert.rejects(ask({ inputMint: USDC_MINT }), /needs no swap/);
  });
});

describe("exchange rates", () => {
  it("leaves out currencies CoinGecko did not return instead of guessing", () => {
    assert.deepEqual(parseRatesPerUsd({ kes: 130.2, ngn: 0, ugx: "bad" }), {
      usd: 1,
      kes: 130.2,
    });
    assert.deepEqual(parseRatesPerUsd(null), { usd: 1 });
  });

  it("does not offer TZS, which CoinGecko does not quote", () => {
    assert.equal(isSupportedFiat("kes"), true);
    assert.equal(isSupportedFiat("tzs"), false);
  });
});
