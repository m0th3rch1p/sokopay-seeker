import type { CheckoutQuote } from './atomic-checkout'

export const PROXY_BASE_URL = (
  process.env.EXPO_PUBLIC_SOKOPAY_PROXY_URL || 'https://sokopay-coingecko-proxy.binasta.workers.dev'
).replace(/\/+$/, '')

/** Currencies CoinGecko quotes. TZS is not one of them. */
export type FiatCode = 'KES' | 'USD' | 'NGN' | 'UGX' | 'EUR' | 'GBP'
export const FIAT_CHOICES: FiatCode[] = ['KES', 'USD', 'NGN', 'UGX']

export function isFiatCode(code: string | undefined): code is FiatCode {
  return ['KES', 'USD', 'NGN', 'UGX', 'EUR', 'GBP'].includes(code ?? '')
}

/** A busy public wallet, used only to preview routing. Always label it as a sample. */
export const SAMPLE_PUBLIC_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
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
  poolVaultsExcludedCount?: number
  oldestPoolAgeHours: number | null
  sellPressureRatio: number | null
  ohlcvVolatility24hPct?: number | null
  ohlcvMaxHourlyDropPct?: number | null
  closes24h?: number[]
  topPoolDex: string | null
  isToken2022?: boolean
  isRwaXStock?: boolean
  scaledUiAmountMultiplier?: number | null
  transferFeeBps?: number | null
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

export interface PaymentRouteCandidate {
  mint: string
  symbol: string
  name: string
  decimals: number | null
  priceUsd: number | null
  balance: number
  valueUsd: number
  valueFiat: number
  requiredTokenAmount: number | null
  canCoverBill: boolean
  estimatedSlippagePct: number | null
  settlementKind: 'DIRECT_USDC' | 'DIRECT_STABLE' | 'INSTANT_SOL' | 'SWAP_TO_USDC' | 'BLOCKED_ILLIQUID'
  recommended: boolean
  reason: string
}

export interface WalletRouteResponse {
  wallet: string
  fiat: string
  fiatPerUsd: number
  amountFiat: number
  amountUsd: number
  recommendedMint: string | null
  routes: PaymentRouteCandidate[]
  holdingsInspected: number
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

export interface WalletOverviewHolding {
  mint: string
  symbol: string
  name: string
  balance: number
  priceUsd: number | null
  valueUsd: number | null
  valueFiat: number | null
  reserveUsd?: number | null
  isSkr: boolean
}

export interface WalletOverviewResponse {
  address: string
  fiat: string
  fiatPerUsd: number
  totalUsd: number
  totalFiat: number
  holdingsCount: number
  holdings: WalletOverviewHolding[]
  pnl: Record<string, unknown> | null
  pnlSummary?: {
    realizedPnlUsd: number | null
    unrealizedPnlUsd: number | null
    totalPnlUsd: number | null
    realizedPnlFiat: number | null
    unrealizedPnlFiat: number | null
  }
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

export interface PresetTokenItem {
  label: string
  symbol: string
  mint: string
}

export const PRESET_SOLANA_TOKENS: PresetTokenItem[] = [
  { label: 'JUP', symbol: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { label: 'BONK', symbol: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: '$SKR', symbol: 'SKR', mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' },
  { label: 'NVDAx', symbol: 'NVDAx', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' },
  { label: 'USDC', symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
]

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${PROXY_BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `SokoPay service error (${res.status}). Try again.`)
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

export function fetchWalletPaymentRoutes(params: {
  wallet: string
  fiat?: FiatCode
  amountFiat: number
}): Promise<WalletRouteResponse> {
  const qs = new URLSearchParams()
  qs.set('fiat', (params.fiat || 'KES').toLowerCase())
  qs.set('amountFiat', String(params.amountFiat))
  return getJson<WalletRouteResponse>(
    `/v1/wallet/${encodeURIComponent(params.wallet.trim())}/route-payment?${qs.toString()}`,
  )
}

export function fetchDiscoverTokens(fiat: FiatCode = 'KES'): Promise<DiscoverResponse> {
  return getJson<DiscoverResponse>(`/v1/discover?fiat=${encodeURIComponent(fiat.toLowerCase())}`)
}

/** Prices a one-approval checkout: how much of a token to sell so the merchant gets the full bill in USDC. */
export function fetchCheckoutQuote(params: {
  inputMint: string
  billRaw: bigint
  taker: string
  maxAccounts: number
}): Promise<CheckoutQuote> {
  const qs = new URLSearchParams({
    inputMint: params.inputMint,
    billRaw: params.billRaw.toString(),
    taker: params.taker,
    maxAccounts: String(params.maxAccounts),
  })
  return getJson<CheckoutQuote>(`/v1/checkout-quote?${qs.toString()}`)
}

export function fetchWalletOverview(address: string, fiat: FiatCode = 'KES'): Promise<WalletOverviewResponse> {
  return getJson<WalletOverviewResponse>(
    `/v1/wallet/${encodeURIComponent(address)}/overview?fiat=${encodeURIComponent(fiat.toLowerCase())}`,
  )
}
