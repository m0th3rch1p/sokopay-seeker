import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AddressLookupTableProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  type ParsedTransactionWithMeta,
} from '@solana/web3.js'
import { getAssociatedTokenAddressSync } from '@solana/spl-token'
import { assembleCheckout, CheckoutTooLargeError, type CheckoutQuote, prepareCheckout } from './atomic-checkout.ts'
import { buildTillQr, formatUnits, resolveBill, usdcMintFor } from './bill.ts'
import {
  confirmOrThrow,
  DEMO_MERCHANT_VAULT,
  DEVNET_USDC_MINT,
  MAINNET_USDC_MINT,
  parseScannedPayload,
} from './solana-pay.ts'
import { checkPayment, receivedRaw } from './verify-payment.ts'

const rates = { fiat: 'KES', fiatPerUsd: 130, solUsd: 50 }
const key = () => Keypair.generate().publicKey
const till = (isDevnet: boolean, over: object = {}) =>
  buildTillQr({
    recipient: DEMO_MERCHANT_VAULT,
    fiatAmount: 250,
    rates,
    isDevnet,
    label: 'Duka',
    reference: key().toBase58(),
    ...over,
  })
const pay = (query: string, isDevnet = false, typedFiatAmount?: number) =>
  resolveBill(parseScannedPayload(`solana:${DEMO_MERCHANT_VAULT}?${query}`), { isDevnet, rates, typedFiatAmount })

test('a till QR and the bill read from it ask for the same amount, rounded up', () => {
  const mainnet = resolveBill(parseScannedPayload(till(false) as string), { isDevnet: false, rates })
  assert.ok(mainnet.ok)
  assert.equal(mainnet.bill.currency, 'USDC')
  assert.equal(mainnet.bill.raw, 1_930_000n) // 250 / 130 = 1.923 -> 1.93
  assert.equal(mainnet.bill.fiatAmount, 250)
  assert.equal(mainnet.bill.fiatMismatch, false)

  const devnet = resolveBill(parseScannedPayload(till(true) as string), { isDevnet: true, rates })
  assert.ok(devnet.ok)
  assert.equal(devnet.bill.currency, 'SOL')
  assert.equal(devnet.bill.raw, 38_462_000n) // 1.923 / 50
})

test('a till shows no QR without a live rate or an amount', () => {
  assert.equal(till(false, { rates: { ...rates, fiatPerUsd: null } }), null)
  assert.equal(till(true, { rates: { ...rates, solUsd: null } }), null)
  assert.equal(till(false, { fiatAmount: 0 }), null)
})

test('a devnet test bill cannot be paid with real SOL', () => {
  const result = resolveBill(parseScannedPayload(till(true) as string), { isDevnet: false, rates })
  assert.ok(!result.ok && /Switch to Devnet/.test(result.reason))
})

test('the QR amount is what gets paid, and a label that disagrees is flagged', () => {
  const result = pay(`amount=50&spl-token=${MAINNET_USDC_MINT}&fiat=KES&fiatAmount=250`)
  assert.ok(result.ok)
  assert.equal(result.bill.raw, 50_000_000n)
  assert.equal(result.bill.fiatMismatch, true)
})

test('a bill with no token is SOL, and one with no amount uses only what the payer typed', () => {
  const sol = pay('amount=0.1')
  assert.ok(sol.ok && sol.bill.currency === 'SOL' && sol.bill.raw === 100_000_000n)
  const blank = pay(`spl-token=${MAINNET_USDC_MINT}`)
  assert.ok(!blank.ok && /no amount/.test(blank.reason))
  const typed = pay(`spl-token=${MAINNET_USDC_MINT}`, false, 130)
  assert.ok(typed.ok && typed.bill.raw === 1_000_000n)
})

test('wrong-network, unknown and malformed bills are refused', () => {
  const devUsdc = pay(`amount=1&spl-token=${DEVNET_USDC_MINT}`)
  assert.ok(!devUsdc.ok && /Switch to Devnet/.test(devUsdc.reason))
  const other = pay('amount=1&spl-token=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
  assert.ok(!other.ok && /cannot pay yet/.test(other.reason))
  for (const query of ['amount=1&spl-token=not-a-mint', 'amount=abc', 'amount=-1', 'amount=0']) {
    assert.equal(parseScannedPayload(`solana:${DEMO_MERCHANT_VAULT}?${query}`).kind, 'invalid', query)
  }
})

test('formats received amounts without hiding a shortfall', () => {
  assert.equal(formatUnits(1_930_000n, 'USDC'), '1.93 USDC')
  assert.equal(formatUnits(1_929_999n, 'USDC'), '1.929999 USDC')
  assert.equal(formatUnits(38_462_000n, 'SOL'), '0.038462 SOL')
})

// ---- what the till accepts as paid

const shop = DEMO_MERCHANT_VAULT
const balance = (owner: string, mint: string, amount: string) => ({ owner, mint, uiTokenAmount: { amount } })
const tokenTx = (pre: object[], post: object[], err: unknown = null) =>
  ({ meta: { err, preTokenBalances: pre, postTokenBalances: post } }) as unknown as ParsedTransactionWithMeta
const usdcBill = { recipient: shop, currency: 'USDC' as const, isDevnet: false }

test('counts only the USDC that reached the shop', () => {
  const usdc = usdcMintFor(false)
  assert.equal(receivedRaw(tokenTx([balance(shop, usdc, '5')], [balance(shop, usdc, '1930005')]), usdcBill), 1_930_000n)
  assert.equal(receivedRaw(tokenTx([], [balance(shop, usdc, '1930000')]), usdcBill), 1_930_000n, 'new token account')
  assert.equal(
    receivedRaw(tokenTx([], [balance(key().toBase58(), usdc, '1930000')]), usdcBill),
    0n,
    'someone else paid',
  )
  assert.equal(receivedRaw(tokenTx([], [balance(shop, DEVNET_USDC_MINT, '1930000')]), usdcBill), 0n, 'another token')
  assert.equal(
    receivedRaw(tokenTx([], [balance(shop, usdc, '1930000')], { InstructionError: [] }), usdcBill),
    0n,
    'failed',
  )
})

test('a transaction that only mentions the reference does not mark the bill paid', async () => {
  const usdc = usdcMintFor(false)
  const txs: Record<string, ParsedTransactionWithMeta | null> = {
    spoof: tokenTx([], []),
    half: tokenTx([], [balance(shop, usdc, '1000000')]),
    rest: null,
  }
  let failing = true
  const connection = {
    getSignaturesForAddress: async () => Object.keys(txs).map((signature) => ({ signature, err: null })),
    getParsedTransaction: async (signature: string) => txs[signature],
  } as never
  const broken = {
    getSignaturesForAddress: async () => {
      if (failing) throw new Error('rate limited')
      return []
    },
  } as never
  const check = (connections: never[]) =>
    checkPayment({
      connections,
      reference: key().toBase58(),
      recipient: shop,
      isDevnet: false,
      bill: { currency: 'USDC', raw: 1_930_000n },
      seen,
    })
  const seen = new Map<string, bigint>()

  const partial = await check([broken, connection])
  assert.deepEqual([partial.status, partial.received, partial.signature], ['partial', 1_000_000n, 'half'])
  assert.equal(seen.has('rest'), false, 'a transaction the RPC has not indexed yet is retried')

  txs.rest = tokenTx([balance(shop, usdc, '1000000')], [balance(shop, usdc, '1930000')])
  const paid = await check([connection])
  assert.deepEqual([paid.status, paid.received], ['paid', 1_930_000n])
  await assert.rejects(check([broken]), /rate limited/)
  failing = false
})

test('a transaction that landed but failed is an error, not a payment', async () => {
  const connection = (err: unknown) => ({ confirmTransaction: async () => ({ value: { err } }) }) as never
  const blockhash = { blockhash: 'x', lastValidBlockHeight: 1 }
  await confirmOrThrow(connection(null), 'sig', blockhash)
  await assert.rejects(confirmOrThrow(connection({ InstructionError: [2, 'x'] }), 'sig', blockhash), /nothing was paid/)
})

// ---- one-transaction checkout

const payer = key()
const instruction = (accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]) => ({
  programId: AddressLookupTableProgram.programId.toBase58(),
  accounts,
  data: btoa('swap'),
})
const signer = { pubkey: payer.toBase58(), isSigner: true, isWritable: true }
const quote = (over: Partial<CheckoutQuote> = {}, extra: (typeof signer)[] = []): CheckoutQuote => ({
  inAmount: '230000000',
  outAmount: '1960000',
  minOutAmount: '1940000',
  slippageBps: 100,
  route: ['Raydium'],
  build: {
    setupInstructions: [],
    swapInstruction: instruction([signer, ...extra]),
    cleanupInstruction: null,
    otherInstructions: [],
    addressesByLookupTableAddress: {},
  },
  ...over,
})
const reference = key()
const base = {
  payer,
  merchant: new PublicKey(shop),
  billRaw: 1_930_000n,
  reference,
  memoText: 'SOKOPAY|KES:250|SKR>USDC',
}
const blockhash = SystemProgram.programId.toBase58()

test('pays the shop the exact bill, tagged with the reference, after the swap', () => {
  const tx = assembleCheckout({ ...base, quote: quote(), blockhash })
  const { staticAccountKeys: keys, compiledInstructions: ixs, header } = tx.message
  assert.equal(header.numRequiredSignatures, 1)
  const pay = ixs[ixs.length - 2]
  const shopAccount = getAssociatedTokenAddressSync(new PublicKey(MAINNET_USDC_MINT), new PublicKey(shop), true)
  assert.equal(pay.data[0], 12) // TransferChecked
  assert.equal(new DataView(pay.data.buffer, pay.data.byteOffset).getBigUint64(1, true), 1_930_000n)
  assert.equal(keys[pay.accountKeyIndexes[2]].toBase58(), shopAccount.toBase58())
  assert.equal(keys[pay.accountKeyIndexes[4]].toBase58(), reference.toBase58())
  const swapAt = ixs.findIndex((ix) => keys[ix.programIdIndex].equals(AddressLookupTableProgram.programId))
  assert.ok(swapAt >= 0 && swapAt < ixs.length - 2)
})

test('refuses quotes that fall short or need another signature', () => {
  assert.throws(
    () => assembleCheckout({ ...base, blockhash, quote: quote({ minOutAmount: '1929999' }) }),
    /does not cover the bill/,
  )
  const cosigned = quote({}, [{ pubkey: key().toBase58(), isSigner: true, isWritable: false }])
  assert.throws(() => assembleCheckout({ ...base, blockhash, quote: cosigned }), /another signature/)
})

test('falls back to a smaller route, and never offers the wallet a failing transaction', async () => {
  const huge = quote(
    {},
    Array.from({ length: 40 }, () => ({ pubkey: key().toBase58(), isSigner: false, isWritable: true })),
  )
  assert.throws(() => assembleCheckout({ ...base, blockhash, quote: huge }), CheckoutTooLargeError)
  const asked: number[] = []
  const prepare = (err: unknown, logs: string[] = []) =>
    prepareCheckout({
      ...base,
      connection: {
        getLatestBlockhashAndContext: async () => ({
          context: { slot: 7 },
          value: { blockhash, lastValidBlockHeight: 9 },
        }),
        simulateTransaction: async () => ({ value: { err, logs } }),
      } as never,
      fetchQuote: async (maxAccounts) => {
        asked.push(maxAccounts)
        return maxAccounts === 64 ? huge : quote()
      },
    })
  const ready = await prepare(null)
  assert.deepEqual(asked, [64, 40])
  assert.equal(ready.minContextSlot, 7)
  await assert.rejects(prepare({ InstructionError: [3, 'x'] }, ['Error: insufficient funds']), /does not have enough/)
})
