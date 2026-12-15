import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Haptics from 'expo-haptics'
import * as WebBrowser from 'expo-web-browser'
import Clipboard from '@react-native-clipboard/clipboard'
import { useLocalSearchParams } from 'expo-router'
import { Keypair, PublicKey, type VersionedTransaction } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import Snackbar from 'react-native-snackbar'
import { useCluster } from '@/components/cluster/cluster-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { SparklineChart } from '@/components/sparkline-chart'
import { prepareCheckout } from '@/lib/atomic-checkout'
import { Bill, buildTillQr, formatUnits, resolveBill, usdcMintFor } from '@/lib/bill'
import {
  fetchCheckoutQuote,
  fetchFxRates,
  fetchTokenAudit,
  fetchWalletPaymentRoutes,
  FIAT_CHOICES,
  FiatCode,
  isFiatCode,
  PaymentRouteCandidate,
  PRESET_SOLANA_TOKENS,
  SAMPLE_PUBLIC_WALLET,
  TokenAuditResponse,
  WalletRouteResponse,
} from '@/lib/sokopay-api'
import {
  buildOnchainAuditStampTransaction,
  buildSokoPaySplTransferTransaction,
  buildSokoPayTransaction,
  confirmOrThrow,
  DEMO_MERCHANT_VAULT,
  ensureDevnetGas,
  getSplTokenBalance,
  MAINNET_USDC_MINT,
  ParsedSokoQr,
  parseScannedPayload,
  solscanTxUrl,
} from '@/lib/solana-pay'
import { toBase58Str, toPubkey } from '@/lib/pubkey'
import { appendReceipt } from '@/lib/receipt-ledger'
import { ellipsify } from '@/utils/ellipsify'

/** Refuse a swap that costs more than this above the CoinGecko price */
const MAX_PRICE_PREMIUM = 0.05
const DEMO_BILL_KES = 250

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
  const { account, connect, connection, signAndSendTransactions } = useMobileWallet()
  const { selectedCluster } = useCluster()
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()

  const walletBase58 = toBase58Str(account?.address)
  const isDevnet = selectedCluster.id.includes('devnet')

  const [fiat, setFiat] = useState<FiatCode>('KES')
  const [inputText, setInputText] = useState('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
  const [amountFiatText, setAmountFiatText] = useState('250')
  const [parsedQr, setParsedQr] = useState<ParsedSokoQr | null>(null)
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [walletRoutes, setWalletRoutes] = useState<WalletRouteResponse | null>(null)
  const [usingPreviewWallet, setUsingPreviewWallet] = useState(false)
  const [selectedRouteMint, setSelectedRouteMint] = useState<string | null>(null)
  const [bill, setBill] = useState<Bill | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [txBusy, setTxBusy] = useState(false)
  const [txStatusText, setTxStatusText] = useState<string | null>(null)
  const [faucetPromptAddr, setFaucetPromptAddr] = useState<string | null>(null)
  const [lastTxSig, setLastTxSig] = useState<string | null>(null)
  const [connectingWallet, setConnectingWallet] = useState(false)

  const scanLockRef = useRef(false)
  const reqIdRef = useRef(0)

  const amountFiatNum = useMemo(() => {
    const n = Number(amountFiatText.replace(/,/g, '').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  }, [amountFiatText])

  // Read through a ref, so typing an amount or connecting a wallet never reloads the screen's first payload
  const latestRef = useRef({ amountFiatNum, fiat, walletBase58, isDevnet })
  const payloadRef = useRef('')
  useEffect(() => {
    latestRef.current = { amountFiatNum, fiat, walletBase58, isDevnet }
  }, [amountFiatNum, fiat, walletBase58, isDevnet])

  const executeInspection = useCallback(async (rawPayload: string, overrideFiat?: FiatCode) => {
    const latest = latestRef.current
    const reqId = ++reqIdRef.current
    const parsed = parseScannedPayload(rawPayload)
    payloadRef.current = rawPayload
    setParsedQr(parsed)
    setBill(null)
    setAudit(null)
    setWalletRoutes(null)
    setUsingPreviewWallet(false)
    setErrorMsg(null)
    setLastTxSig(null)
    setFaucetPromptAddr(null)

    if (parsed.kind === 'invalid' || !parsed.mint) {
      setErrorMsg(
        'Enter a Solana token mint, paste a DexScreener/Pump.fun link, or scan a SokoPay / Solana Pay merchant QR.',
      )
      return
    }

    const activeFiat = overrideFiat || (isFiatCode(parsed.fiatCode) ? parsed.fiatCode : latest.fiat)
    setFiat(activeFiat)
    setLoading(true)
    try {
      if (parsed.kind !== 'solana_pay') {
        const auditRes = await fetchTokenAudit({
          mint: parsed.mint,
          fiat: activeFiat,
          amountFiat: latest.amountFiatNum,
        })
        if (reqId === reqIdRef.current) setAudit(auditRes)
        return
      }

      const fx = await fetchFxRates(activeFiat)
      if (reqId !== reqIdRef.current) return
      const resolved = resolveBill(parsed, {
        isDevnet: latest.isDevnet,
        rates: fx,
        typedFiatAmount: latest.amountFiatNum,
      })
      if (!resolved.ok) {
        setErrorMsg(resolved.reason)
        return
      }
      setBill(resolved.bill)
      if (!resolved.bill.fiatAmount) return
      // A SOL bill on Mainnet is paid in SOL, so there is nothing to choose between
      if (resolved.bill.currency === 'SOL' && !latest.isDevnet) return

      const routesFor = (wallet: string) =>
        fetchWalletPaymentRoutes({ wallet, fiat: activeFiat, amountFiat: resolved.bill.fiatAmount as number })
      // CoinGecko indexes Mainnet only, so Devnet and empty wallets show a labelled sample instead
      let preview = latest.isDevnet || !latest.walletBase58
      let routes = await routesFor(preview ? SAMPLE_PUBLIC_WALLET : latest.walletBase58)
      if (!preview && routes.routes.length === 0) {
        preview = true
        routes = await routesFor(SAMPLE_PUBLIC_WALLET)
      }
      if (reqId !== reqIdRef.current) return
      setWalletRoutes(routes)
      setUsingPreviewWallet(preview)
      setSelectedRouteMint(routes.recommendedMint || routes.routes[0]?.mint || null)
    } catch (err) {
      if (reqId !== reqIdRef.current) return
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reach SokoPay CoinGecko proxy')
    } finally {
      if (reqId === reqIdRef.current) setLoading(false)
    }
  }, [])

  const initialTarget = params.payload
    ? String(params.payload)
    : params.mint
      ? String(params.mint)
      : 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'

  useEffect(() => {
    const timer = setTimeout(() => {
      setInputText(initialTarget)
      void executeInspection(initialTarget)
    }, 0)
    return () => clearTimeout(timer)
  }, [initialTarget, executeInspection])

  // A new wallet or network changes what can be paid, so check the current payload again
  useEffect(() => {
    const timer = setTimeout(() => {
      if (payloadRef.current) void executeInspection(payloadRef.current)
    }, 0)
    return () => clearTimeout(timer)
  }, [walletBase58, isDevnet, executeInspection])

  async function handleOpenScanner() {
    if (!cameraPermission?.granted) {
      const perm = await requestCameraPermission()
      if (!perm.granted) {
        Snackbar.show({ text: 'Camera permission required to scan QR codes', duration: Snackbar.LENGTH_SHORT })
        return
      }
    }
    scanLockRef.current = false
    setScannerOpen(true)
  }

  function handleBarcodeScanned(data: string) {
    if (scanLockRef.current) return
    scanLockRef.current = true
    setScannerOpen(false)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    setInputText(data)
    void executeInspection(data)
  }

  async function handleDemoBill() {
    try {
      const uri = buildTillQr({
        recipient: DEMO_MERCHANT_VAULT,
        fiatAmount: DEMO_BILL_KES,
        rates: await fetchFxRates('KES'),
        isDevnet: true,
        label: 'Demo Shop',
        note: 'Coffee',
        reference: Keypair.generate().publicKey.toBase58(),
      })
      if (!uri) throw new Error('Exchange rate unavailable. Try again in a moment.')
      setInputText(uri)
      void executeInspection(uri)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create the demo bill')
    }
  }

  async function handleConnectWalletOnly() {
    if (connectingWallet) return
    setConnectingWallet(true)
    try {
      await connect()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      Snackbar.show({ text: 'Solana wallet connected via MWA', duration: Snackbar.LENGTH_SHORT })
    } catch (err) {
      Snackbar.show({
        text: err instanceof Error ? err.message : 'Wallet connection cancelled',
        duration: Snackbar.LENGTH_SHORT,
      })
    } finally {
      setConnectingWallet(false)
    }
  }

  async function ensureGasReady(payer: PublicKey, minLamports?: number): Promise<boolean> {
    if (!isDevnet) return true
    setTxStatusText('Checking Devnet SOL balance...')
    const gas = await ensureDevnetGas(connection, payer, true, minLamports)
    if (gas.airdropped) {
      Snackbar.show({
        text: 'Auto-funded fresh Devnet wallet with 0.5 SOL',
        duration: Snackbar.LENGTH_SHORT,
      })
    }
    if (!gas.ok) {
      setFaucetPromptAddr(payer.toBase58())
      Snackbar.show({
        text: 'Not enough test SOL, and the airdrop is rate-limited. Use the faucet link below',
        duration: Snackbar.LENGTH_LONG,
      })
      return false
    }
    return true
  }

  async function handlePayMerchantMwa() {
    if (!account?.address || !parsedQr?.recipient || !bill || payBlocker || txBusy) return
    setTxBusy(true)
    setFaucetPromptAddr(null)
    try {
      const payer = toPubkey(account.address)
      const recipient = new PublicKey(parsedQr.recipient)
      const reference = parsedQr.reference ? new PublicKey(parsedQr.reference) : undefined
      const route = payRoute
      const isSwap = route !== null && route.mint !== MAINNET_USDC_MINT
      const paidWith = bill.currency === 'SOL' ? 'SOL' : isSwap ? route.symbol.slice(0, 10) : 'USDC'
      const memoText = `SOKOPAY|${bill.fiatCode}:${bill.fiatAmount ?? 0}|${paidWith}>${bill.currency}`

      // 0.002 SOL on top of the bill covers fees and account rent
      const needed = (bill.currency === 'SOL' ? Number(bill.raw) : 0) + 2_000_000
      if (!(await ensureGasReady(payer, needed))) return

      let built: {
        transaction: VersionedTransaction
        latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
        minContextSlot: number
      }
      if (bill.currency === 'SOL') {
        built = await buildSokoPayTransaction({
          connection,
          payer,
          recipient,
          amountSol: bill.amount,
          reference,
          memoText,
        })
      } else if (isSwap) {
        setTxStatusText(`Pricing ${paidWith} to USDC...`)
        built = await prepareCheckout({
          connection,
          payer,
          merchant: recipient,
          billRaw: bill.raw,
          reference,
          memoText,
          fetchQuote: (maxAccounts) =>
            fetchCheckoutQuote({ inputMint: route.mint, billRaw: bill.raw, taker: payer.toBase58(), maxAccounts }),
          checkQuote: (quote) => {
            if (route.decimals === null || route.priceUsd === null) {
              throw new Error(`CoinGecko has no price for ${paidWith}, so this payment can't be checked.`)
            }
            const costUsd = (Number(quote.inAmount) / 10 ** route.decimals) * route.priceUsd
            if (costUsd > bill.amount * (1 + MAX_PRICE_PREMIUM)) {
              const premium = Math.round((costUsd / bill.amount - 1) * 100)
              throw new Error(
                `Paying with ${paidWith} would cost ${premium}% more than its CoinGecko price. Pick another token.`,
              )
            }
          },
        })
      } else {
        const mint = usdcMintFor(isDevnet)
        const balance = await getSplTokenBalance(connection, payer, mint)
        if (balance.uiAmount < bill.amount) throw new Error('This wallet does not hold enough USDC for the bill.')
        built = await buildSokoPaySplTransferTransaction({
          connection,
          payer,
          recipient,
          mint: new PublicKey(mint),
          amountUi: bill.amount,
          decimals: 6,
          reference,
          memoText,
        })
      }

      setTxStatusText('Approve once in your wallet...')
      const signature = await signAndSendTransactions(built.transaction, built.minContextSlot)
      setTxStatusText('Confirming on Solana...')
      await confirmOrThrow(connection, signature, built.latestBlockhash)

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      setLastTxSig(signature)
      await appendReceipt({
        kind: 'payment',
        signature,
        clusterId: selectedCluster.id,
        fiatCode: bill.fiatCode,
        amountFiat: bill.fiatAmount,
        amountSol: bill.currency === 'SOL' ? bill.amount : 0,
        tokenSymbol: isSwap ? `${paidWith}->USDC` : paidWith,
        tokenMint: route?.mint ?? usdcMintFor(isDevnet),
        verdict: null,
        score: null,
        recipient: parsedQr.recipient,
        label: parsedQr.label || 'SokoPay Merchant',
        memo: memoText,
      })
      Snackbar.show({
        text: `Paid. The shop received exactly ${formatUnits(bill.raw, bill.currency)}`,
        duration: Snackbar.LENGTH_LONG,
      })
    } catch (err) {
      Snackbar.show({
        text: err instanceof Error ? err.message : 'Transaction failed or rejected',
        duration: Snackbar.LENGTH_LONG,
      })
    } finally {
      setTxBusy(false)
      setTxStatusText(null)
    }
  }

  async function handleStampAuditOnchain() {
    if (!account?.address || !audit || txBusy) return
    setTxBusy(true)
    setFaucetPromptAddr(null)
    try {
      const payer = toPubkey(account.address)
      const gasOk = await ensureGasReady(payer)
      if (!gasOk) return

      const memo = `SOKOPAY|SHIELD|${audit.symbol}|${audit.verdict}:${audit.score}|LIQ:$${Math.round(audit.liquidityUsd ?? 0)}|CG`
      setTxStatusText('Awaiting MWA Memo signature...')
      const { transaction, latestBlockhash, minContextSlot } = await buildOnchainAuditStampTransaction({
        connection,
        payer,
        memoText: memo,
      })
      const signature = await signAndSendTransactions(transaction, minContextSlot)
      setTxStatusText('Confirming Memo proof...')
      await confirmOrThrow(connection, signature, latestBlockhash)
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
      setTxStatusText(null)
    }
  }

  const verdictStyle =
    audit?.verdict === 'SAFE'
      ? { bg: '#052E22', border: '#10B981', text: '#6EE7B7' }
      : audit?.verdict === 'CAUTION'
        ? { bg: '#2E1A04', border: '#F59E0B', text: '#FCD34D' }
        : { bg: '#350B16', border: '#F43F5E', text: '#FDA4AF' }

  const isMerchantBill = parsedQr?.kind === 'solana_pay'
  const selectedRoute: PaymentRouteCandidate | null =
    walletRoutes?.routes.find((r) => r.mint === selectedRouteMint) || walletRoutes?.routes[0] || null
  // Sample routes are a preview. Only the connected wallet's own tokens can pay.
  const payRoute = bill?.currency === 'USDC' && !isDevnet && !usingPreviewWallet && selectedRoute ? selectedRoute : null

  let payBlocker: string | null = null
  if (!bill) payBlocker = 'Bill not ready'
  else if (parsedQr?.recipient === walletBase58) payBlocker = 'This bill pays your own wallet'
  else if (bill.currency === 'USDC' && !isDevnet) {
    if (!payRoute || payRoute.settlementKind === 'BLOCKED_ILLIQUID')
      payBlocker = 'No token in this wallet can pay this bill'
    else if (!payRoute.canCoverBill) payBlocker = `Not enough ${payRoute.symbol} for this bill`
  }

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brand}>{isMerchantBill ? 'SokoPay Checkout' : 'SokoPay Shield'}</Text>
            <Text style={styles.sub}>
              {selectedCluster.name} · {walletBase58 ? ellipsify(walletBase58, 4) : 'Guest Preview'}
            </Text>
          </View>
          <Pressable style={styles.scanBtn} onPress={() => void handleOpenScanner()}>
            <Text style={styles.scanBtnText}>Scan QR</Text>
          </Pressable>
        </View>

        {parsedQr?.extractedFromShare ? (
          <View style={styles.shareBadge}>
            <Text style={styles.shareBadgeText}>
              ANDROID INTENT · Extracted Solana payload automatically from Share-Sheet / Deep-Link
            </Text>
          </View>
        ) : null}

        {/* Currency + Input Card */}
        <View style={styles.card}>
          <View style={styles.cardTopMeta}>
            <Text style={styles.label}>Currency ({fiat}) &amp; Amount</Text>
            <CoinGeckoAttribution
              compact
              mode={walletRoutes?.mode || audit?.mode}
              endpointsCount={walletRoutes?.endpointsUsed?.length || audit?.endpointsUsed?.length}
            />
          </View>

          <View style={styles.amountInline}>
            <View style={styles.fiatRow}>
              {FIAT_CHOICES.map((c) => (
                <Pressable
                  key={c}
                  style={[styles.chip, fiat === c && styles.chipActive]}
                  onPress={() => void executeInspection(inputText, c)}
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
              placeholder="250"
              placeholderTextColor="#64748B"
            />
          </View>

          <View style={styles.inputRow}>
            <TextInput
              style={styles.mintInput}
              value={inputText}
              onChangeText={setInputText}
              placeholder="SPL mint, shared URL, or solana:... QR"
              placeholderTextColor="#64748B"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Pressable style={styles.goBtn} onPress={() => void executeInspection(inputText)}>
              <Text style={styles.goBtnText}>Check</Text>
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
            {isDevnet ? (
              <Pressable style={[styles.presetChip, styles.simChip]} onPress={() => void handleDemoBill()}>
                <Text style={styles.simText}>Demo KES {DEMO_BILL_KES} bill</Text>
              </Pressable>
            ) : null}
            {PRESET_SOLANA_TOKENS.map((t) => (
              <Pressable
                key={t.mint}
                style={styles.presetChip}
                onPress={() => {
                  setInputText(t.mint)
                  void executeInspection(t.mint)
                }}
              >
                <Text style={styles.presetText}>{t.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color="#10B981" size="large" />
            <Text style={styles.loadingText}>
              {isMerchantBill
                ? 'Scoring wallet balances via CoinGecko for lowest-slippage settlement route...'
                : 'Auditing Solana RPC Token-2022 extensions, 24h OHLCV & non-LP whale concentration...'}
            </Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {faucetPromptAddr ? (
          <View style={styles.faucetBox}>
            <Text style={styles.faucetTitle}>Not enough test SOL (airdrop rate-limited)</Text>
            <Text style={styles.faucetSub}>
              Copy your Devnet address, claim free test SOL at faucet.solana.com, then tap Pay again.
            </Text>
            <View style={styles.faucetBtns}>
              <Pressable
                style={styles.faucetCopy}
                onPress={() => {
                  Clipboard.setString(faucetPromptAddr)
                  Snackbar.show({ text: 'Wallet address copied', duration: Snackbar.LENGTH_SHORT })
                }}
              >
                <Text style={styles.faucetCopyText}>Copy Address</Text>
              </Pressable>
              <Pressable
                style={styles.faucetOpen}
                onPress={() => void WebBrowser.openBrowserAsync('https://faucet.solana.com/')}
              >
                <Text style={styles.faucetOpenText}>Open Solana Faucet ↗</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* ============================================================
            MODE A: MERCHANT BILL CHECKOUT + WALLET BEST-TOKEN ROUTER
           ============================================================ */}
        {isMerchantBill && bill && !loading ? (
          <View style={styles.card}>
            <View style={styles.billHeader}>
              <Text style={styles.quoteHeader}>MERCHANT TILL BILL · SOLANA PAY</Text>
              <Text style={styles.billTitle}>{parsedQr.label || 'SokoPay Merchant'}</Text>
              <Text style={styles.quoteBig}>
                {bill.fiatAmount !== null ? `${bill.fiatCode} ${bill.fiatAmount.toLocaleString()} · ` : ''}
                {formatUnits(bill.raw, bill.currency)}
              </Text>
              {bill.fiatMismatch ? (
                <Text style={styles.billWarning}>
                  This QR&apos;s {bill.fiatCode} label does not match what it asks for. You will pay exactly{' '}
                  {formatUnits(bill.raw, bill.currency)}.
                </Text>
              ) : null}
              {isDevnet ? <Text style={styles.billWarning}>Devnet: paying with test SOL, not real money</Text> : null}
              <Text style={styles.quoteSub}>
                Shop: {ellipsify(parsedQr.recipient || '', 6)}
                {parsedQr.reference ? ` · Ref: ${ellipsify(parsedQr.reference, 4)}` : ''}
              </Text>
            </View>

            {walletRoutes ? (
              <View style={styles.routerSection}>
                <Text style={styles.routerTitle}>
                  COINGECKO BEST-TOKEN ROUTER ({walletRoutes.holdingsInspected} HOLDINGS SCANNED)
                </Text>
                {usingPreviewWallet ? (
                  <Text style={styles.routerPreviewNote}>
                    Sample only: live Mainnet routing for a public wallet that is not yours. It shows how SokoPay ranks
                    tokens. Connect a funded Mainnet wallet to rank your own.
                  </Text>
                ) : null}

                {walletRoutes.routes.slice(0, 5).map((r) => {
                  const active = selectedRoute?.mint === r.mint
                  const blocked = r.settlementKind === 'BLOCKED_ILLIQUID'
                  return (
                    <Pressable
                      key={r.mint + r.symbol}
                      style={[styles.routeRow, active && styles.routeRowActive, blocked && styles.routeRowBlocked]}
                      onPress={() => !blocked && setSelectedRouteMint(r.mint)}
                    >
                      <View style={styles.routeTop}>
                        <Text style={styles.routeSym}>
                          {r.symbol}
                          <Text style={styles.routeBal}>
                            {' '}
                            ({r.balance.toLocaleString(undefined, { maximumFractionDigits: 4 })})
                          </Text>
                        </Text>
                        <Text style={[styles.routeTag, blocked && styles.routeTagBad]}>
                          {r.recommended
                            ? 'BEST ROUTE'
                            : blocked
                              ? 'BLOCKED'
                              : r.estimatedSlippagePct !== null
                                ? `${r.estimatedSlippagePct.toFixed(2)}% SLIP`
                                : r.settlementKind}
                        </Text>
                      </View>
                      <Text style={styles.routeReason}>
                        {r.reason} · {walletRoutes.fiat} {r.valueFiat.toLocaleString()}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            ) : null}

            <View style={styles.actionStack}>
              {!walletBase58 ? (
                <Pressable
                  style={[styles.payBtn, connectingWallet && styles.btnDisabled]}
                  disabled={connectingWallet}
                  onPress={() => void handleConnectWalletOnly()}
                >
                  <Text style={styles.payBtnText}>
                    {connectingWallet ? 'Opening Wallet (MWA)...' : 'Connect Solana Wallet (MWA) to Pay'}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  style={[styles.payBtn, (txBusy || payBlocker) && styles.btnDisabled]}
                  disabled={txBusy || payBlocker !== null}
                  onPress={() => void handlePayMerchantMwa()}
                >
                  <Text style={styles.payBtnText}>
                    {txBusy
                      ? txStatusText || 'Signing via MWA...'
                      : payBlocker ||
                        `Pay ${formatUnits(bill.raw, bill.currency)}${payRoute ? ` with ${payRoute.symbol}` : ''}`}
                  </Text>
                </Pressable>
              )}
            </View>

            {lastTxSig ? (
              <Pressable
                style={styles.txSuccess}
                onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(lastTxSig, selectedCluster.id))}
              >
                <Text style={styles.txSuccessTitle}>Merchant Settlement Confirmed On-Chain</Text>
                <Text style={styles.txSuccessLink}>View Receipt on Solscan: {ellipsify(lastTxSig, 10)} ↗</Text>
              </Pressable>
            ) : null}

            <CoinGeckoAttribution
              mode={walletRoutes?.mode || audit?.mode}
              endpointsCount={walletRoutes?.endpointsUsed?.length || audit?.endpointsUsed?.length}
            />
          </View>
        ) : null}

        {/* ============================================================
            MODE B: SCAN BEFORE YOU BUY — 9-CHECK TOKEN SAFETY SHIELD
           ============================================================ */}
        {!isMerchantBill && audit && !loading ? (
          <View style={styles.card}>
            <View
              style={[styles.verdictBanner, { backgroundColor: verdictStyle.bg, borderColor: verdictStyle.border }]}
            >
              <View style={styles.verdictTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tokenTitle}>
                    {audit.symbol}{' '}
                    <Text style={styles.tokenName}>
                      · {audit.name}
                      {audit.isRwaXStock ? ' [xStock RWA]' : audit.isToken2022 ? ' [Token-2022]' : ''}
                    </Text>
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

            {/* Native 24-Hour OHLCV SVG Sparkline powered directly by CoinGecko hourly candles */}
            <SparklineChart
              closes={audit.closes24h}
              change24hPct={audit.priceChange24hPct}
              worstHourlyDropPct={audit.ohlcvMaxHourlyDropPct}
            />

            {audit.paymentQuote ? (
              <View style={styles.quoteBox}>
                <Text style={styles.quoteHeader}>LIVE {audit.fiatCode} BUY / EXIT IMPACT QUOTE</Text>
                <Text style={styles.quoteBig}>
                  {audit.fiatCode} {audit.paymentQuote.amountFiat.toLocaleString()} ≈ $
                  {audit.paymentQuote.amountUsd.toFixed(2)} USD
                </Text>
                <Text style={styles.quoteSub}>
                  ~{audit.paymentQuote.tokenAmountRequired ?? 'n/a'} {audit.symbol} · Est. Slippage:{' '}
                  {audit.paymentQuote.estimatedSlippagePct !== null
                    ? `${audit.paymentQuote.estimatedSlippagePct.toFixed(2)}%`
                    : 'n/a'}
                </Text>
              </View>
            ) : null}

            <View style={styles.grid}>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>DEX LIQUIDITY</Text>
                <Text style={styles.statValue}>{fmtMoney(audit.liquidityUsd)}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>24H VOLUME</Text>
                <Text style={styles.statValue}>{fmtMoney(audit.volume24hUsd)}</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>TOP-10 NON-LP</Text>
                <Text style={styles.statValue}>
                  {audit.top10HolderPct !== null ? `${audit.top10HolderPct.toFixed(1)}%` : 'n/a'}
                </Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>24H RANGE</Text>
                <Text style={styles.statValue}>
                  {audit.ohlcvVolatility24hPct !== null && audit.ohlcvVolatility24hPct !== undefined
                    ? `${audit.ohlcvVolatility24hPct.toFixed(1)}%`
                    : audit.gtScore !== null
                      ? `GT ${audit.gtScore.toFixed(0)}`
                      : 'n/a'}
                </Text>
              </View>
            </View>

            <View style={styles.checksList}>
              {audit.checks.map((c) => {
                const badgeStyle =
                  c.status === 'PASS'
                    ? styles.chkPass
                    : c.status === 'WARN'
                      ? styles.chkWarn
                      : c.status === 'FAIL'
                        ? styles.chkFail
                        : styles.chkUnk
                const badgeTxtStyle =
                  c.status === 'PASS'
                    ? styles.chkPassTxt
                    : c.status === 'WARN'
                      ? styles.chkWarnTxt
                      : c.status === 'FAIL'
                        ? styles.chkFailTxt
                        : styles.chkUnkTxt
                return (
                  <View key={c.id} style={styles.checkRow}>
                    <View style={[styles.chkBadge, badgeStyle]}>
                      <Text style={[styles.chkBadgeTxt, badgeTxtStyle]}>{c.status}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.checkLabel}>{c.label}</Text>
                      <Text style={styles.checkDetail}>{c.detail}</Text>
                    </View>
                  </View>
                )
              })}
            </View>

            <View style={styles.actionStack}>
              {!walletBase58 ? (
                <Pressable
                  style={[styles.payBtn, connectingWallet && styles.btnDisabled]}
                  disabled={connectingWallet}
                  onPress={() => void handleConnectWalletOnly()}
                >
                  <Text style={styles.payBtnText}>
                    {connectingWallet ? 'Opening Wallet (MWA)...' : 'Connect Wallet (MWA) to Stamp Proof'}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  style={[styles.stampBtn, txBusy && styles.btnDisabled]}
                  disabled={txBusy}
                  onPress={() => void handleStampAuditOnchain()}
                >
                  <Text style={styles.stampBtnText}>
                    {txBusy ? txStatusText || 'Signing...' : 'Stamp Verified Safety Proof On-Chain (Solana Memo · MWA)'}
                  </Text>
                </Pressable>
              )}

              <Pressable
                style={[styles.jupBtn, audit.verdict === 'DANGER' && styles.dangerOutlineBtn]}
                onPress={() =>
                  void WebBrowser.openBrowserAsync(`https://jup.ag/swap/${MAINNET_USDC_MINT}-${audit.mint}`)
                }
              >
                <Text style={styles.jupBtnText}>
                  {audit.verdict === 'DANGER'
                    ? `DANGER — Inspect ${audit.symbol} on Jupiter Anyway ↗`
                    : `Buy Verified ${audit.symbol} via Jupiter ↗`}
                </Text>
              </Pressable>
            </View>

            {lastTxSig ? (
              <Pressable
                style={styles.txSuccess}
                onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(lastTxSig, selectedCluster.id))}
              >
                <Text style={styles.txSuccessTitle}>Audit Proof Stamped On-Chain</Text>
                <Text style={styles.txSuccessLink}>View on Solscan: {ellipsify(lastTxSig, 10)} ↗</Text>
              </Pressable>
            ) : null}

            <CoinGeckoAttribution mode={audit.mode} endpointsCount={audit.endpointsUsed.length} />
          </View>
        ) : null}
      </ScrollView>

      {/* Native Android Camera QR Modal */}
      <Modal
        visible={scannerOpen}
        animationType="slide"
        onRequestClose={() => {
          scanLockRef.current = false
          setScannerOpen(false)
        }}
      >
        <View style={styles.camRoot}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(res) => {
              if (res.data) handleBarcodeScanned(res.data)
            }}
          />
          <SafeAreaView style={styles.camOverlay}>
            <View style={styles.camTop}>
              <Text style={styles.camTitle}>Scan SokoPay Merchant QR or Token Mint</Text>
              <Pressable
                style={styles.camClose}
                onPress={() => {
                  scanLockRef.current = false
                  setScannerOpen(false)
                }}
              >
                <Text style={styles.camCloseText}>Close</Text>
              </Pressable>
            </View>
            <View style={styles.reticle} />
            <Text style={styles.camHint}>Point camera at any Solana Pay merchant QR or SPL token QR</Text>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#080B11' },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: '#F8FAFC', fontSize: 22, fontWeight: '900', letterSpacing: -0.4 },
  sub: { color: '#94A3B8', fontSize: 12, marginTop: 1 },
  scanBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  scanBtnText: { color: '#04241A', fontWeight: '900', fontSize: 13 },
  shareBadge: {
    backgroundColor: '#111827',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 8,
    padding: 9,
  },
  shareBadgeText: { color: '#93C5FD', fontSize: 11, fontWeight: '800', letterSpacing: 0.3 },
  card: {
    backgroundColor: '#0E131E',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
    gap: 10,
  },
  cardTopMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  label: { color: '#94A3B8', fontSize: 11.5, fontWeight: '700' },
  amountInline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fiatRow: { flexDirection: 'row', gap: 5 },
  chip: { paddingHorizontal: 9, paddingVertical: 7, borderRadius: 7, backgroundColor: '#172033' },
  chipActive: { backgroundColor: '#10B981' },
  chipText: { color: '#CBD5E1', fontSize: 11.5, fontWeight: '700' },
  chipTextActive: { color: '#04241A', fontWeight: '900' },
  amountInput: {
    flex: 1,
    backgroundColor: '#090C14',
    borderColor: '#263147',
    borderWidth: 1,
    borderRadius: 8,
    color: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 15,
    fontWeight: '800',
  },
  inputRow: { flexDirection: 'row', gap: 8 },
  mintInput: {
    flex: 1,
    backgroundColor: '#090C14',
    borderColor: '#263147',
    borderWidth: 1,
    borderRadius: 8,
    color: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
  },
  goBtn: {
    backgroundColor: '#3B82F6',
    borderRadius: 8,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  goBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12.5 },
  presetRow: { gap: 7, paddingTop: 2 },
  presetChip: {
    backgroundColor: '#131A2A',
    borderColor: '#243047',
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 6,
  },
  presetText: { color: '#E2E8F0', fontSize: 11.5, fontWeight: '700' },
  simChip: { backgroundColor: '#0D241E', borderColor: '#10B981' },
  simText: { color: '#6EE7B7', fontSize: 11.5, fontWeight: '800' },
  loadingBox: { alignItems: 'center', padding: 24, gap: 10 },
  loadingText: { color: '#94A3B8', fontSize: 12.5, textAlign: 'center' },
  errorBox: {
    backgroundColor: '#350B16',
    borderColor: '#F43F5E',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  errorText: { color: '#FECDD3', fontSize: 12.5 },
  faucetBox: {
    backgroundColor: '#2E1A04',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  faucetTitle: { color: '#FDE68A', fontSize: 13, fontWeight: '900' },
  faucetSub: { color: '#FEF3C7', fontSize: 12, lineHeight: 17 },
  faucetBtns: { flexDirection: 'row', gap: 8 },
  faucetCopy: {
    flex: 1,
    backgroundColor: '#78350F',
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  faucetCopyText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  faucetOpen: {
    flex: 1,
    backgroundColor: '#F59E0B',
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  faucetOpenText: { color: '#2E1A04', fontWeight: '900', fontSize: 12 },
  billHeader: {
    backgroundColor: '#090D16',
    borderColor: '#10B981',
    borderWidth: 1.25,
    borderRadius: 10,
    padding: 12,
    gap: 3,
  },
  billWarning: { color: '#FCD34D', fontSize: 12, fontWeight: '700', lineHeight: 17 },
  billTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  routerSection: { gap: 7 },
  routerTitle: { color: '#93C5FD', fontSize: 11, fontWeight: '800', letterSpacing: 0.4 },
  routerPreviewNote: { color: '#94A3B8', fontSize: 11.5, lineHeight: 16 },
  routeRow: {
    backgroundColor: '#090C14',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 9,
    padding: 10,
    gap: 3,
  },
  routeRowActive: { borderColor: '#10B981', backgroundColor: '#061D17' },
  routeRowBlocked: { borderColor: '#9F1239', opacity: 0.7 },
  routeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  routeSym: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '900' },
  routeBal: { color: '#94A3B8', fontSize: 12, fontWeight: '500' },
  routeTag: {
    backgroundColor: '#052E22',
    color: '#6EE7B7',
    fontSize: 10,
    fontWeight: '900',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: 'hidden',
  },
  routeTagBad: { backgroundColor: '#350B16', color: '#FDA4AF' },
  routeReason: { color: '#94A3B8', fontSize: 11.5 },
  verdictBanner: { borderRadius: 10, borderWidth: 1.25, padding: 12, gap: 6 },
  verdictTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  tokenTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  tokenName: { color: '#CBD5E1', fontSize: 12, fontWeight: '500' },
  tokenPrice: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '700', marginTop: 2 },
  scoreBadge: {
    borderWidth: 1.25,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  verdictLabel: { fontSize: 11, fontWeight: '900', letterSpacing: 0.6 },
  scoreVal: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  verdictSummary: { color: '#E2E8F0', fontSize: 12, lineHeight: 17 },
  quoteBox: {
    backgroundColor: '#090D16',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 10,
    padding: 11,
    gap: 2,
  },
  quoteHeader: { color: '#93C5FD', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.5 },
  quoteBig: { color: '#FFFFFF', fontSize: 16.5, fontWeight: '900' },
  quoteSub: { color: '#94A3B8', fontSize: 11.5 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statCell: {
    width: '48.5%',
    backgroundColor: '#090C14',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 9,
    padding: 9,
  },
  statLabel: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  statValue: { color: '#F8FAFC', fontSize: 14.5, fontWeight: '800', marginTop: 2 },
  checksList: { gap: 7, marginTop: 2 },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    backgroundColor: '#090C14',
    borderRadius: 9,
    padding: 9,
  },
  chkBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    minWidth: 42,
    alignItems: 'center',
    marginTop: 1,
  },
  chkPass: { backgroundColor: '#052E22' },
  chkWarn: { backgroundColor: '#2E1A04' },
  chkFail: { backgroundColor: '#350B16' },
  chkUnk: { backgroundColor: '#1E293B' },
  chkBadgeTxt: { fontSize: 9.5, fontWeight: '900', letterSpacing: 0.4 },
  chkPassTxt: { color: '#6EE7B7' },
  chkWarnTxt: { color: '#FCD34D' },
  chkFailTxt: { color: '#FDA4AF' },
  chkUnkTxt: { color: '#94A3B8' },
  checkLabel: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  checkDetail: { color: '#94A3B8', fontSize: 11, marginTop: 1 },
  actionStack: { gap: 8, marginTop: 4 },
  payBtn: { backgroundColor: '#10B981', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  payBtnText: { color: '#04241A', fontWeight: '900', fontSize: 13.5 },
  stampBtn: { backgroundColor: '#3B82F6', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  stampBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  jupBtn: {
    backgroundColor: '#101827',
    borderColor: '#2B3A55',
    borderWidth: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  dangerOutlineBtn: { backgroundColor: '#350B16', borderColor: '#F43F5E' },
  jupBtnText: { color: '#E2E8F0', fontWeight: '800', fontSize: 12.5 },
  btnDisabled: { opacity: 0.6 },
  txSuccess: {
    backgroundColor: '#052E22',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: 10,
    padding: 11,
    gap: 2,
  },
  txSuccessTitle: { color: '#6EE7B7', fontWeight: '900', fontSize: 12.5 },
  txSuccessLink: { color: '#A7F3D0', fontSize: 11.5, textDecorationLine: 'underline' },
  camRoot: { flex: 1, backgroundColor: '#000' },
  camOverlay: { flex: 1, justifyContent: 'space-between', alignItems: 'center', padding: 20 },
  camTop: { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  camTitle: { color: '#FFF', fontWeight: '800', fontSize: 14, flex: 1 },
  camClose: { backgroundColor: 'rgba(15,23,42,0.85)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  camCloseText: { color: '#FFF', fontWeight: '700' },
  reticle: {
    width: 240,
    height: 240,
    borderWidth: 2.5,
    borderColor: '#10B981',
    borderRadius: 18,
    backgroundColor: 'transparent',
  },
  camHint: {
    color: '#E2E8F0',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    fontSize: 12,
  },
})
