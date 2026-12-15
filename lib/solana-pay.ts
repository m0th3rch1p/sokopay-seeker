import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'

export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
export const SKR_TOKEN_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
export const SEEKER_GENESIS_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'
export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
/** Valid on-curve Ed25519 demo merchant vault (never uses System Program 1111...1111) */
export const DEMO_MERCHANT_VAULT = '6n75Y54KmcNPwKfBs2qBdVLZcRr7vc7i4vNKvVUYweqZ'

export interface ParsedSokoQr {
  kind: 'solana_pay' | 'token_mint' | 'invalid'
  recipient?: string
  mint?: string
  /** The token a Solana Pay bill is priced in. Missing means native SOL. */
  splToken?: string
  /** Set on SokoPay test bills, so they can't be paid with real money */
  cluster?: 'devnet'
  reference?: string
  amount?: number
  amountUsdc?: number
  amountSol?: number
  amountFiat?: number
  fiatCode?: string
  label?: string
  memo?: string
  extractedFromShare?: boolean
  raw: string
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const EMBEDDED_SOLANA_URI_RE = /solana:[1-9A-HJ-NP-Za-km-z]{32,44}(?:\?[^\s"'<>]*)?/i
const KNOWN_TOKEN_URL_RE =
  /(?:dexscreener\.com\/solana|pump\.fun\/(?:coin\/)?|solscan\.io\/token|birdeye\.so\/token|jup\.ag\/tokens)\/([1-9A-HJ-NP-Za-km-z]{32,44})/i
const STANDALONE_CA_RE = /\b([1-9A-HJ-NP-Za-km-z]{32,44})\b/

/**
 * Builds a spec-compliant Solana Pay URI:
 * - When `splToken` is specified (e.g. USDC), `amount` is denominated in that SPL token (`spl-token=...`).
 * - When `splToken` is omitted, `amount` is denominated in native SOL.
 * - Includes SokoPay fiat metadata (`fiat`, `fiatAmount`, `memo`) for KES/NGN/UGX merchant UX.
 */
export function buildSokoPayQrUri(params: {
  recipient: string
  amountUsdc?: number
  amountSol?: number
  amountFiat: number
  fiatCode: string
  label?: string
  note?: string
  splToken?: string
  reference?: string
  isDevnet?: boolean
}): string {
  const qs = new URLSearchParams()
  if (params.splToken && params.amountUsdc !== undefined && params.amountUsdc > 0) {
    qs.set('amount', params.amountUsdc.toFixed(6))
    qs.set('spl-token', params.splToken)
  } else if (params.amountSol !== undefined && params.amountSol > 0) {
    qs.set('amount', params.amountSol.toFixed(6))
  }
  if (params.isDevnet) qs.set('cluster', 'devnet')
  if (params.reference && BASE58_RE.test(params.reference)) {
    qs.set('reference', params.reference)
  }
  qs.set('label', params.label?.trim() || 'SokoPay Merchant')
  const cleanNote = (params.note || 'POS').replace(/[|&?]/g, '').slice(0, 32)
  qs.set('memo', `SOKOPAY|${params.fiatCode.toUpperCase()}:${params.amountFiat}|${cleanNote}`)
  qs.set('fiat', params.fiatCode.toUpperCase())
  qs.set('fiatAmount', String(params.amountFiat))
  // Strict RFC 3986 percent-encoding (%20 instead of +) per Solana Pay spec — prevents space-truncation on deep links
  return `solana:${params.recipient}?${qs.toString().replace(/\+/g, '%20')}`
}

/**
 * Pure regex custom-scheme query parameter extractor (Hermes-safe without WHATWG URL polyfill).
 */
export function extractCustomSchemeParam(rawUrl: string, paramName: string): string | null {
  const re = new RegExp(`[?&]${paramName}=([^&#]+)`, 'i')
  const m = rawUrl.match(re)
  if (!m?.[1]) return null
  try {
    return decodeURIComponent(m[1].replace(/\+/g, ' '))
  } catch {
    return m[1]
  }
}

export function parseScannedPayload(rawInput: string): ParsedSokoQr {
  const raw = rawInput.trim()
  if (!raw) return { kind: 'invalid', raw }

  // 0. Unwrap sokopay://scan?payload=... deep links (pure regex — Hermes custom-scheme safe!)
  if (raw.toLowerCase().startsWith('sokopay://')) {
    const inner = extractCustomSchemeParam(raw, 'payload') || extractCustomSchemeParam(raw, 'mint') || ''
    if (inner) {
      const res = parseScannedPayload(inner)
      return { ...res, extractedFromShare: true }
    }
  }

  // 1. Direct or embedded Solana Pay URI (e.g. scanned QR, NFC NDEF tap, or shared from WhatsApp/X/Telegram)
  // If raw itself starts with `solana:`, NEVER truncate on spaces inside decoded `label` / `memo` query values!
  let extractedUri: string | null = null
  if (raw.toLowerCase().startsWith('solana:')) {
    const firstLine = raw.split(/\r?\n/)[0].trim()
    const [addrHead, ...restQuery] = firstLine.split('?')
    const addrCandidate = addrHead.slice('solana:'.length).trim()
    if (BASE58_RE.test(addrCandidate)) {
      const normalizedQuery = restQuery.join('?').replace(/ /g, '%20')
      extractedUri = normalizedQuery ? `solana:${addrCandidate}?${normalizedQuery}` : `solana:${addrCandidate}`
    }
  } else {
    const solanaUriMatch = raw.match(EMBEDDED_SOLANA_URI_RE)
    if (solanaUriMatch) extractedUri = solanaUriMatch[0]
  }

  if (extractedUri) {
    const uri = extractedUri
    const withoutScheme = uri.slice('solana:'.length)
    const [addrPart, queryPart = ''] = withoutScheme.split('?')
    const recipient = addrPart.trim()
    if (!BASE58_RE.test(recipient)) {
      return { kind: 'invalid', raw }
    }
    const qs = new URLSearchParams(queryPart)
    const rawAmount = Number(qs.get('amount') || '')
    const fiatAmount = Number(qs.get('fiatAmount') || '')
    const memo = qs.get('memo') || undefined
    let parsedFiat = qs.get('fiat') || undefined
    let parsedFiatAmt = Number.isFinite(fiatAmount) && fiatAmount > 0 ? fiatAmount : undefined

    if (!parsedFiatAmt && memo) {
      const m = memo.match(/([A-Z]{3}):(\d+(?:\.\d+)?)/)
      if (m) {
        parsedFiat = m[1]
        parsedFiatAmt = Number(m[2])
      }
    }

    const splTokenParam = qs.get('spl-token') || qs.get('token') || undefined
    const validSplToken = splTokenParam && BASE58_RE.test(splTokenParam) ? splTokenParam : undefined
    // A broken token or amount must never be read as a SOL bill, or as a bill with no amount
    if (splTokenParam && !validSplToken) return { kind: 'invalid', raw }
    if (qs.has('amount') && !(Number.isFinite(rawAmount) && rawAmount > 0)) return { kind: 'invalid', raw }
    const refParam = qs.get('reference') || undefined
    const validRef = refParam && BASE58_RE.test(refParam) ? refParam : undefined
    const validAmt = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : undefined

    return {
      kind: 'solana_pay',
      recipient,
      mint: validSplToken || MAINNET_USDC_MINT,
      splToken: validSplToken,
      cluster: qs.get('cluster') === 'devnet' ? 'devnet' : undefined,
      reference: validRef,
      amount: validAmt,
      amountUsdc: validSplToken ? validAmt : undefined,
      amountSol: !validSplToken ? validAmt : undefined,
      amountFiat: parsedFiatAmt,
      fiatCode: parsedFiat,
      label: qs.get('label') || 'SokoPay Merchant',
      memo,
      extractedFromShare: uri.length < raw.length,
      raw,
    }
  }

  // 2. Plain Solana token mint address (Scan before you buy)
  if (BASE58_RE.test(raw)) {
    return {
      kind: 'token_mint',
      mint: raw,
      raw,
    }
  }

  // 3. Shared URL from DexScreener, Pump.fun, Solscan, Birdeye, or Jupiter
  const urlMatch = raw.match(KNOWN_TOKEN_URL_RE)
  if (urlMatch && BASE58_RE.test(urlMatch[1])) {
    return {
      kind: 'token_mint',
      mint: urlMatch[1],
      extractedFromShare: true,
      raw,
    }
  }

  // 4. Shared chat message from WhatsApp/Telegram/X containing a Solana CA
  if (!raw.toLowerCase().startsWith('http://') && !raw.toLowerCase().startsWith('https://')) {
    const caMatch = raw.match(STANDALONE_CA_RE)
    if (caMatch && BASE58_RE.test(caMatch[1])) {
      return {
        kind: 'token_mint',
        mint: caMatch[1],
        extractedFromShare: true,
        raw,
      }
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

/** Waits for confirmation, and throws if the transaction landed but failed. */
export async function confirmOrThrow(
  connection: Connection,
  signature: string,
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number },
): Promise<void> {
  const { value } = await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
  if (value.err) {
    throw new Error('The transaction failed on Solana, so nothing was paid. Only the network fee was charged.')
  }
}

/**
 * Makes sure a Devnet wallet (e.g. a new Fake Wallet with 0 SOL) holds enough test SOL, with an airdrop if not.
 */
export async function ensureDevnetGas(
  connection: Connection,
  payer: PublicKey,
  isDevnet: boolean,
  minLamports = 10_000_000,
): Promise<{ ok: boolean; lamports: number; airdropped: boolean; faucetRateLimited: boolean }> {
  const lamports = await connection.getBalance(payer, 'confirmed')
  if (!isDevnet || lamports >= minLamports) {
    return { ok: true, lamports, airdropped: false, faucetRateLimited: false }
  }
  try {
    const sig = await connection.requestAirdrop(payer, Math.round(0.5 * LAMPORTS_PER_SOL))
    const latest = await connection.getLatestBlockhash('confirmed')
    await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed')
    const after = await connection.getBalance(payer, 'confirmed')
    return { ok: after >= minLamports, lamports: after, airdropped: true, faucetRateLimited: false }
  } catch {
    return { ok: false, lamports, airdropped: false, faucetRateLimited: true }
  }
}

/**
 * Checks the connected wallet's SPL token balance (e.g., Mainnet USDC or Devnet USDC) directly on RPC.
 */
export async function getSplTokenBalance(
  connection: Connection,
  owner: PublicKey,
  mintAddress: string,
): Promise<{ uiAmount: number; decimals: number; tokenProgram: PublicKey }> {
  try {
    const mint = new PublicKey(mintAddress)
    const mintInfo = await connection.getAccountInfo(mint)
    const tokenProgram =
      mintInfo && mintInfo.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID
    const ata = getAssociatedTokenAddressSync(mint, owner, false, tokenProgram)
    const bal = await connection.getTokenAccountBalance(ata)
    return {
      uiAmount: Number(bal.value.uiAmount || 0),
      decimals: bal.value.decimals,
      tokenProgram,
    }
  } catch {
    return { uiAmount: 0, decimals: 6, tokenProgram: TOKEN_PROGRAM_ID }
  }
}

/**
 * Builds a REAL SPL Token / Token-2022 `createTransferCheckedInstruction` settlement transaction
 * with idempotent recipient ATA creation + verifiable Solana Memo v2 receipt.
 */
export async function buildSokoPaySplTransferTransaction(params: {
  connection: Connection
  payer: PublicKey
  recipient: PublicKey
  mint: PublicKey
  amountUi: number
  decimals: number
  tokenProgram?: PublicKey
  reference?: PublicKey
  memoText: string
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
}> {
  const tokenProgram = params.tokenProgram || TOKEN_PROGRAM_ID
  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await params.connection.getLatestBlockhashAndContext()

  const sourceAta = getAssociatedTokenAddressSync(params.mint, params.payer, false, tokenProgram)
  const destAta = getAssociatedTokenAddressSync(params.mint, params.recipient, true, tokenProgram)
  const rawUnits = BigInt(Math.max(1, Math.round(params.amountUi * 10 ** params.decimals)))

  const transferIx = createTransferCheckedInstruction(
    sourceAta,
    params.mint,
    destAta,
    params.payer,
    rawUnits,
    params.decimals,
    [],
    tokenProgram,
  )
  // Official Solana Pay reference key attachment for two-sided Merchant POS auto-confirmation
  if (params.reference) {
    transferIx.keys.push({ pubkey: params.reference, isSigner: false, isWritable: false })
  }

  const instructions: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      params.payer,
      destAta,
      params.recipient,
      params.mint,
      tokenProgram,
    ),
    transferIx,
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

export async function buildSokoPayTransaction(params: {
  connection: Connection
  payer: PublicKey
  recipient: PublicKey
  amountSol: number
  reference?: PublicKey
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
  const transferIx = SystemProgram.transfer({
    fromPubkey: params.payer,
    toPubkey: params.recipient,
    lamports,
  })
  // Official Solana Pay reference key attachment for two-sided Merchant POS auto-confirmation
  if (params.reference) {
    transferIx.keys.push({ pubkey: params.reference, isSigner: false, isWritable: false })
  }
  const instructions: TransactionInstruction[] = [
    transferIx,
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

  const instructions: TransactionInstruction[] = [createMemoInstruction(params.memoText.slice(0, 180), params.payer)]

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

interface ParsedMintExtension {
  extension?: string
  state?: { group?: string }
}

/**
 * Checks on-chain RPC for Solana Mobile Seeker bonus credentials:
 * 1) $SKR SPL token balance (SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3)
 * 2) Seeker Genesis Token (Token-2022 TokenGroupMember matching GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te)
 */
export async function checkSeekerOnchainPerks(connection: Connection, owner: PublicKey): Promise<SeekerOnchainStatus> {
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
        const parsed = (mi?.data as { parsed?: { info?: { extensions?: ParsedMintExtension[] } } })?.parsed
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
