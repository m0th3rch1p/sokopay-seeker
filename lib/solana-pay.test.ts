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

test('builds and round-trip parses a spec-compliant Solana Pay USDC + KES merchant QR URI', () => {
  const uri = buildSokoPayQrUri({
    recipient: DEMO_MERCHANT_VAULT,
    amountUsdc: 19.21,
    amountFiat: 2500,
    fiatCode: 'kes',
    label: 'Nairobi Java POS',
    note: 'Coffee',
    splToken: MAINNET_USDC_MINT,
  })

  assert.ok(uri.includes(`spl-token=${MAINNET_USDC_MINT}`))
  assert.ok(uri.includes('amount=19.210000'))
  const parsed = parseScannedPayload(uri)
  assert.equal(parsed.kind, 'solana_pay')
  assert.equal(parsed.recipient, DEMO_MERCHANT_VAULT)
  assert.equal(parsed.fiatCode, 'KES')
  assert.equal(parsed.amountFiat, 2500)
  assert.equal(parsed.amountUsdc, 19.21)
  assert.equal(parsed.label, 'Nairobi Java POS')
  assert.equal(parsed.mint, MAINNET_USDC_MINT)
  assert.ok(parsed.memo?.includes('SOKOPAY|KES:2500|Coffee'))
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
