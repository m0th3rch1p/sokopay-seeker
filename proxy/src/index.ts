import { QuoteError, quoteCheckout } from "./checkout-quote.ts";
import { isSupportedFiat, parseRatesPerUsd, SUPPORTED_FIATS } from "./rates.ts";
import {
  evaluateTokenSafety,
  evaluateWalletPaymentRoutes,
  isValidSolanaAddress,
  parseAuthorityFlag,
  SKR_TOKEN_MINT,
  SEEKER_GENESIS_GROUP,
  WalletHoldingInput,
} from "./safety-engine.ts";

export interface Env {
  COINGECKO_PRO_API_KEY?: string;
  COINGECKO_PRO_BASE?: string;
  COINGECKO_PUBLIC_BASE?: string;
  GECKOTERMINAL_PUBLIC_BASE?: string;
  JUPITER_API_KEY?: string;
  SOLANA_RPC_URL?: string;
  DEFAULT_FIAT?: string;
}

const ATTRIBUTION = {
  text: "Data provided by CoinGecko",
  onchainText: "On-chain data provided by CoinGecko API / GeckoTerminal",
  url: "https://www.coingecko.com/en/api",
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

function json(data: unknown, status = 200, cacheSeconds = 20): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${cacheSeconds}`,
      ...CORS_HEADERS,
    },
  });
}

const unsupportedFiat = (code: string) =>
  json(
    {
      error: `CoinGecko has no ${code.slice(0, 8).toUpperCase()} rate. Supported: ${SUPPORTED_FIATS.join(", ")}`,
    },
    400,
    0,
  );
const rateUnavailable = (code: string) =>
  json(
    {
      error: `${code.toUpperCase()} rate unavailable from CoinGecko. Try again shortly`,
    },
    503,
    0,
  );

function asNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function fetchJson(url: string, init?: RequestInit, timeoutMs = 4500): Promise<any | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: "application/json",
        "User-Agent": "SokoPay-Seeker-Proxy/1.4",
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function cgFetch(
  env: Env,
  proPath: string,
  publicFallbackUrl?: string,
  cacheTtlSec = 30,
): Promise<{ data: any | null; endpoint: string; livePro: boolean }> {
  const proKey = (env.COINGECKO_PRO_API_KEY || "").trim();
  const proBase = env.COINGECKO_PRO_BASE || "https://pro-api.coingecko.com/api/v3";

  // 30s Cloudflare edge cache protects Analyst API quota under public hackathon judge load
  const cfCache: Cache | null =
    typeof caches !== "undefined" && (caches as any)?.default ? ((caches as any).default as Cache) : null;
  const cacheKeyUrl = `https://cg-edge-cache.sokopay.internal${proPath}${proKey ? "#pro" : "#pub"}`;
  if (cfCache && cacheTtlSec > 0) {
    try {
      const hit = await cfCache.match(new Request(cacheKeyUrl));
      if (hit) {
        const cached = (await hit.json()) as {
          data: any;
          endpoint: string;
          livePro: boolean;
        };
        if (cached && cached.data !== null) return cached;
      }
    } catch {
      // miss or non-CF runtime
    }
  }

  let result: { data: any | null; endpoint: string; livePro: boolean } = {
    data: null,
    endpoint: proPath.split("?")[0],
    livePro: Boolean(proKey),
  };

  if (proKey) {
    const data = await fetchJson(`${proBase}${proPath}`, {
      headers: { "x-cg-pro-api-key": proKey },
    });
    if (data !== null) {
      result = {
        data,
        endpoint: `pro-api.coingecko.com/api/v3${proPath.split("?")[0]}`,
        livePro: true,
      };
    }
  }

  if (result.data === null && publicFallbackUrl) {
    const data = await fetchJson(publicFallbackUrl);
    if (data !== null) {
      const cleanEp = publicFallbackUrl.replace(/^https?:\/\//, "").split("?")[0];
      result = { data, endpoint: cleanEp, livePro: false };
    }
  }

  if (cfCache && cacheTtlSec > 0 && result.data !== null) {
    try {
      await cfCache.put(
        new Request(cacheKeyUrl),
        new Response(JSON.stringify(result), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${cacheTtlSec}`,
          },
        }),
      );
    } catch {
      // best effort
    }
  }

  return result;
}

/**
 * Queries Solana RPC directly for ground-truth SPL & Token-2022 mint extensions:
 * mintAuthority, freezeAuthority, permanentDelegate, transferFeeConfig, scaledUiAmountConfig (xStocks).
 */
async function rpcInspectMint(mint: string, rpcUrl: string) {
  const candidates = Array.from(
    new Set([rpcUrl, "https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"].filter(Boolean)),
  );
  let val: any = null;
  for (const endpoint of candidates) {
    const res = await fetchJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getAccountInfo",
        params: [mint, { encoding: "jsonParsed" }],
      }),
    });
    if (res?.result?.value?.data?.parsed?.info) {
      val = res.result.value;
      break;
    }
  }
  const info = val?.data?.parsed?.info;
  if (!info) {
    return {
      ok: false,
      isToken2022: false,
      mintAuthority: null as string | null,
      mintAuthorityActive: null as boolean | null,
      freezeAuthorityActive: null as boolean | null,
      permanentDelegateActive: null as boolean | null,
      transferFeeBps: null as number | null,
      scaledUiAmountMultiplier: null as number | null,
      decimals: null as number | null,
    };
  }
  const owner = String(val?.owner || "");
  const isToken2022 = owner === TOKEN_2022_PROGRAM;
  const exts: any[] = Array.isArray(info.extensions) ? info.extensions : [];
  let permanentDelegateActive = false;
  let transferFeeBps: number | null = null;
  let scaledUiAmountMultiplier: number | null = null;

  for (const ext of exts) {
    if (ext?.extension === "permanentDelegate" && typeof ext?.state?.delegate === "string") {
      permanentDelegateActive = true;
    }
    if (ext?.extension === "transferFeeConfig") {
      const bps = asNum(
        ext?.state?.newerTransferFee?.transferFeeBasisPoints ?? ext?.state?.olderTransferFee?.transferFeeBasisPoints,
      );
      if (bps !== null) transferFeeBps = bps;
    }
    if (ext?.extension === "scaledUiAmountConfig") {
      const mult = asNum(ext?.state?.newMultiplier ?? ext?.state?.multiplier);
      if (mult !== null) scaledUiAmountMultiplier = mult;
    }
  }

  return {
    ok: true,
    isToken2022,
    mintAuthority: typeof info.mintAuthority === "string" ? info.mintAuthority : null,
    mintAuthorityActive: typeof info.mintAuthority === "string" && info.mintAuthority.length > 0,
    freezeAuthorityActive: typeof info.freezeAuthority === "string" && info.freezeAuthority.length > 0,
    permanentDelegateActive,
    transferFeeBps,
    scaledUiAmountMultiplier,
    decimals: asNum(info.decimals),
  };
}

async function getFiatRates(env: Env): Promise<{
  ratesPerUsd: Record<string, number>;
  solUsd: number | null;
  solChange24h: number | null;
  mode: "analyst_live" | "demo_fallback";
  endpoint: string;
}> {
  const currencies = SUPPORTED_FIATS.join(",");
  const path = `/simple/price?ids=usd-coin,solana&vs_currencies=${currencies}&include_24hr_change=true`;
  const pubBase = env.COINGECKO_PUBLIC_BASE || "https://api.coingecko.com/api/v3";
  const { data, endpoint, livePro } = await cgFetch(env, path, `${pubBase}${path}`);

  const sol = data?.["solana"] || {};

  let solUsd = asNum(sol.usd);
  const solChange24h = asNum(sol.usd_24h_change);
  let usedEndpoint = endpoint;

  if (solUsd === null) {
    const gtBase = env.GECKOTERMINAL_PUBLIC_BASE || "https://api.geckoterminal.com/api/v2";
    const gtSol = await fetchJson(`${gtBase}/networks/solana/tokens/So11111111111111111111111111111111111111112`);
    const attr = gtSol?.data?.attributes || {};
    solUsd = asNum(attr.price_usd);
    if (solUsd !== null) {
      usedEndpoint = "api.geckoterminal.com/api/v2/networks/solana/tokens/So111...1112";
    }
  }

  const ratesPerUsd = parseRatesPerUsd(data?.["usd-coin"]);

  return {
    ratesPerUsd,
    solUsd,
    solChange24h,
    mode: livePro ? "analyst_live" : "demo_fallback",
    endpoint: usedEndpoint,
  };
}

function parseWalletBalances(rawPayload: any): {
  totalUsd: number | null;
  holdings: WalletHoldingInput[];
} {
  const balAttr = rawPayload?.data?.attributes || rawPayload?.attributes || {};
  const rawBalances: any[] =
    balAttr.balances ||
    rawPayload?.data?.balances ||
    rawPayload?.balances ||
    (Array.isArray(rawPayload?.data) ? rawPayload.data : []);

  const holdings: WalletHoldingInput[] = rawBalances.map((item: any) => {
    const attr = item?.attributes || item || {};
    const mint = String(attr.token_address || attr.contract_address || attr.mint_address || attr.address || "");
    const decimals = asNum(attr.decimals);
    const parsedBal = asNum(attr.balance ?? attr.amount);
    const rawBal = asNum(attr.balance_raw);
    const balance =
      parsedBal !== null ? parsedBal : rawBal !== null && decimals && decimals > 0 ? rawBal / 10 ** decimals : 0;
    return {
      mint,
      symbol: String(attr.symbol || attr.token_symbol || (attr.token_type === "native" ? "SOL" : "SPL")).toUpperCase(),
      name: String(attr.name || attr.token_name || ""),
      balance,
      priceUsd: asNum(attr.price_usd),
      valueUsd: asNum(attr.value_usd ?? attr.usd_value),
      reserveUsd: asNum(attr.total_reserve_in_usd ?? attr.reserve_in_usd),
      decimals,
    };
  });

  return { totalUsd: asNum(balAttr.total_value_usd), holdings };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405, 0);
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const proConfigured = Boolean((env.COINGECKO_PRO_API_KEY || "").trim());
    const gtBase = env.GECKOTERMINAL_PUBLIC_BASE || "https://api.geckoterminal.com/api/v2";
    const rpcUrl = env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

    // 1. Health & Mode Check
    if (pathname === "/" || pathname === "/health") {
      return json({
        ok: true,
        service: "sokopay-coingecko-proxy",
        version: "1.4.0",
        mode: proConfigured ? "analyst_live" : "demo_fallback",
        seekerBonusConstants: {
          skrMint: SKR_TOKEN_MINT,
          seekerGenesisGroup: SEEKER_GENESIS_GROUP,
        },
        attribution: ATTRIBUTION,
        timestamp: new Date().toISOString(),
      });
    }

    // 2. Live FX & SOL Rates (/v1/fx?fiat=kes)
    if (pathname === "/v1/fx") {
      const fiatParam = (url.searchParams.get("fiat") || env.DEFAULT_FIAT || "kes").toLowerCase();
      const fiat = fiatParam;
      if (!isSupportedFiat(fiat)) return unsupportedFiat(fiat);
      const fx = await getFiatRates(env);
      const fiatPerUsd = fx.ratesPerUsd[fiat];
      if (!fiatPerUsd) return rateUnavailable(fiat);

      return json(
        {
          fiat: fiat.toUpperCase(),
          fiatPerUsd,
          ratesPerUsd: fx.ratesPerUsd,
          solUsd: fx.solUsd,
          solFiat: fx.solUsd !== null ? Math.round(fx.solUsd * fiatPerUsd * 100) / 100 : null,
          solChange24h: fx.solChange24h,
          mode: fx.mode,
          endpointsUsed: [fx.endpoint],
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        20,
      );
    }

    // 3. Full Token Safety Shield + Token-2022 RPC + DEX Vault Exclusion + OHLCV Volatility (/v1/token/:mint/audit)
    const tokenAuditMatch = pathname.match(/^\/v1\/token\/([^/]+)\/audit$/);
    if (tokenAuditMatch) {
      const mint = decodeURIComponent(tokenAuditMatch[1]).trim();
      if (!isValidSolanaAddress(mint)) {
        return json({ error: "Invalid Solana token mint address" }, 400, 0);
      }

      const fiatParam = (url.searchParams.get("fiat") || env.DEFAULT_FIAT || "kes").toLowerCase();
      const fiat = fiatParam;
      if (!isSupportedFiat(fiat)) return unsupportedFiat(fiat);
      const amountFiat = asNum(url.searchParams.get("amountFiat"));

      const [fx, tokenRes, infoRes, poolsRes, holdersRes, tradesRes, rpcMint] = await Promise.all([
        getFiatRates(env),
        cgFetch(env, `/onchain/networks/solana/tokens/${mint}`, `${gtBase}/networks/solana/tokens/${mint}`),
        cgFetch(env, `/onchain/networks/solana/tokens/${mint}/info`, `${gtBase}/networks/solana/tokens/${mint}/info`),
        cgFetch(
          env,
          `/onchain/networks/solana/tokens/${mint}/pools?page=1`,
          `${gtBase}/networks/solana/tokens/${mint}/pools?page=1`,
        ),
        cgFetch(env, `/onchain/networks/solana/tokens/${mint}/top_holders?holders=20`),
        cgFetch(env, `/onchain/networks/solana/tokens/${mint}/trades`),
        rpcInspectMint(mint, rpcUrl),
      ]);

      if (!fx.ratesPerUsd[fiat]) return rateUnavailable(fiat);

      const tokAttr = tokenRes.data?.data?.attributes || {};
      const infoAttr = infoRes.data?.data?.attributes || {};
      const poolsList: any[] = Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [];
      const topPool = poolsList[0]?.attributes || {};
      const topPoolAddr: string | null = typeof topPool.address === "string" ? topPool.address : null;
      const topPoolDex = poolsList[0]?.relationships?.dex?.data?.id || null;

      // Secondary CoinGecko endpoint: 24h Hourly OHLCV on top pool for dump-candle, volatility & native SVG sparkline
      let ohlcvEndpoint: string | null = null;
      let ohlcvVolatility24hPct: number | null = null;
      let ohlcvMaxHourlyDropPct: number | null = null;
      const closes24h: number[] = [];
      if (topPoolAddr && isValidSolanaAddress(topPoolAddr)) {
        const ohlcvRes = await cgFetch(
          env,
          `/onchain/networks/solana/pools/${topPoolAddr}/ohlcv/hour?limit=24`,
          `${gtBase}/networks/solana/pools/${topPoolAddr}/ohlcv/hour?limit=24`,
        );
        const list: any[] = ohlcvRes.data?.data?.attributes?.ohlcv_list || [];
        if (Array.isArray(list) && list.length >= 2) {
          ohlcvEndpoint = ohlcvRes.endpoint;
          let minLow = Infinity;
          let maxHigh = 0;
          let worstDrop = 0;
          // CoinGecko returns newest-first; sort chronologically oldest -> newest for native SVG sparkline
          const chrono = [...list].sort((a, b) => (asNum(a?.[0]) ?? 0) - (asNum(b?.[0]) ?? 0));
          for (const candle of chrono) {
            // [timestamp, open, high, low, close, volume]
            const o = asNum(candle?.[1]);
            const h = asNum(candle?.[2]);
            const l = asNum(candle?.[3]);
            const c = asNum(candle?.[4]);
            if (c !== null && c > 0) closes24h.push(c);
            if (l !== null && l > 0 && l < minLow) minLow = l;
            if (h !== null && h > maxHigh) maxHigh = h;
            if (o && o > 0 && c !== null) {
              const dropPct = ((c - o) / o) * 100;
              if (dropPct < worstDrop) worstDrop = dropPct;
            }
          }
          if (minLow < Infinity && minLow > 0 && maxHigh > 0) {
            ohlcvVolatility24hPct = Math.round(((maxHigh - minLow) / minLow) * 1000) / 10;
            ohlcvMaxHourlyDropPct = Math.round(worstDrop * 10) / 10;
          }
        }
      }

      // Build DEX pool address set so LP vaults are NOT miscounted as whale holders
      const poolAddresses = new Set<string>();
      let oldestPoolAgeHours: number | null = null;
      const nowMs = Date.now();
      for (const p of poolsList) {
        const pa = p?.attributes?.address;
        if (typeof pa === "string") poolAddresses.add(pa);
        const created = p?.attributes?.pool_created_at;
        if (created) {
          const ts = Date.parse(created);
          if (Number.isFinite(ts)) {
            const hrs = Math.max(0, (nowMs - ts) / 3_600_000);
            if (oldestPoolAgeHours === null || hrs > oldestPoolAgeHours) {
              oldestPoolAgeHours = Math.round(hrs * 10) / 10;
            }
          }
        }
      }

      let liquidityUsd = asNum(tokAttr.total_reserve_in_usd);
      if (liquidityUsd === null && poolsList.length > 0) {
        const sum = poolsList.slice(0, 5).reduce((acc, p) => acc + (asNum(p?.attributes?.reserve_in_usd) ?? 0), 0);
        liquidityUsd = sum > 0 ? sum : null;
      }

      // Top-10 non-LP holder concentration (explicitly filters DEX pool vaults + Raydium/Orca/Meteora LP labels)
      let top10HolderPct: number | null = null;
      let poolVaultsExcludedCount = 0;
      const rawHolders: any[] = Array.isArray(holdersRes.data?.data?.attributes?.holders)
        ? holdersRes.data.data.attributes.holders
        : [];
      if (rawHolders.length > 0) {
        const filtered = [];
        for (const h of rawHolders) {
          const addr = String(h?.address || "");
          const lbl = String(h?.label || "").toLowerCase();
          const isDexVault =
            poolAddresses.has(addr) ||
            /raydium|orca|meteora|whirlpool|pump\.fun|liquidity|pool|vault|authority|amm/i.test(lbl);
          if (isDexVault) {
            poolVaultsExcludedCount++;
            continue;
          }
          filtered.push(h);
          if (filtered.length === 10) break;
        }
        const pct = filtered.reduce((acc: number, h: any) => acc + (asNum(h?.percentage) ?? 0), 0);
        if (pct > 0) top10HolderPct = Math.round(pct * 100) / 100;
      }
      if (top10HolderPct === null) {
        top10HolderPct = asNum(infoAttr?.holders?.distribution_percentage?.top_10);
      }

      // Sell pressure ratio
      let sellPressureRatio: number | null = null;
      const tradeRows: any[] = Array.isArray(tradesRes.data?.data) ? tradesRes.data.data : [];
      if (tradeRows.length >= 5) {
        let buys = 0;
        let sells = 0;
        for (const tr of tradeRows) {
          const kind = String(tr?.attributes?.kind || "").toLowerCase();
          if (kind === "sell") sells++;
          else if (kind === "buy") buys++;
        }
        if (buys + sells > 0) sellPressureRatio = Math.round((sells / (buys + sells)) * 1000) / 1000;
      } else {
        const tx24 = topPool?.transactions?.h24;
        const buys = asNum(tx24?.buys) ?? 0;
        const sells = asNum(tx24?.sells) ?? 0;
        if (buys + sells > 0) sellPressureRatio = Math.round((sells / (buys + sells)) * 1000) / 1000;
      }

      // Prefer Solana RPC for mint authorities; fall back to CoinGecko's token info ("yes" / "no")
      const cgMintActive = parseAuthorityFlag(infoAttr.mint_authority);
      const cgFreezeActive = parseAuthorityFlag(infoAttr.freeze_authority);

      const mintAuthorityActive = rpcMint.ok ? rpcMint.mintAuthorityActive : cgMintActive;
      const freezeAuthorityActive = rpcMint.ok ? rpcMint.freezeAuthorityActive : cgFreezeActive;

      const verdict = evaluateTokenSafety({
        mint,
        symbol: String(tokAttr.symbol || infoAttr.symbol || "UNKNOWN").toUpperCase(),
        name: String(tokAttr.name || infoAttr.name || "Unknown Solana Token"),
        priceUsd: asNum(tokAttr.price_usd) ?? asNum(topPool.base_token_price_usd),
        priceChange24hPct: asNum(topPool?.price_change_percentage?.h24),
        liquidityUsd,
        fdvUsd: asNum(tokAttr.fdv_usd) ?? asNum(topPool.fdv_usd),
        volume24hUsd: asNum(tokAttr?.volume_usd?.h24) ?? asNum(topPool?.volume_usd?.h24),
        gtScore: asNum(infoAttr.gt_score),
        mintAuthorityActive,
        freezeAuthorityActive,
        authoritySource: rpcMint.ok ? "Solana RPC verified" : "CoinGecko GT",
        permanentDelegateActive: rpcMint.ok ? rpcMint.permanentDelegateActive : null,
        transferFeeBps: rpcMint.ok ? rpcMint.transferFeeBps : null,
        scaledUiAmountMultiplier: rpcMint.ok ? rpcMint.scaledUiAmountMultiplier : null,
        isToken2022: rpcMint.isToken2022,
        mintAuthority: rpcMint.mintAuthority,
        top10HolderPct,
        poolVaultsExcludedCount,
        oldestPoolAgeHours,
        sellPressureRatio,
        ohlcvVolatility24hPct,
        ohlcvMaxHourlyDropPct,
        closes24h,
        topPoolDex,
        fiatCode: fiat,
        fiatPerUsd: fx.ratesPerUsd[fiat],
        paymentAmountFiat: amountFiat,
      });

      const endpointsUsed = [
        fx.endpoint,
        tokenRes.data ? tokenRes.endpoint : null,
        infoRes.data ? infoRes.endpoint : null,
        poolsRes.data ? poolsRes.endpoint : null,
        holdersRes.data ? holdersRes.endpoint : null,
        tradesRes.data ? tradesRes.endpoint : null,
        ohlcvEndpoint,
        rpcMint.ok ? "solana-rpc:getAccountInfo(jsonParsed)" : null,
      ].filter(Boolean);

      return json(
        {
          ...verdict,
          mode: tokenRes.livePro || infoRes.livePro ? "analyst_live" : "demo_fallback",
          endpointsUsed,
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        15,
      );
    }

    // 4. CoinGecko Wallet-Driven Payment Router (/v1/wallet/:address/route-payment?fiat=kes&amountFiat=2500)
    const routeMatch = pathname.match(/^\/v1\/wallet\/([^/]+)\/route-payment$/);
    if (routeMatch) {
      const address = decodeURIComponent(routeMatch[1]).trim();
      if (!isValidSolanaAddress(address)) {
        return json({ error: "Invalid Solana wallet address" }, 400, 0);
      }
      const fiatParam = (url.searchParams.get("fiat") || env.DEFAULT_FIAT || "kes").toLowerCase();
      const fiat = fiatParam;
      if (!isSupportedFiat(fiat)) return unsupportedFiat(fiat);
      const amountFiat = asNum(url.searchParams.get("amountFiat"));
      if (amountFiat === null || amountFiat <= 0) return json({ error: "amountFiat is required" }, 400, 0);

      const [fx, balancesRes] = await Promise.all([
        getFiatRates(env),
        cgFetch(env, `/onchain/wallets/${address}/balances?networks=solana&per_page=50`),
      ]);

      const fiatPerUsd = fx.ratesPerUsd[fiat];
      if (!fiatPerUsd) return rateUnavailable(fiat);
      const parsed = parseWalletBalances(balancesRes.data);
      const routing = evaluateWalletPaymentRoutes({
        holdings: parsed.holdings,
        amountFiat,
        fiatPerUsd,
      });

      return json(
        {
          wallet: address,
          fiat: fiat.toUpperCase(),
          fiatPerUsd,
          amountFiat,
          amountUsd: routing.amountUsd,
          recommendedMint: routing.recommendedMint,
          routes: routing.routes,
          holdingsInspected: parsed.holdings.length,
          mode: balancesRes.livePro ? "analyst_live" : "demo_fallback",
          endpointsUsed: [fx.endpoint, balancesRes.data ? balancesRes.endpoint : null].filter(Boolean),
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        15,
      );
    }

    // 5. Solana Wallet Balances + PnL + $SKR Seeker Detection (/v1/wallet/:address/overview)
    const walletMatch = pathname.match(/^\/v1\/wallet\/([^/]+)\/overview$/);
    if (walletMatch) {
      const address = decodeURIComponent(walletMatch[1]).trim();
      if (!isValidSolanaAddress(address)) {
        return json({ error: "Invalid Solana wallet address" }, 400, 0);
      }
      const fiatParam = (url.searchParams.get("fiat") || env.DEFAULT_FIAT || "kes").toLowerCase();
      const fiat = fiatParam;
      if (!isSupportedFiat(fiat)) return unsupportedFiat(fiat);

      const [fx, balancesRes, pnlRes] = await Promise.all([
        getFiatRates(env),
        cgFetch(env, `/onchain/wallets/${address}/balances?networks=solana`),
        cgFetch(env, `/onchain/wallets/${address}/pnl?networks=solana`),
      ]);

      const fiatPerUsd = fx.ratesPerUsd[fiat];
      if (!fiatPerUsd) return rateUnavailable(fiat);
      const parsed = parseWalletBalances(balancesRes.data);
      const holdings = parsed.holdings.map((h) => ({
        mint: h.mint,
        symbol: h.symbol,
        name: h.name,
        balance: h.balance,
        priceUsd: h.priceUsd,
        valueUsd: h.valueUsd,
        valueFiat: h.valueUsd !== null ? Math.round(h.valueUsd * fiatPerUsd * 100) / 100 : null,
        reserveUsd: h.reserveUsd,
        isSkr: h.mint === SKR_TOKEN_MINT,
      }));

      const skrHolding = holdings.find((h) => h.isSkr) || null;
      const totalUsd = parsed.totalUsd ?? holdings.reduce((acc, h) => acc + (h.valueUsd ?? 0), 0);
      const rawPnlObj = pnlRes.data?.data?.attributes || pnlRes.data?.data || pnlRes.data || null;
      const realizedPnlUsd = asNum(rawPnlObj?.total_realized_pnl_usd ?? rawPnlObj?.realized_pnl_usd);
      const unrealizedPnlUsd = asNum(rawPnlObj?.total_unrealized_pnl_usd ?? rawPnlObj?.unrealized_pnl_usd);
      const totalPnlUsd =
        realizedPnlUsd !== null || unrealizedPnlUsd !== null
          ? Math.round(((realizedPnlUsd ?? 0) + (unrealizedPnlUsd ?? 0)) * 100) / 100
          : null;

      return json(
        {
          address,
          fiat: fiat.toUpperCase(),
          fiatPerUsd,
          totalUsd: Math.round(totalUsd * 100) / 100,
          totalFiat: Math.round(totalUsd * fiatPerUsd * 100) / 100,
          holdingsCount: holdings.length,
          holdings: holdings.slice(0, 25),
          pnl: pnlRes.data?.data || pnlRes.data || null,
          pnlSummary: {
            realizedPnlUsd: realizedPnlUsd !== null ? Math.round(realizedPnlUsd * 100) / 100 : null,
            unrealizedPnlUsd: unrealizedPnlUsd !== null ? Math.round(unrealizedPnlUsd * 100) / 100 : null,
            totalPnlUsd,
            realizedPnlFiat: realizedPnlUsd !== null ? Math.round(realizedPnlUsd * fiatPerUsd * 100) / 100 : null,
            unrealizedPnlFiat: unrealizedPnlUsd !== null ? Math.round(unrealizedPnlUsd * fiatPerUsd * 100) / 100 : null,
          },
          seekerPerks: {
            hasSkr: Boolean(skrHolding && skrHolding.balance > 0),
            skrBalance: skrHolding?.balance ?? 0,
            skrMint: SKR_TOKEN_MINT,
            seekerGenesisGroup: SEEKER_GENESIS_GROUP,
          },
          mode: balancesRes.livePro ? "analyst_live" : "demo_fallback",
          endpointsUsed: [
            fx.endpoint,
            balancesRes.data ? balancesRes.endpoint : null,
            pnlRes.data ? pnlRes.endpoint : null,
          ].filter(Boolean),
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        20,
      );
    }

    // 6. Discover Top Liquid Long-Tail Solana Pools (Megafilter) (/v1/discover)
    if (pathname === "/v1/discover") {
      const fiatParam = (url.searchParams.get("fiat") || env.DEFAULT_FIAT || "kes").toLowerCase();
      const fiat = fiatParam;
      if (!isSupportedFiat(fiat)) return unsupportedFiat(fiat);

      const [fx, megaRes] = await Promise.all([
        getFiatRates(env),
        cgFetch(
          env,
          `/onchain/pools/megafilter?networks=solana&sort=h24_volume_usd_desc&page=1`,
          `${gtBase}/networks/solana/trending_pools?page=1`,
        ),
      ]);

      const fiatPerUsd = fx.ratesPerUsd[fiat];
      if (!fiatPerUsd) return rateUnavailable(fiat);
      const pools: any[] = Array.isArray(megaRes.data?.data) ? megaRes.data.data : [];

      const items = pools
        .slice(0, 12)
        .map((p: any) => {
          const attr = p?.attributes || {};
          const baseRef: string = p?.relationships?.base_token?.data?.id || "";
          const mint = baseRef.startsWith("solana_") ? baseRef.slice("solana_".length) : baseRef;
          const priceUsd = asNum(attr.base_token_price_usd);
          return {
            poolName: String(attr.name || "Solana Pool"),
            mint,
            dex: String(p?.relationships?.dex?.data?.id || "solana-dex"),
            priceUsd,
            priceFiat: priceUsd !== null ? Math.round(priceUsd * fiatPerUsd * 10000) / 10000 : null,
            change24hPct: asNum(attr?.price_change_percentage?.h24),
            liquidityUsd: asNum(attr.reserve_in_usd),
            volume24hUsd: asNum(attr?.volume_usd?.h24),
          };
        })
        .filter((x) => isValidSolanaAddress(x.mint));

      return json(
        {
          fiat: fiat.toUpperCase(),
          fiatPerUsd,
          tokens: items,
          mode: megaRes.livePro ? "analyst_live" : "demo_fallback",
          endpointsUsed: [fx.endpoint, megaRes.endpoint],
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        30,
      );
    }

    // 6b. In-App Mainnet Jupiter Swap V2 Quote & Unsigned Tx (/v1/swap-to-merchant)
    if (pathname === "/v1/swap-to-merchant") {
      const inputMint = (url.searchParams.get("inputMint") || "").trim();
      const amountRaw = (url.searchParams.get("amountRaw") || "").trim();
      const taker = (url.searchParams.get("taker") || "").trim();
      const outputMint = (url.searchParams.get("outputMint") || "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v").trim();
      if (!isValidSolanaAddress(inputMint) || !/^\d+$/.test(amountRaw) || amountRaw === "0") {
        return json({ error: "Valid inputMint and integer amountRaw required" }, 400, 0);
      }
      const jupQs = new URLSearchParams({
        inputMint,
        outputMint,
        amount: amountRaw,
      });
      if (taker && isValidSolanaAddress(taker)) {
        jupQs.set("taker", taker);
      }
      const jupHeaders: Record<string, string> = {};
      if ((env.JUPITER_API_KEY || "").trim()) {
        jupHeaders["x-api-key"] = (env.JUPITER_API_KEY || "").trim();
      }
      const jup = await fetchJson(`https://api.jup.ag/swap/v2/order?${jupQs.toString()}`, {
        headers: jupHeaders,
      });
      if (!jup || !jup.outAmount) {
        return json({ error: "No Jupiter Swap V2 route available for this token/amount" }, 502, 0);
      }
      return json(
        {
          inputMint,
          outputMint,
          inAmount: jup.inAmount,
          outAmount: jup.outAmount,
          outUsdc: Math.round((Number(jup.outAmount) / 1e6) * 100) / 100,
          priceImpactPct: asNum(jup.priceImpactPct),
          transaction: typeof jup.transaction === "string" ? jup.transaction : null,
          requestId: jup.requestId || null,
          source: "api.jup.ag/swap/v2/order",
          attribution: ATTRIBUTION,
          timestamp: new Date().toISOString(),
        },
        200,
        5,
      );
    }

    // 6c. Swap quote for a one-approval checkout (/v1/checkout-quote?inputMint=&billRaw=&taker=)
    if (pathname === "/v1/checkout-quote") {
      try {
        const quote = await quoteCheckout({
          inputMint: (url.searchParams.get("inputMint") || "").trim(),
          billRaw: (url.searchParams.get("billRaw") || "").trim(),
          taker: (url.searchParams.get("taker") || "").trim(),
          maxAccounts: url.searchParams.get("maxAccounts") || undefined,
          apiKey: (env.JUPITER_API_KEY || "").trim(),
        });
        return json(
          {
            ...quote,
            source: "api.jup.ag/swap/v2/build",
            timestamp: new Date().toISOString(),
          },
          200,
          0,
        );
      } catch (err) {
        if (err instanceof QuoteError) return json({ error: err.message }, err.status, 0);
        return json({ error: "Could not reach Jupiter. Try again" }, 502, 0);
      }
    }

    return json({ error: "Not found" }, 404, 0);
  },
};
