import { PublicKey, type Connection, type ParsedTransactionWithMeta } from '@solana/web3.js'
import { type Bill, usdcMintFor } from './bill.ts'

/** How much of the bill's currency this transaction actually delivered to the merchant. */
export function receivedRaw(
  tx: ParsedTransactionWithMeta,
  expected: { recipient: string; currency: Bill['currency']; isDevnet: boolean },
): bigint {
  const meta = tx.meta
  if (!meta || meta.err) return 0n
  let delta: bigint
  if (expected.currency === 'SOL') {
    const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toString() === expected.recipient)
    if (index < 0) return 0n
    delta = BigInt(meta.postBalances[index]) - BigInt(meta.preBalances[index])
  } else {
    const mint = usdcMintFor(expected.isDevnet)
    const total = (balances: typeof meta.postTokenBalances) =>
      (balances ?? [])
        .filter((b) => b.owner === expected.recipient && b.mint === mint)
        .reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n)
    delta = total(meta.postTokenBalances) - total(meta.preTokenBalances)
  }
  return delta > 0n ? delta : 0n
}

export interface PaymentStatus {
  status: 'waiting' | 'partial' | 'paid'
  received: bigint
  signature: string | null
}

/**
 * Looks up every transaction tagged with the bill's reference key and adds up what the merchant received.
 * A matching reference proves nothing by itself: anyone can attach it to any transaction.
 * `seen` caches checked signatures between polls.
 */
export async function checkPayment(params: {
  connections: Pick<Connection, 'getSignaturesForAddress' | 'getParsedTransaction'>[]
  reference: string
  recipient: string
  isDevnet: boolean
  bill: Pick<Bill, 'currency' | 'raw'>
  seen: Map<string, bigint>
}): Promise<PaymentStatus> {
  const { seen, bill } = params
  let lastError: unknown = new Error('No RPC available')
  for (const connection of params.connections) {
    try {
      const found = await connection.getSignaturesForAddress(
        new PublicKey(params.reference),
        { limit: 25 },
        'confirmed',
      )
      for (const { signature, err } of found) {
        if (seen.has(signature)) continue
        if (err) {
          seen.set(signature, 0n)
          continue
        }
        const tx = await connection.getParsedTransaction(signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        })
        if (tx) seen.set(signature, receivedRaw(tx, { ...params, currency: bill.currency }))
      }
      let received = 0n
      let signature: string | null = null
      for (const [sig, amount] of seen) {
        received += amount
        if (amount > 0n) signature = sig
      }
      return { status: received >= bill.raw ? 'paid' : received > 0n ? 'partial' : 'waiting', received, signature }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}
