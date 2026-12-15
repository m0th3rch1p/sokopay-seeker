import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from '@solana/web3.js'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import { createMemoInstruction, MAINNET_USDC_MINT } from './solana-pay.ts'

const PACKET_LIMIT = 1232

interface JupiterInstruction {
  programId: string
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  data: string
}

export interface CheckoutQuote {
  /** Token base units the payer sells */
  inAmount: string
  outAmount: string
  /** USDC base units guaranteed after slippage */
  minOutAmount: string
  slippageBps: number
  route: string[]
  build: {
    setupInstructions: JupiterInstruction[]
    swapInstruction: JupiterInstruction
    cleanupInstruction: JupiterInstruction | null
    otherInstructions: JupiterInstruction[]
    addressesByLookupTableAddress: Record<string, string[]>
  }
}

export class CheckoutTooLargeError extends Error {}

const toInstruction = (ix: JupiterInstruction) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, 'base64'),
  })

/**
 * One transaction: swap the payer's token to USDC, then pay the merchant the exact bill.
 * Solana runs all of it or none of it, so the payer can't end up swapped but unpaid.
 */
export function assembleCheckout(params: {
  quote: CheckoutQuote
  payer: PublicKey
  merchant: PublicKey
  billRaw: bigint
  reference?: PublicKey
  memoText: string
  blockhash: string
}): VersionedTransaction {
  const { quote, payer, merchant, billRaw } = params
  if (BigInt(quote.minOutAmount) < billRaw) {
    throw new Error('The swap quote does not cover the bill. Try again.')
  }
  const usdc = new PublicKey(MAINNET_USDC_MINT)
  const merchantAccount = getAssociatedTokenAddressSync(usdc, merchant, true)
  const payMerchant = createTransferCheckedInstruction(
    getAssociatedTokenAddressSync(usdc, payer),
    usdc,
    merchantAccount,
    payer,
    billRaw,
    6,
  )
  if (params.reference) payMerchant.keys.push({ pubkey: params.reference, isSigner: false, isWritable: false })

  const { build } = quote
  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    ...build.setupInstructions.map(toInstruction),
    toInstruction(build.swapInstruction),
    ...(build.cleanupInstruction ? [toInstruction(build.cleanupInstruction)] : []),
    ...build.otherInstructions.map(toInstruction),
    createAssociatedTokenAccountIdempotentInstruction(payer, merchantAccount, merchant, usdc),
    payMerchant,
    createMemoInstruction(params.memoText.slice(0, 60), payer),
  ]
  if (instructions.some((ix) => ix.keys.some((k) => k.isSigner && !k.pubkey.equals(payer)))) {
    throw new Error('This swap route needs another signature, so it cannot be paid from a phone wallet.')
  }

  const lookupTables = Object.entries(build.addressesByLookupTableAddress).map(
    ([key, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: {
          deactivationSlot: BigInt('18446744073709551615'),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          addresses: addresses.map((a) => new PublicKey(a)),
        },
      }),
  )
  let size: number
  let transaction: VersionedTransaction
  try {
    transaction = new VersionedTransaction(
      new TransactionMessage({
        payerKey: payer,
        recentBlockhash: params.blockhash,
        instructions,
      }).compileToV0Message(lookupTables),
    )
    size = transaction.serialize().length
  } catch {
    throw new CheckoutTooLargeError('This swap route does not fit in one transaction.')
  }
  if (size > PACKET_LIMIT) throw new CheckoutTooLargeError('This swap route does not fit in one transaction.')
  return transaction
}

function explainFailure(logs: string[] | null): string {
  const text = (logs ?? []).join('\n')
  if (/insufficient (funds|lamports)/i.test(text)) {
    return 'This wallet does not have enough of the token, or enough SOL for network fees.'
  }
  if (/slippage/i.test(text)) return 'The price moved while preparing the payment. Try again.'
  return 'This payment would fail on Solana, so it was not sent to your wallet. Try another token.'
}

/** Quotes, builds and simulates a checkout. Nothing reaches the wallet unless the simulation succeeds. */
export async function prepareCheckout(params: {
  connection: Connection
  payer: PublicKey
  merchant: PublicKey
  billRaw: bigint
  reference?: PublicKey
  memoText: string
  fetchQuote: (maxAccounts: number) => Promise<CheckoutQuote>
  /** Called before simulation. Throw to reject the quote, for example if its price is bad. */
  checkQuote?: (quote: CheckoutQuote) => void
}): Promise<{
  transaction: VersionedTransaction
  quote: CheckoutQuote
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
}> {
  let failure = new Error('No swap route fits in one transaction. Try another token.')
  for (const maxAccounts of [64, 40, 28]) {
    const quote = await params.fetchQuote(maxAccounts)
    params.checkQuote?.(quote)
    const { context, value: latestBlockhash } = await params.connection.getLatestBlockhashAndContext('confirmed')
    let transaction: VersionedTransaction
    try {
      transaction = assembleCheckout({ ...params, quote, blockhash: latestBlockhash.blockhash })
    } catch (err) {
      if (err instanceof CheckoutTooLargeError) continue
      throw err
    }
    const { value } = await params.connection.simulateTransaction(transaction, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    if (!value.err) return { transaction, quote, latestBlockhash, minContextSlot: context.slot }
    failure = new Error(explainFailure(value.logs))
  }
  throw failure
}
