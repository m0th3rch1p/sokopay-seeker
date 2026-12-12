import React, { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Haptics from 'expo-haptics'
import * as WebBrowser from 'expo-web-browser'
import { useLocalSearchParams } from 'expo-router'
import { PublicKey } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import Snackbar from 'react-native-snackbar'
import { useAuth } from '@/components/auth/auth-provider'
import { useCluster } from '@/components/cluster/cluster-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import {
  fetchFxRates,
  fetchTokenAudit,
  FiatCode,
  PRESET_SOLANA_TOKENS,
  TokenAuditResponse,
} from '@/lib/sokopay-api'
import {
  buildOnchainAuditStampTransaction,
  buildSokoPayQrUri,
  buildSokoPayTransaction,
  ParsedSokoQr,
  parseScannedPayload,
  solscanTxUrl,
} from '@/lib/solana-pay'
import { appendReceipt } from '@/lib/receipt-ledger'
import { ellipsify } from '@/utils/ellipsify'

const DEMO_MERCHANT_PUBKEY = '11111111111111111111111111111111'

function fmtMoney(val: number | null, prefix = '$'): string {
  if (val === null || !Number.isFinite(val)) return 'n/a'
  if (val >= 1_000_000_000) return `${prefix}${(val / 1_000_000_000).toFixed(2)}B`
  if (val >= 1_000_000) return `${prefix}${(val / 1_000_000).toFixed(2)}M`
  if (val >= 1_000) return `${prefix}${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
  if (val >= 0.01) return `${prefix}${val.toFixed(4)}`
  return `${prefix}${val.toPrecision(4)}`
}

export default function ScanScreen() {
  const params = useLocalSearchParams<{ payload?: string; mint?: string }>()
  const { account, connection, signAndSendTransactions } = useMobileWallet()
  const { signIn } = useAuth()
  const { selectedCluster } = useCluster()
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()

  const [fiat, setFiat] = useState<FiatCode>('KES')
  const [inputText, setInputText] = useState('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
  const [amountFiatText, setAmountFiatText] = useState('2500')
  const [parsedQr, setParsedQr] = useState<ParsedSokoQr | null>(null)
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [solPriceFiat, setSolPriceFiat] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [txBusy, setTxBusy] = useState(false)
  const [lastTxSig, setLastTxSig] = useState<string | null>(null)

  const amountFiatNum = useMemo(() => {
    const n = Number(amountFiatText.replace(/,/g, '').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  }, [amountFiatText])

  async function runAudit(rawPayload: string, overrideFiatAmount?: number | null, overrideFiat?: FiatCode) {
    const parsed = parseScannedPayload(rawPayload)
    setParsedQr(parsed)
    setErrorMsg(null)
    setLastTxSig(null)

    if (parsed.kind === 'invalid' || !parsed.mint) {
      setAudit(null)
      setErrorMsg('Enter a valid Solana token mint address or scan a SokoPay / Solana Pay QR code.')
      return
    }

    const activeFiat = (overrideFiat || (parsed.fiatCode as FiatCode) || fiat) as FiatCode
    const activeAmt = overrideFiatAmount !== undefined ? overrideFiatAmount : (parsed.amountFiat ?? amountFiatNum)
    if (parsed.amountFiat) {
      setAmountFiatText(String(parsed.amountFiat))
    }

    setLoading(true)
    try {
      const [auditRes, fxRes] = await Promise.all([
        fetchTokenAudit({
          mint: parsed.mint,
          fiat: activeFiat,
          amountFiat: activeAmt,
        }),
        fetchFxRates(activeFiat).catch(() => null),
      ])
      setAudit(auditRes)
      if (fxRes?.solFiat) setSolPriceFiat(fxRes.solFiat)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reach CoinGecko proxy')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (params.payload) {
      setInputText(String(params.payload))
      void runAudit(String(params.payload))
    } else if (params.mint) {
      setInputText(String(params.mint))
      void runAudit(String(params.mint))
    } else {
      void runAudit(inputText)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.payload, params.mint])

  async function handleOpenScanner() {
    if (!cameraPermission?.granted) {
      const perm = await requestCameraPermission()
      if (!perm.granted) {
        Snackbar.show({ text: 'Camera permission required to scan QR codes', duration: Snackbar.LENGTH_SHORT })
        return
      }
    }
    setScannerOpen(true)
  }

  function handleBarcodeScanned(data: string) {
    setScannerOpen(false)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    setInputText(data)
    void runAudit(data)
  }

  function handleSimulateMerchantQr() {
    const recipient = account?.address?.toBase58() || DEMO_MERCHANT_PUBKEY
    const estSol = solPriceFiat && solPriceFiat > 0 ? Math.max(0.001, 2500 / solPriceFiat) : 0.01
    const uri = buildSokoPayQrUri({
      recipient,
      amountSol: Number(estSol.toFixed(4)),
      amountFiat: 2500,
      fiatCode: fiat,
      label: 'Nairobi Java POS',
      note: 'Coffee+Wifi',
      tokenMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    })
    setInputText(uri)
    void runAudit(uri, 2500, fiat)
  }

  async function ensureConnectedAccount(): Promise<PublicKey | null> {
    if (account?.address) return account.address
    try {
      const signed = await signIn()
      const addr = (signed as unknown as { account?: { address?: PublicKey | string } })?.account?.address
      if (addr instanceof PublicKey) return addr
      if (typeof addr === 'string') return new PublicKey(addr)
      return account?.address ?? null
    } catch {
      Snackbar.show({ text: 'Connect a Solana wallet via MWA to sign', duration: Snackbar.LENGTH_SHORT })
      return null
    }
  }

  async function handlePayMerchantMwa() {
    if (!audit || txBusy) return
    const payer = await ensureConnectedAccount()
    if (!payer) return

    setTxBusy(true)
    try {
      const recipientKey = new PublicKey(parsedQr?.recipient || payer.toBase58())
      // Keep devnet demo transfer small (capped at 0.01 SOL on devnet so Fake Wallet never runs dry)
      const isDevnet = selectedCluster.id.includes('devnet')
      const rawSol =
        parsedQr?.amountSol ??
        (audit.paymentQuote && solPriceFiat ? audit.paymentQuote.amountFiat / solPriceFiat : 0.005)
      const transferSol = isDevnet ? Math.min(rawSol, 0.005) : rawSol
      const memo = `SOKOPAY|PAY|${audit.fiatCode}:${audit.paymentQuote?.amountFiat ?? 0}|${audit.symbol}|${audit.verdict}:${audit.score}`

      const { transaction, latestBlockhash, minContextSlot } = await buildSokoPayTransaction({
        connection,
        payer,
        recipient: recipientKey,
        amountSol: transferSol,
        memoText: memo,
      })

      const signature = await signAndSendTransactions(transaction, minContextSlot)
      await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)

      await appendReceipt({
        kind: 'payment',
        signature,
        clusterId: selectedCluster.id,
        fiatCode: audit.fiatCode,
        amountFiat: audit.paymentQuote?.amountFiat ?? amountFiatNum,
        amountSol: transferSol,
        tokenSymbol: audit.symbol,
        tokenMint: audit.mint,
        verdict: audit.verdict,
        score: audit.score,
        recipient: recipientKey.toBase58(),
        label: parsedQr?.label || 'SokoPay Merchant',
        memo,
      })

      setLastTxSig(signature)
      Snackbar.show({
        text: `Settled on Solana! Sig: ${ellipsify(signature, 6)}`,
        duration: Snackbar.LENGTH_LONG,
      })
    } catch (err) {
      Snackbar.show({
        text: err instanceof Error ? err.message : 'Transaction failed or rejected',
        duration: Snackbar.LENGTH_LONG,
      })
    } finally {
      setTxBusy(false)
    }
  }

  async function handleStampAuditOnchain() {
    if (!audit || txBusy) return
    const payer = await ensureConnectedAccount()
    if (!payer) return

    setTxBusy(true)
    try {
      const memo = `SOKOPAY|AUDIT|${audit.symbol}|${audit.verdict}:${audit.score}|LIQ:$${Math.round(audit.liquidityUsd ?? 0)}|CG`
      const { transaction, latestBlockhash, minContextSlot } = await buildOnchainAuditStampTransaction({
        connection,
        payer,
        memoText: memo,
      })
      const signature = await signAndSendTransactions(transaction, minContextSlot)
      await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)

      await appendReceipt({
        kind: 'audit_stamp',
        signature,
        clusterId: selectedCluster.id,
        fiatCode: audit.fiatCode,
        amountFiat: audit.paymentQuote?.amountFiat ?? null,
        amountSol: 0,
        tokenSymbol: audit.symbol,
        tokenMint: audit.mint,
        verdict: audit.verdict,
        score: audit.score,
        label: `${audit.symbol} Safety Stamp`,
        memo,
      })

      setLastTxSig(signature)
      Snackbar.show({
        text: `Audit verdict stamped on-chain: ${ellipsify(signature, 6)}`,
        duration: Snackbar.LENGTH_LONG,
      })
    } catch (err) {
      Snackbar.show({
        text: err instanceof Error ? err.message : 'Audit stamp failed or cancelled',
        duration: Snackbar.LENGTH_LONG,
      })
    } finally {
      setTxBusy(false)
    }
  }

  const verdictStyle =
    audit?.verdict === 'SAFE'
      ? { bg: '#064E3B', border: '#10B981', text: '#6EE7B7' }
      : audit?.verdict === 'CAUTION'
        ? { bg: '#451A03', border: '#F59E0B', text: '#FCD34D' }
        : { bg: '#4C0519', border: '#F43F5E', text: '#FDA4AF' }

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brand}>SokoPay Shield</Text>
            <Text style={styles.sub}>
              {selectedCluster.name} • {account ? ellipsify(account.address.toBase58(), 4) : 'Wallet not connected'}
            </Text>
          </View>
          <Pressable style={styles.scanBtn} onPress={() => void handleOpenScanner()}>
            <Text style={styles.scanBtnText}>📷 Scan QR</Text>
          </Pressable>
        </View>

        {/* Currency + Amount Row */}
        <View style={styles.card}>
          <Text style={styles.label}>Payment Amount ({fiat}) — for real-time slippage & FX quote</Text>
          <View style={styles.amountRow}>
            <View style={styles.fiatRow}>
              {(['KES', 'USD', 'NGN', 'UGX'] as FiatCode[]).map((c) => (
                <Pressable
                  key={c}
                  style={[styles.chip, fiat === c && styles.chipActive]}
                  onPress={() => {
                    setFiat(c)
                    void runAudit(inputText, amountFiatNum, c)
                  }}
                >
                  <Text style={[styles.chipText, fiat === c && styles.chipTextActive]}>{c}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.amountInput}
              keyboardType="numeric"
              value={amountFiatText}
              onChangeText={setAmountFiatText}
              placeholder="2500"
              placeholderTextColor="#64748B"
            />
          </View>

          <Text style={[styles.label, { marginTop: 10 }]}>Token Mint or Solana Pay Merchant QR</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.mintInput}
              value={inputText}
              onChangeText={setInputText}
              placeholder="Paste SPL mint or solana:... QR"
              placeholderTextColor="#64748B"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Pressable style={styles.goBtn} onPress={() => void runAudit(inputText)}>
              <Text style={styles.goBtnText}>Check</Text>
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
            {PRESET_SOLANA_TOKENS.map((t) => (
              <Pressable
                key={t.mint}
                style={styles.presetChip}
                onPress={() => {
                  setInputText(t.mint)
                  void runAudit(t.mint)
                }}
              >
                <Text style={styles.presetText}>{t.label}</Text>
              </Pressable>
            ))}
            <Pressable style={[styles.presetChip, styles.simChip]} onPress={handleSimulateMerchantQr}>
              <Text style={styles.simText}>⚡ Demo KES 2,500 QR</Text>
            </Pressable>
          </ScrollView>
        </View>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color="#10B981" size="large" />
            <Text style={styles.loadingText}>Auditing live liquidity, holders & CoinGecko security...</Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {audit && !loading ? (
          <View style={styles.card}>
            {/* Verdict Banner */}
            <View style={[styles.verdictBanner, { backgroundColor: verdictStyle.bg, borderColor: verdictStyle.border }]}>
              <View style={styles.verdictTop}>
                <View>
                  <Text style={styles.tokenTitle}>
                    {audit.symbol} <Text style={styles.tokenName}>• {audit.name}</Text>
                  </Text>
                  <Text style={styles.tokenPrice}>
                    {audit.priceFiat !== null ? `${audit.fiatCode} ${audit.priceFiat.toLocaleString()}` : 'n/a'} (
                    {fmtMoney(audit.priceUsd)})
                  </Text>
                </View>
                <View style={[styles.scoreBadge, { borderColor: verdictStyle.border }]}>
                  <Text style={[styles.verdictLabel, { color: verdictStyle.text }]}>{audit.verdict}</Text>
                  <Text style={styles.scoreVal}>{audit.score}/100</Text>
                </View>
              </View>
              <Text style={styles.verdictSummary}>{audit.summary}</Text>
            </View>

            {/* Merchant Bill Conversion Box */}
            {audit.paymentQuote ? (
              <View style={styles.quoteBox}>
                <Text style={styles.quoteHeader}>
                  {parsedQr?.kind === 'solana_pay'
                    ? `Merchant Bill: ${parsedQr.label || 'SokoPay Merchant'}`
                    : 'Live Fiat Settlement Conversion'}
                </Text>
                <Text style={styles.quoteBig}>
                  {audit.fiatCode} {audit.paymentQuote.amountFiat.toLocaleString()} ≈ ${audit.paymentQuote.amountUsd.toFixed(2)}{' '}
                  USD
                </Text>
                <Text style={styles.quoteSub}>
                  Equivalent: {audit.paymentQuote.tokenAmountRequired ?? 'n/a'} {audit.symbol} • Est. Swap Slippage:{' '}
                  {audit.paymentQuote.estimatedSlippagePct !== null
                    ? `${audit.paymentQuote.estimatedSlippagePct.toFixed(2)}%`
                    : 'n/a'}
                </Text>
              </View>
            ) : null}

            {/* Key Metrics Grid */}
            <View style={styles.grid}>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>DEX Liquidity</Text>
                <Text style={styles.statValue}>{fmtMoney(audit.liquidityUsd)}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>24h Volume</Text>
                <Text style={styles.statValue}>{fmtMoney(audit.volume24hUsd)}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>Top-10 Holders</Text>
                <Text style={styles.statValue}>
                  {audit.top10HolderPct !== null ? `${audit.top10HolderPct.toFixed(1)}%` : 'n/a'}
                </Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>GT Score</Text>
                <Text style={styles.statValue}>{audit.gtScore !== null ? `${audit.gtScore.toFixed(0)}/100` : 'n/a'}</Text>
              </View>
            </View>

            {/* Safety Checks List */}
            <View style={styles.checksList}>
              {audit.checks.map((c) => {
                const icon = c.status === 'PASS' ? '✅' : c.status === 'WARN' ? '⚠️' : c.status === 'FAIL' ? '🚨' : '➖'
                return (
                  <View key={c.id} style={styles.checkRow}>
                    <Text style={styles.checkIcon}>{icon}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.checkLabel}>{c.label}</Text>
                      <Text style={styles.checkDetail}>{c.detail}</Text>
                    </View>
                  </View>
                )
              })}
            </View>

            {/* Real MWA Action Buttons */}
            <View style={styles.actionStack}>
              {parsedQr?.kind === 'solana_pay' ? (
                <Pressable
                  style={[
                    styles.payBtn,
                    audit.verdict === 'DANGER' && styles.dangerBtn,
                    txBusy && styles.btnDisabled,
                  ]}
                  disabled={txBusy}
                  onPress={() => void handlePayMerchantMwa()}
                >
                  <Text style={styles.payBtnText}>
                    {txBusy
                      ? 'Awaiting MWA Signature...'
                      : audit.verdict === 'DANGER'
                        ? '⚠️ High Risk — Pay Anyway (MWA)'
                        : `Pay ${audit.fiatCode} ${audit.paymentQuote?.amountFiat.toLocaleString() ?? ''} via MWA`}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                style={[styles.stampBtn, txBusy && styles.btnDisabled]}
                disabled={txBusy}
                onPress={() => void handleStampAuditOnchain()}
              >
                <Text style={styles.stampBtnText}>
                  {txBusy ? 'Signing...' : 'Stamp Verified Audit On-Chain (Solana Memo • MWA)'}
                </Text>
              </Pressable>
            </View>

            {lastTxSig ? (
              <Pressable
                style={styles.txSuccess}
                onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(lastTxSig, selectedCluster.id))}
              >
                <Text style={styles.txSuccessTitle}>Confirmed On-Chain ✓</Text>
                <Text style={styles.txSuccessLink}>View on Solscan: {ellipsify(lastTxSig, 10)} ↗</Text>
              </Pressable>
            ) : null}

            <CoinGeckoAttribution mode={audit.mode} endpointsCount={audit.endpointsUsed.length} />
          </View>
        ) : null}
      </ScrollView>

      {/* Native Android Camera QR Modal */}
      <Modal visible={scannerOpen} animationType="slide" onRequestClose={() => setScannerOpen(false)}>
        <View style={styles.camRoot}>
          <CameraView
            style={StyleSheet.absoluteFillObject}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(res) => {
              if (res.data) handleBarcodeScanned(res.data)
            }}
          />
          <SafeAreaView style={styles.camOverlay}>
            <View style={styles.camTop}>
              <Text style={styles.camTitle}>Scan SokoPay Merchant QR or Token Mint</Text>
              <Pressable style={styles.camClose} onPress={() => setScannerOpen(false)}>
                <Text style={styles.camCloseText}>Close</Text>
              </Pressable>
            </View>
            <View style={styles.reticle} />
            <Text style={styles.camHint}>Point camera at any Solana Pay QR or SPL token QR code</Text>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0D14' },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  sub: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  scanBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  scanBtnText: { color: '#052E16', fontWeight: '900', fontSize: 13 },
  card: {
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  label: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  amountRow: { gap: 8 },
  fiatRow: { flexDirection: 'row', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  chipActive: { backgroundColor: '#10B981' },
  chipText: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: '#052E16' },
  amountInput: {
    backgroundColor: '#0B0F1A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    color: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '700',
  },
  inputRow: { flexDirection: 'row', gap: 8 },
  mintInput: {
    flex: 1,
    backgroundColor: '#0B0F1A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    color: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  goBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  goBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  presetRow: { gap: 8, paddingTop: 4 },
  presetChip: {
    backgroundColor: '#1B2338',
    borderColor: '#334155',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  presetText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  simChip: { backgroundColor: '#1E1B4B', borderColor: '#6366F1' },
  simText: { color: '#C7D2FE', fontSize: 12, fontWeight: '800' },
  loadingBox: { alignItems: 'center', padding: 28, gap: 10 },
  loadingText: { color: '#94A3B8', fontSize: 13 },
  errorBox: {
    backgroundColor: '#450A0A',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: { color: '#FECACA', fontSize: 13 },
  verdictBanner: {
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 14,
    gap: 8,
  },
  verdictTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  tokenTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  tokenName: { color: '#CBD5E1', fontSize: 13, fontWeight: '500' },
  tokenPrice: { color: '#F8FAFC', fontSize: 14, fontWeight: '700', marginTop: 2 },
  scoreBadge: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  verdictLabel: { fontSize: 12, fontWeight: '900', letterSpacing: 0.6 },
  scoreVal: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  verdictSummary: { color: '#E2E8F0', fontSize: 12.5, lineHeight: 18 },
  quoteBox: {
    backgroundColor: '#0F172A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 3,
  },
  quoteHeader: { color: '#38BDF8', fontSize: 11.5, fontWeight: '800', textTransform: 'uppercase' },
  quoteBig: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  quoteSub: { color: '#94A3B8', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statCell: {
    width: '48.5%',
    backgroundColor: '#0B0F1A',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  statLabel: { color: '#64748B', fontSize: 11, fontWeight: '700' },
  statValue: { color: '#F8FAFC', fontSize: 15, fontWeight: '800', marginTop: 2 },
  checksList: { gap: 8, marginTop: 4 },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#0B0F1A',
    borderRadius: 10,
    padding: 10,
  },
  checkIcon: { fontSize: 14, marginTop: 1 },
  checkLabel: { color: '#E2E8F0', fontSize: 12.5, fontWeight: '700' },
  checkDetail: { color: '#94A3B8', fontSize: 11.5, marginTop: 2 },
  actionStack: { gap: 8, marginTop: 6 },
  payBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  dangerBtn: { backgroundColor: '#E11D48' },
  payBtnText: { color: '#052E16', fontWeight: '900', fontSize: 15 },
  stampBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  stampBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  btnDisabled: { opacity: 0.6 },
  txSuccess: {
    backgroundColor: '#052E16',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 2,
  },
  txSuccessTitle: { color: '#6EE7B7', fontWeight: '900', fontSize: 13 },
  txSuccessLink: { color: '#A7F3D0', fontSize: 12, textDecorationLine: 'underline' },
  camRoot: { flex: 1, backgroundColor: '#000' },
  camOverlay: { flex: 1, justifyContent: 'space-between', alignItems: 'center', padding: 20 },
  camTop: { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  camTitle: { color: '#FFF', fontWeight: '800', fontSize: 14, flex: 1 },
  camClose: { backgroundColor: 'rgba(15,23,42,0.85)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  camCloseText: { color: '#FFF', fontWeight: '700' },
  reticle: {
    width: 240,
    height: 240,
    borderWidth: 3,
    borderColor: '#10B981',
    borderRadius: 20,
    backgroundColor: 'transparent',
  },
  camHint: { color: '#E2E8F0', backgroundColor: 'rgba(0,0,0,0.65)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, fontSize: 12 },
})
