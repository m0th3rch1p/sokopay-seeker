import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token'

export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
export const SKR_TOKEN_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
export const SEEKER_GENESIS_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'
export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export interface ParsedSokoQr {
  kind: 'solana_pay' | 'token_mint' | 'invalid'
  recipient?: string
  mint?: string
  amountSol?: number
  amountFiat?: number
  fiatCode?: string
  label?: string
  memo?: string
  raw: string
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function buildSokoPayQrUri(params: {
  recipient: string
  amountSol: number
  amountFiat: number
  fiatCode: string
  label?: string
  note?: string
  tokenMint?: string
}): string {
  const qs = new URLSearchParams()
  qs.set('amount', params.amountSol.toFixed(6))
  qs.set('label', params.label?.trim() || 'SokoPay Merchant')
  const cleanNote = (params.note || 'POS').replace(/[|&?]/g, '').slice(0, 32)
  qs.set('memo', `SOKOPAY|${params.fiatCode.toUpperCase()}:${params.amountFiat}|${cleanNote}`)
  qs.set('fiat', params.fiatCode.toUpperCase())
  qs.set('fiatAmount', String(params.amountFiat))
  if (params.tokenMint) {
    qs.set('token', params.tokenMint)
  }
  return `solana:${params.recipient}?${qs.toString()}`
}

export function parseScannedPayload(rawInput: string): ParsedSokoQr {
  const raw = rawInput.trim()
  if (!raw) return { kind: 'invalid', raw }

  // 1. Solana Pay URI (solana:<recipient>?amount=...&memo=...)
  if (raw.toLowerCase().startsWith('solana:')) {
    const withoutScheme = raw.slice('solana:'.length)
    const [addrPart, queryPart = ''] = withoutScheme.split('?')
    const recipient = addrPart.trim()
    if (!BASE58_RE.test(recipient)) {
      return { kind: 'invalid', raw }
    }
    const qs = new URLSearchParams(queryPart)
    const amountSol = Number(qs.get('amount') || '')
    const fiatAmount = Number(qs.get('fiatAmount') || '')
    const memo = qs.get('memo') || undefined
    let parsedFiat = qs.get('fiat') || undefined
    let parsedFiatAmt = Number.isFinite(fiatAmount) && fiatAmount > 0 ? fiatAmount : undefined

    // Parse SOKOPAY|KES:2500|... memo if explicit query params omitted
    if (!parsedFiatAmt && memo) {
      const m = memo.match(/([A-Z]{3}):(\d+(?:\.\d+)?)/)
      if (m) {
        parsedFiat = m[1]
        parsedFiatAmt = Number(m[2])
      }
    }

    const tokenParam = qs.get('token') || qs.get('spl-token') || undefined

    return {
      kind: 'solana_pay',
      recipient,
      mint: tokenParam && BASE58_RE.test(tokenParam) ? tokenParam : MAINNET_USDC_MINT,
      amountSol: Number.isFinite(amountSol) && amountSol > 0 ? amountSol : undefined,
      amountFiat: parsedFiatAmt,
      fiatCode: parsedFiat || 'KES',
      label: qs.get('label') || 'SokoPay Merchant',
      memo,
      raw,
    }
  }

  // 2. Plain Solana token mint or wallet address (Scan before you buy/pay)
  if (BASE58_RE.test(raw)) {
    return {
      kind: 'token_mint',
      mint: raw,
      raw,
    }
  }

  return { kind: 'invalid', raw }
}

export function createMemoInstruction(memoText: string, signer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(memoText, 'utf8'),
  })
}

export async function buildSokoPayTransaction(params: {
  connection: Connection
  payer: PublicKey
  recipient: PublicKey
  amountSol: number
  memoText: string
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
}> {
  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await params.connection.getLatestBlockhashAndContext()

  const lamports = Math.max(1000, Math.round(params.amountSol * LAMPORTS_PER_SOL))
  const instructions: TransactionInstruction[] = [
    SystemProgram.transfer({
      fromPubkey: params.payer,
      toPubkey: params.recipient,
      lamports,
    }),
    createMemoInstruction(params.memoText.slice(0, 180), params.payer),
  ]

  const message = new TransactionMessage({
    payerKey: params.payer,
    recentBlockhash: latestBlockhash.blockhash,
    instructions,
  }).compileToLegacyMessage()

  return {
    transaction: new VersionedTransaction(message),
    latestBlockhash,
    minContextSlot,
  }
}

export async function buildOnchainAuditStampTransaction(params: {
  connection: Connection
  payer: PublicKey
  memoText: string
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
}> {
  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await params.connection.getLatestBlockhashAndContext()

  const instructions: TransactionInstruction[] = [
    createMemoInstruction(params.memoText.slice(0, 180), params.payer),
  ]

  const message = new TransactionMessage({
    payerKey: params.payer,
    recentBlockhash: latestBlockhash.blockhash,
    instructions,
  }).compileToLegacyMessage()

  return {
    transaction: new VersionedTransaction(message),
    latestBlockhash,
    minContextSlot,
  }
}

export interface SeekerOnchainStatus {
  hasSkr: boolean
  skrBalance: number
  hasSeekerGenesisToken: boolean
  checkedAt: string
}

/**
 * Checks on-chain RPC for Solana Mobile Seeker bonus credentials:
 * 1) $SKR SPL token balance (SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3)
 * 2) Seeker Genesis Token (Token-2022 TokenGroupMember matching GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te)
 */
export async function checkSeekerOnchainPerks(
  connection: Connection,
  owner: PublicKey,
): Promise<SeekerOnchainStatus> {
  let skrBalance = 0
  let hasSeekerGenesisToken = false

  try {
    const [splAccounts, t22Accounts] = await Promise.all([
      connection.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }),
      connection.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }),
    ])

    for (const acc of [...splAccounts.value, ...t22Accounts.value]) {
      const info = acc.account.data.parsed?.info
      if (info?.mint === SKR_TOKEN_MINT) {
        skrBalance += Number(info?.tokenAmount?.uiAmount || 0)
      }
    }

    // Check Token-2022 accounts for Seeker Genesis Token group membership
    const nonZeroMints: PublicKey[] = []
    for (const acc of t22Accounts.value) {
      const info = acc.account.data.parsed?.info
      const amt = Number(info?.tokenAmount?.uiAmount || 0)
      if (amt >= 1 && info?.mint) {
        try {
          nonZeroMints.push(new PublicKey(info.mint))
        } catch {
          // ignore malformed mint
        }
      }
    }

    if (nonZeroMints.length > 0) {
      const mintInfos = await connection.getMultipleParsedAccounts(nonZeroMints.slice(0, 10))
      for (const mi of mintInfos.value) {
        const parsed = (mi?.data as { parsed?: { info?: { extensions?: Array<{ extension?: string; state?: { group?: string } }> } } })?.parsed
        const exts = parsed?.info?.extensions || []
        for (const ext of exts) {
          if (ext?.extension === 'tokenGroupMember' && ext?.state?.group === SEEKER_GENESIS_GROUP) {
            hasSeekerGenesisToken = true
          }
        }
      }
    }
  } catch {
    // RPC query optional; gracefully returns false on devnet/rate limits
  }

  return {
    hasSkr: skrBalance > 0,
    skrBalance,
    hasSeekerGenesisToken,
    checkedAt: new Date().toISOString(),
  }
}

export function solscanTxUrl(signature: string, clusterId: string): string {
  const isDevnet = clusterId.includes('devnet')
  const isTestnet = clusterId.includes('testnet')
  const suffix = isDevnet ? '?cluster=devnet' : isTestnet ? '?cluster=testnet' : ''
  return `https://solscan.io/tx/${signature}${suffix}`
}
