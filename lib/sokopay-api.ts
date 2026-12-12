export const PROXY_BASE_URL = (
  process.env.EXPO_PUBLIC_SOKOPAY_PROXY_URL || 'https://sokopay-coingecko-proxy.binasta.workers.dev'
).replace(/\/+$/, '')

export type FiatCode = 'KES' | 'USD' | 'NGN' | 'UGX' | 'TZS' | 'EUR' | 'GBP'
export type RiskLevel = 'SAFE' | 'CAUTION' | 'DANGER'

export interface AttributionMeta {
  text: string
  onchainText: string
  url: string
}

export interface FxResponse {
  fiat: FiatCode
  fiatPerUsd: number
  ratesPerUsd: Record<string, number>
  solUsd: number | null
  solFiat: number | null
  solChange24h: number | null
  mode: 'analyst_live' | 'demo_fallback'
  endpointsUsed: string[]
  attribution: AttributionMeta
  timestamp: string
}

export interface SafetyCheckItem {
  id: string
  label: string
  status: 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN'
  detail: string
}

export interface TokenAuditResponse {
  mint: string
  symbol: string
  name: string
  verdict: RiskLevel
  score: number
  summary: string
  priceUsd: number | null
  priceFiat: number | null
  fiatCode: string
  fiatPerUsd: number
  priceChange24hPct: number | null
  liquidityUsd: number | null
  fdvUsd: number | null
  volume24hUsd: number | null
  gtScore: number | null
  top10HolderPct: number | null
  oldestPoolAgeHours: number | null
  sellPressureRatio: number | null
  topPoolDex: string | null
  paymentQuote: {
    amountFiat: number
    amountUsd: number
    tokenAmountRequired: number | null
    estimatedSlippagePct: number | null
  } | null
  checks: SafetyCheckItem[]
  mode: 'analyst_live' | 'demo_fallback'
  endpointsUsed: string[]
  attribution: AttributionMeta
  timestamp: string
}

export interface DiscoverTokenItem {
  poolName: string
  mint: string
  dex: string
  priceUsd: number | null
  priceFiat: number | null
  change24hPct: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
}

export interface DiscoverResponse {
  fiat: string
  fiatPerUsd: number
  tokens: DiscoverTokenItem[]
  mode: 'analyst_live' | 'demo_fallback'
  endpointsUsed: string[]
  attribution: AttributionMeta
  timestamp: string
}

export interface WalletOverviewResponse {
  address: string
  fiat: string
  fiatPerUsd: number
  totalUsd: number
  totalFiat: number
  holdingsCount: number
  holdings: Array<{
    mint: string
    symbol: string
    name: string
    balance: number
    priceUsd: number | null
    valueUsd: number | null
    valueFiat: number | null
    isSkr: boolean
  }>
  pnl: Record<string, unknown> | null
  seekerPerks: {
    hasSkr: boolean
    skrBalance: number
    skrMint: string
    seekerGenesisGroup: string
  }
  mode: 'analyst_live' | 'demo_fallback'
  endpointsUsed: string[]
  attribution: AttributionMeta
  timestamp: string
}

export const PRESET_SOLANA_TOKENS: Array<{ label: string; symbol: string; mint: string }> = [
  { label: 'USDC', symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { label: 'SOL', symbol: 'SOL', mint: 'So11111111111111111111111111111111111111112' },
  { label: 'JUP', symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { label: 'BONK', symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: '$SKR', symbol: 'SKR', mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' },
]

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${PROXY_BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Proxy error ${res.status}: ${body || res.statusText}`)
  }
  return (await res.json()) as T
}

export function fetchFxRates(fiat: FiatCode = 'KES'): Promise<FxResponse> {
  return getJson<FxResponse>(`/v1/fx?fiat=${encodeURIComponent(fiat.toLowerCase())}`)
}

export function fetchTokenAudit(params: {
  mint: string
  fiat?: FiatCode
  amountFiat?: number | null
}): Promise<TokenAuditResponse> {
  const qs = new URLSearchParams()
  qs.set('fiat', (params.fiat || 'KES').toLowerCase())
  if (params.amountFiat && params.amountFiat > 0) {
    qs.set('amountFiat', String(params.amountFiat))
  }
  return getJson<TokenAuditResponse>(`/v1/token/${encodeURIComponent(params.mint.trim())}/audit?${qs.toString()}`)
}

export function fetchDiscoverTokens(fiat: FiatCode = 'KES'): Promise<DiscoverResponse> {
  return getJson<DiscoverResponse>(`/v1/discover?fiat=${encodeURIComponent(fiat.toLowerCase())}`)
}

export function fetchWalletOverview(address: string, fiat: FiatCode = 'KES'): Promise<WalletOverviewResponse> {
  return getJson<WalletOverviewResponse>(
    `/v1/wallet/${encodeURIComponent(address)}/overview?fiat=${encodeURIComponent(fiat.toLowerCase())}`,
  )
}
