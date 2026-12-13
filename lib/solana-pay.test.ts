import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildSokoPayQrUri,
  DEMO_MERCHANT_VAULT,
  MAINNET_USDC_MINT,
  parseScannedPayload,
  SKR_TOKEN_MINT,
  solscanTxUrl,
} from './solana-pay.ts'

test('builds and round-trip parses a spec-compliant Solana Pay USDC + KES + reference merchant QR URI', () => {
  const refKey = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
  const uri = buildSokoPayQrUri({
    recipient: DEMO_MERCHANT_VAULT,
    amountUsdc: 19.21,
    amountFiat: 2500,
    fiatCode: 'kes',
    label: 'Nairobi Java POS',
    note: 'Coffee',
    splToken: MAINNET_USDC_MINT,
    reference: refKey,
  })

  assert.ok(uri.includes(`spl-token=${MAINNET_USDC_MINT}`))
  assert.ok(uri.includes(`reference=${refKey}`))
  assert.ok(uri.includes('amount=19.210000'))
  assert.ok(!uri.includes('+'), 'Solana Pay URI must use RFC 3986 %20 encoding, never +')
  const parsed = parseScannedPayload(uri)
  assert.equal(parsed.kind, 'solana_pay')
  assert.equal(parsed.recipient, DEMO_MERCHANT_VAULT)
  assert.equal(parsed.reference, refKey)
  assert.equal(parsed.fiatCode, 'KES')
  assert.equal(parsed.amountFiat, 2500)
  assert.equal(parsed.amountUsdc, 19.21)
  assert.equal(parsed.label, 'Nairobi Java POS')
  assert.equal(parsed.mint, MAINNET_USDC_MINT)
  assert.ok(parsed.memo?.includes('SOKOPAY|KES:2500|Coffee'))
})

test('preserves multi-word merchant labels and non-default fiat amounts (NGN 15000) across sokopay:// deep links without space truncation', () => {
  const refKey = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
  const uri = buildSokoPayQrUri({
    recipient: DEMO_MERCHANT_VAULT,
    amountUsdc: 9.68,
    amountFiat: 15000,
    fiatCode: 'NGN',
    label: 'Lagos Victoria Island Cafe',
    note: 'Espresso & Pastry',
    splToken: MAINNET_USDC_MINT,
    reference: refKey,
  })
  // Test both percent-encoded deep link AND legacy literal-space decoded deep link
  const deepLink = `sokopay://scan?payload=${encodeURIComponent(uri)}`
  const parsed = parseScannedPayload(deepLink)
  assert.equal(parsed.kind, 'solana_pay')
  assert.equal(parsed.label, 'Lagos Victoria Island Cafe')
  assert.equal(parsed.fiatCode, 'NGN')
  assert.equal(parsed.amountFiat, 15000)
  assert.equal(parsed.reference, refKey)
  assert.equal(parsed.extractedFromShare, true)

  const legacyWithSpaces = `solana:${DEMO_MERCHANT_VAULT}?amount=9.68&spl-token=${MAINNET_USDC_MINT}&label=Nairobi Java POS&memo=SOKOPAY|NGN:15000|Coffee&fiat=NGN&fiatAmount=15000`
  const parsedLegacy = parseScannedPayload(legacyWithSpaces)
  assert.equal(parsedLegacy.label, 'Nairobi Java POS')
  assert.equal(parsedLegacy.fiatCode, 'NGN')
  assert.equal(parsedLegacy.amountFiat, 15000)
})

test('parses percent-encoded sokopay://scan?payload= Hermes Android Share-Sheet URLs cleanly', () => {
  const shared =
    'sokopay://scan?payload=https%3A%2F%2Fdexscreener.com%2Fsolana%2FJUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
  const parsed = parseScannedPayload(shared)
  assert.equal(parsed.kind, 'token_mint')
  assert.equal(parsed.mint, 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
  assert.equal(parsed.extractedFromShare, true)
})

test('parses raw SPL mint addresses and shared Pump.fun / DexScreener URLs from Android Share-Sheet', () => {
  const rawMint = parseScannedPayload(SKR_TOKEN_MINT)
  assert.equal(rawMint.kind, 'token_mint')
  assert.equal(rawMint.mint, SKR_TOKEN_MINT)

  const dexUrl = parseScannedPayload(
    'https://dexscreener.com/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  )
  assert.equal(dexUrl.kind, 'token_mint')
  assert.equal(dexUrl.mint, 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
  assert.equal(dexUrl.extractedFromShare, true)

  const whatsappMsg = parseScannedPayload(
    'Bro check this coin before buying: DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 🚀',
  )
  assert.equal(whatsappMsg.kind, 'token_mint')
  assert.equal(whatsappMsg.mint, 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')
  assert.equal(whatsappMsg.extractedFromShare, true)
})

test('rejects invalid QR strings cleanly', () => {
  assert.equal(parseScannedPayload('https://phishing.example.com').kind, 'invalid')
  assert.equal(parseScannedPayload('solana:not-a-pubkey?amount=1').kind, 'invalid')
})

test('formats Solscan explorer URLs by cluster', () => {
  assert.equal(solscanTxUrl('abc123', 'solana:devnet'), 'https://solscan.io/tx/abc123?cluster=devnet')
  assert.equal(solscanTxUrl('abc123', 'solana:mainnet'), 'https://solscan.io/tx/abc123')
})
