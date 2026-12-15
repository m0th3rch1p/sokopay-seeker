import { buildSokoPayQrUri, DEVNET_USDC_MINT, MAINNET_USDC_MINT, type ParsedSokoQr } from './solana-pay.ts'

export interface BillRates {
  fiat: string
  fiatPerUsd: number | null
  solUsd: number | null
}

export interface Bill {
  currency: 'USDC' | 'SOL'
  /** What the merchant must receive, in USDC or SOL */
  amount: number
  /** The same amount in base units (6 decimals for USDC, 9 for SOL) */
  raw: bigint
  fiatCode: string
  /** Local-currency value: the QR's own label, or an estimate if it has none */
  fiatAmount: number | null
  /** The QR's label is more than 2% away from what it actually asks for */
  fiatMismatch: boolean
}

export type BillResult = { ok: true; bill: Bill } | { ok: false; reason: string }

const DECIMALS = { USDC: 6, SOL: 9 } as const
export const usdcMintFor = (isDevnet: boolean) => (isDevnet ? DEVNET_USDC_MINT : MAINNET_USDC_MINT)

/** Rounds up, so a rounded bill is never worth less than the price on the till. */
function roundUp(amount: number, places: number): number {
  const scale = 10 ** places
  return Math.ceil(amount * scale - 1e-6) / scale
}

function unitsForFiat(fiatAmount: number, currency: Bill['currency'], rates: BillRates): number | null {
  if (!rates.fiatPerUsd || fiatAmount <= 0) return null
  const usd = fiatAmount / rates.fiatPerUsd
  if (currency === 'USDC') return roundUp(usd, 2)
  return rates.solUsd ? roundUp(usd / rates.solUsd, 6) : null
}

/**
 * Works out exactly what a Solana Pay QR asks for.
 * `amount` is what gets paid. `fiatAmount` is only a label, and can't change the payment.
 */
export function resolveBill(
  qr: ParsedSokoQr,
  opts: { isDevnet: boolean; rates: BillRates; typedFiatAmount?: number | null },
): BillResult {
  const { isDevnet, rates } = opts
  if (qr.kind !== 'solana_pay') return { ok: false, reason: 'This is not a Solana Pay bill.' }
  if (qr.cluster === 'devnet' && !isDevnet) {
    return { ok: false, reason: 'This is a Devnet test bill. Switch to Devnet in Settings to pay it.' }
  }

  let currency: Bill['currency']
  if (!qr.splToken) currency = 'SOL'
  else if (qr.splToken === usdcMintFor(isDevnet)) currency = 'USDC'
  else if (qr.splToken === usdcMintFor(!isDevnet)) {
    const other = isDevnet ? 'Mainnet' : 'Devnet'
    return { ok: false, reason: `This bill is for ${other}. Switch to ${other} in Settings to pay it.` }
  } else return { ok: false, reason: 'This QR asks for a token SokoPay cannot pay yet. USDC and SOL bills work.' }

  const unitUsd = currency === 'USDC' ? 1 : rates.solUsd
  const fiatPerUnit = rates.fiatPerUsd && unitUsd ? rates.fiatPerUsd * unitUsd : null
  const label = qr.amountFiat && (!qr.fiatCode || qr.fiatCode === rates.fiat) ? qr.amountFiat : null

  let amount = qr.amount ?? null
  let fiatAmount = label
  if (amount === null) {
    fiatAmount = label ?? opts.typedFiatAmount ?? null
    if (!fiatAmount) return { ok: false, reason: 'This QR has no amount. Type the amount to pay, then tap Check.' }
    amount = unitsForFiat(fiatAmount, currency, rates)
    if (!amount) return { ok: false, reason: 'Exchange rate unavailable. Try again in a moment.' }
  }
  const implied = fiatPerUnit ? amount * fiatPerUnit : null
  return {
    ok: true,
    bill: {
      currency,
      amount,
      raw: BigInt(Math.round(amount * 10 ** DECIMALS[currency])),
      fiatCode: rates.fiat,
      fiatAmount: fiatAmount ?? (implied === null ? null : Math.round(implied * 100) / 100),
      fiatMismatch: Boolean(label && implied !== null && Math.abs(implied / label - 1) > 0.02),
    },
  }
}

/**
 * The QR a till shows: USDC on Mainnet, test SOL on Devnet (Jupiter has no Devnet, and Fake Wallet starts with SOL).
 * Returns null without a live rate or an amount. A till must never show a made-up price.
 */
export function buildTillQr(params: {
  recipient: string
  fiatAmount: number
  rates: BillRates
  isDevnet: boolean
  label?: string
  note?: string
  reference: string
}): string | null {
  const { isDevnet, rates, fiatAmount } = params
  const amount = unitsForFiat(fiatAmount, isDevnet ? 'SOL' : 'USDC', rates)
  if (!amount) return null
  return buildSokoPayQrUri({
    recipient: params.recipient,
    ...(isDevnet ? { amountSol: amount } : { amountUsdc: amount, splToken: MAINNET_USDC_MINT }),
    amountFiat: fiatAmount,
    fiatCode: rates.fiat,
    label: params.label,
    note: params.note,
    reference: params.reference,
    isDevnet,
  })
}

export function formatUnits(raw: bigint, currency: Bill['currency']): string {
  const value = Number(raw) / 10 ** DECIMALS[currency]
  return currency === 'USDC'
    ? `${value.toFixed(value * 100 === Math.round(value * 100) ? 2 : 6)} USDC`
    : `${Number(value.toFixed(6))} SOL`
}
