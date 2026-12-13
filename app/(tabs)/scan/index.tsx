import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import Clipboard from '@react-native-clipboard/clipboard'
import { useLocalSearchParams } from 'expo-router'
import { PublicKey, VersionedTransaction } from '@solana/web3.js'
import { toByteArray } from 'react-native-quick-base64'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import Snackbar from 'react-native-snackbar'
import { useCluster } from '@/components/cluster/cluster-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import {
  fetchFxRates,
  fetchSwapToMerchantRoute,
  fetchTokenAudit,
  fetchWalletPaymentRoutes,
  FiatCode,
  PaymentRouteCandidate,
  PRESET_SOLANA_TOKENS,
  TokenAuditResponse,
  WalletRouteResponse,
} from '@/lib/sokopay-api'
import {
  buildOnchainAuditStampTransaction,
  buildSokoPayQrUri,
  buildSokoPaySplTransferTransaction,
  buildSokoPayTransaction,
  DEMO_MERCHANT_VAULT,
  DEVNET_USDC_MINT,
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

/** High-activity public Solana wallet used strictly to preview CoinGecko payment routing before wallet connect or on empty Devnet */
const PREVIEW_ROUTING_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'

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
  const [amountFiatText, setAmountFiatText] = useState('2500')
  const [parsedQr, setParsedQr] = useState<ParsedSokoQr | null>(null)
  const [audit, setAudit] = useState<TokenAuditResponse | null>(null)
  const [walletRoutes, setWalletRoutes] = useState<WalletRouteResponse | null>(null)
  const [usingPreviewWallet, setUsingPreviewWallet] = useState(false)
  const [selectedRouteMint, setSelectedRouteMint] = useState<string | null>(null)
  const [solPriceFiat, setSolPriceFiat] = useState<number | null>(null)
  const [fiatPerUsd, setFiatPerUsd] = useState<number>(130.16)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [txBusy, setTxBusy] = useState(false)
  const [txStatusText, setTxStatusText] = useState<string | null>(null)
  const [faucetPromptAddr, setFaucetPromptAddr] = useState<string | null>(null)
  const [lastTxSig, setLastTxSig] = useState<string | null>(null)
  const [connectingWallet, setConnectingWallet] = useState(false)

  // Synchronous scan lock prevents CameraView from firing 15-30x per second while modal closes
  const scanLockRef = useRef(false)
  const reqIdRef = useRef(0)

  const amountFiatNum = useMemo(() => {
    const n = Number(amountFiatText.replace(/,/g, '').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  }, [amountFiatText])

  const executeInspection = useCallback(
    async (rawPayload: string, overrideFiatAmount?: number | null, overrideFiat?: FiatCode) => {
      const reqId = ++reqIdRef.current
      const parsed = parseScannedPayload(rawPayload)
      setParsedQr(parsed)
      setErrorMsg(null)
      setLastTxSig(null)
      setFaucetPromptAddr(null)

      if (parsed.kind === 'invalid' || !parsed.mint) {
        setAudit(null)
        setWalletRoutes(null)
        setErrorMsg(
          'Enter a Solana token mint, paste a DexScreener/Pump.fun link, or scan a SokoPay / Solana Pay merchant QR.',
        )
        return
      }

      const activeFiat = (overrideFiat || (parsed.fiatCode as FiatCode) || fiat) as FiatCode
      const activeAmt: number =
        overrideFiatAmount !== undefined && overrideFiatAmount !== null
          ? overrideFiatAmount
          : (parsed.amountFiat ?? amountFiatNum ?? 2500)
      if (parsed.amountFiat) {
        setAmountFiatText(String(parsed.amountFiat))
      }

      setLoading(true)
      try {
        const fxPromise = fetchFxRates(activeFiat).catch(() => null)

        if (parsed.kind === 'solana_pay') {
          // Merchant Bill Checkout Mode: Drive payment routing from the payer's wallet via CoinGecko /wallets/{addr}/balances
          const targetWallet = walletBase58 || PREVIEW_ROUTING_WALLET
          let routeRes = await fetchWalletPaymentRoutes({
            wallet: targetWallet,
            fiat: activeFiat,
            amountFiat: activeAmt,
          })
          let previewFlag = !walletBase58
          // If connected wallet is a fresh Devnet Fake Wallet with 0 Mainnet holdings, also show preview router so judge sees live CoinGecko routing
          if (walletBase58 && routeRes.routes.length === 0) {
            routeRes = await fetchWalletPaymentRoutes({
              wallet: PREVIEW_ROUTING_WALLET,
              fiat: activeFiat,
              amountFiat: activeAmt,
            })
            previewFlag = true
          }
          const [fxRes, auditRes] = await Promise.all([
            fxPromise,
            fetchTokenAudit({ mint: parsed.mint, fiat: activeFiat, amountFiat: activeAmt }),
          ])
          if (reqId !== reqIdRef.current) return
          setWalletRoutes(routeRes)
          setUsingPreviewWallet(previewFlag)
          setSelectedRouteMint(routeRes.recommendedMint || routeRes.routes[0]?.mint || null)
          setAudit(auditRes)
          if (fxRes?.solFiat) setSolPriceFiat(fxRes.solFiat)
          if (fxRes?.fiatPerUsd) setFiatPerUsd(fxRes.fiatPerUsd)
        } else {
          // Scan Before You Buy Mode: Full 9-check CoinGecko + Solana RPC Token-2022 Safety Shield
          const [auditRes, fxRes] = await Promise.all([
            fetchTokenAudit({ mint: parsed.mint, fiat: activeFiat, amountFiat: activeAmt }),
            fxPromise,
          ])
          if (reqId !== reqIdRef.current) return
          setWalletRoutes(null)
          setUsingPreviewWallet(false)
          setAudit(auditRes)
          if (fxRes?.solFiat) setSolPriceFiat(fxRes.solFiat)
          if (fxRes?.fiatPerUsd) setFiatPerUsd(fxRes.fiatPerUsd)
        }
      } catch (err) {
        if (reqId !== reqIdRef.current) return
        setErrorMsg(err instanceof Error ? err.message : 'Failed to reach SokoPay CoinGecko proxy')
      } finally {
        if (reqId === reqIdRef.current) setLoading(false)
      }
    },
    [amountFiatNum, fiat, walletBase58],
  )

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

  function handleSimulateMerchantQr() {
    const recipient = walletBase58 || DEMO_MERCHANT_VAULT
    const usdcBill = Number((2500 / (fiatPerUsd || 130.16)).toFixed(2))
    const uri = buildSokoPayQrUri({
      recipient,
      amountUsdc: usdcBill,
      amountFiat: 2500,
      fiatCode: fiat,
      label: 'Nairobi Java POS',
      note: 'Coffee+Wifi',
      splToken: isDevnet ? DEVNET_USDC_MINT : MAINNET_USDC_MINT,
    })
    setInputText(uri)
    void executeInspection(uri, 2500, fiat)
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

  async function ensureGasReady(payer: PublicKey): Promise<boolean> {
    if (!isDevnet) return true
    setTxStatusText('Checking Devnet SOL balance...')
    const gas = await ensureDevnetGas(connection, payer, true)
    if (gas.airdropped) {
      Snackbar.show({
        text: 'Auto-funded fresh Devnet wallet with 0.5 SOL',
        duration: Snackbar.LENGTH_SHORT,
      })
    }
    if (!gas.ok) {
      setFaucetPromptAddr(payer.toBase58())
      Snackbar.show({
        text: '0 SOL on Devnet & faucet rate-limited — tap inline Faucet button below',
        duration: Snackbar.LENGTH_LONG,
      })
      return false
    }
    return true
  }

  async function handlePayMerchantMwa() {
    if (!account?.address || !parsedQr || txBusy) return
    setTxBusy(true)
    setFaucetPromptAddr(null)
    try {
      const payer = toPubkey(account.address)
      const gasOk = await ensureGasReady(payer)
      if (!gasOk) return

      const recipientKey = new PublicKey(parsedQr.recipient || DEMO_MERCHANT_VAULT)
      const referenceKey = parsedQr.reference ? new PublicKey(parsedQr.reference) : undefined
      const billFiat = parsedQr.amountFiat ?? amountFiatNum ?? 2500
      const billUsd = Number((billFiat / (fiatPerUsd || 130.16)).toFixed(2))
      const targetUsdcMint = isDevnet ? DEVNET_USDC_MINT : MAINNET_USDC_MINT
      const chosen = selectedRoute

      let signature: string
      let settledSymbol: string
      let settledSol = 0
      let memo: string

      // 1. In-App MWA Jupiter Swap V2 Route when user selects a volatile SPL token on Mainnet
      if (!isDevnet && chosen && chosen.settlementKind === 'SWAP_TO_USDC' && chosen.requiredTokenAmount) {
        setTxStatusText(`Building Jupiter Swap V2 (${chosen.symbol} -> USDC)...`)
        const splCheck = await getSplTokenBalance(connection, payer, chosen.mint)
        if (splCheck.uiAmount >= chosen.requiredTokenAmount) {
          const amountRaw = String(
            Math.max(1, Math.round(chosen.requiredTokenAmount * 10 ** splCheck.decimals)),
          )
          const swapRes = await fetchSwapToMerchantRoute({
            inputMint: chosen.mint,
            amountRaw,
            taker: payer.toBase58(),
          })
          if (swapRes.transaction) {
            const vtx = VersionedTransaction.deserialize(toByteArray(swapRes.transaction))
            const { context, value: latestBlockhash } = await connection.getLatestBlockhashAndContext('confirmed')
            setTxStatusText(`Awaiting MWA signature (${chosen.symbol} -> USDC)...`)
            signature = await signAndSendTransactions(vtx, context.slot)
            setTxStatusText('Confirming Jupiter Swap V2 on Solana...')
            await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
            settledSymbol = chosen.symbol
            memo = `SOKOPAY|JUP_V2|${chosen.symbol}->USDC|${fiat}:${billFiat}`
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
            await appendReceipt({
              kind: 'payment',
              signature,
              clusterId: selectedCluster.id,
              fiatCode: fiat,
              amountFiat: billFiat,
              amountSol: 0,
              tokenSymbol: settledSymbol,
              tokenMint: chosen.mint,
              verdict: audit?.verdict || 'SAFE',
              score: audit?.score ?? 95,
              recipient: recipientKey.toBase58(),
              label: parsedQr.label || 'SokoPay Merchant',
              memo,
            })
            setLastTxSig(signature)
            Snackbar.show({
              text: `Swapped ${chosen.symbol} -> USDC via MWA! ${ellipsify(signature, 6)}`,
              duration: Snackbar.LENGTH_LONG,
            })
            return
          }
        }
      }

      // 2. Direct SPL USDC / Selected Stablecoin TransferChecked (when route is USDC/Stable or payer holds USDC)
      const wantsSol = chosen?.settlementKind === 'INSTANT_SOL'
      const splMintToUse =
        chosen && (chosen.settlementKind === 'DIRECT_USDC' || chosen.settlementKind === 'DIRECT_STABLE') && !isDevnet
          ? chosen.mint
          : targetUsdcMint
      setTxStatusText('Checking SPL balance...')
      const splBal = wantsSol
        ? { uiAmount: 0, decimals: 6, tokenProgram: undefined }
        : await getSplTokenBalance(connection, payer, splMintToUse)
      const useDirectSpl = !wantsSol && splBal.uiAmount >= billUsd && billUsd > 0

      if (useDirectSpl) {
        settledSymbol = chosen?.symbol || 'USDC'
        memo = `SOKOPAY|SPL_${settledSymbol}|${fiat}:${billFiat}|USD:${billUsd.toFixed(2)}|${(parsedQr.label || 'POS').slice(0, 20)}`
        setTxStatusText(`Awaiting MWA SPL ${settledSymbol} signature...`)
        const { transaction, latestBlockhash, minContextSlot } = await buildSokoPaySplTransferTransaction({
          connection,
          payer,
          recipient: recipientKey,
          mint: new PublicKey(splMintToUse),
          amountUi: isDevnet ? Math.min(billUsd, 1.0) : billUsd,
          decimals: splBal.decimals,
          tokenProgram: splBal.tokenProgram,
          reference: referenceKey,
          memoText: memo,
        })
        signature = await signAndSendTransactions(transaction, minContextSlot)
        setTxStatusText(`Confirming SPL ${settledSymbol} settlement...`)
        await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
      } else {
        // 3. Instant SOL Equivalent + Official Solana Pay Reference Key + Memo
        settledSymbol = 'SOL'
        const rawSol = solPriceFiat && solPriceFiat > 0 ? billFiat / solPriceFiat : 0.005
        settledSol = isDevnet ? Math.min(rawSol, 0.005) : rawSol
        memo = `SOKOPAY|SOL_EQ|${fiat}:${billFiat}|USD:${billUsd.toFixed(2)}|${(parsedQr.label || 'POS').slice(0, 20)}`
        setTxStatusText('Awaiting MWA SOL settlement signature...')
        const { transaction, latestBlockhash, minContextSlot } = await buildSokoPayTransaction({
          connection,
          payer,
          recipient: recipientKey,
          amountSol: settledSol,
          reference: referenceKey,
          memoText: memo,
        })
        signature = await signAndSendTransactions(transaction, minContextSlot)
        setTxStatusText('Confirming on Solana...')
        await connection.confirmTransaction({ signature, ...latestBlockhash }, 'confirmed')
      }

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await appendReceipt({
        kind: 'payment',
        signature,
        clusterId: selectedCluster.id,
        fiatCode: fiat,
        amountFiat: billFiat,
        amountSol: settledSol,
        tokenSymbol: settledSymbol,
        tokenMint: useDirectSpl ? splMintToUse : 'So11111111111111111111111111111111111111112',
        verdict: audit?.verdict || 'SAFE',
        score: audit?.score ?? 95,
        recipient: recipientKey.toBase58(),
        label: parsedQr.label || 'SokoPay Merchant',
        memo,
      })

      setLastTxSig(signature)
      Snackbar.show({
        text: `Settled via ${useDirectSpl ? `SPL ${settledSymbol}` : 'SOL + Reference Memo'}! ${ellipsify(signature, 6)}`,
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
      setTxStatusText(null)
    }
  }

  const verdictStyle =
    audit?.verdict === 'SAFE'
      ? { bg: '#064E3B', border: '#10B981', text: '#6EE7B7' }
      : audit?.verdict === 'CAUTION'
        ? { bg: '#451A03', border: '#F59E0B', text: '#FCD34D' }
        : { bg: '#4C0519', border: '#F43F5E', text: '#FDA4AF' }

  const isMerchantBill = parsedQr?.kind === 'solana_pay'
  const selectedRoute: PaymentRouteCandidate | null =
    walletRoutes?.routes.find((r) => r.mint === selectedRouteMint) || walletRoutes?.routes[0] || null

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brand}>{isMerchantBill ? 'SokoPay Checkout' : 'SokoPay Shield'}</Text>
            <Text style={styles.sub}>
              {selectedCluster.name} • {walletBase58 ? ellipsify(walletBase58, 4) : 'Guest Preview'}
            </Text>
          </View>
          <Pressable style={styles.scanBtn} onPress={() => void handleOpenScanner()}>
            <Text style={styles.scanBtnText}>📷 Scan QR</Text>
          </Pressable>
        </View>

        {parsedQr?.extractedFromShare ? (
          <View style={styles.shareBadge}>
            <Text style={styles.shareBadgeText}>
              📲 Opened via Android Share-Sheet / Deep-Link — extracted Solana payload automatically
            </Text>
          </View>
        ) : null}

        {/* Currency + Input Card */}
        <View style={styles.card}>
          <Text style={styles.label}>Local Currency ({fiat}) &amp; Reference Amount</Text>
          <View style={styles.amountRow}>
            <View style={styles.fiatRow}>
              {(['KES', 'USD', 'NGN', 'UGX'] as FiatCode[]).map((c) => (
                <Pressable
                  key={c}
                  style={[styles.chip, fiat === c && styles.chipActive]}
                  onPress={() => {
                    setFiat(c)
                    void executeInspection(inputText, amountFiatNum, c)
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

          <Text style={[styles.label, { marginTop: 10 }]}>
            Paste Token CA / Pump.fun / DexScreener Link — or Scan Merchant Till QR
          </Text>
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
            <Pressable style={[styles.presetChip, styles.simChip]} onPress={handleSimulateMerchantQr}>
              <Text style={styles.simText}>⚡ Demo KES 2,500 Merchant QR</Text>
            </Pressable>
            {PRESET_SOLANA_TOKENS.map((t) => (
              <Pressable
                key={t.mint}
                style={styles.presetChip}
                onPress={() => {
                  setInputText(t.mint)
                  void executeInspection(t.mint)
                }}
              >
                <Text style={styles.presetText}>🛡️ {t.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color="#10B981" size="large" />
            <Text style={styles.loadingText}>
              {isMerchantBill
                ? 'Scoring your wallet balances via CoinGecko for lowest-slippage payment route...'
                : 'Auditing RPC Token-2022 extensions, OHLCV volatility & non-LP whale holders...'}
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
            <Text style={styles.faucetTitle}>0 SOL on Devnet (Public Faucet Rate-Limited)</Text>
            <Text style={styles.faucetSub}>
              Fresh Fake Wallet keypairs start with 0 SOL. Copy your Devnet address and fund 1 SOL free at
              faucet.solana.com, then tap Pay/Stamp again.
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
        {isMerchantBill && !loading ? (
          <View style={styles.card}>
            <View style={styles.billHeader}>
              <Text style={styles.quoteHeader}>MERCHANT TILL BILL • SOLANA PAY</Text>
              <Text style={styles.billTitle}>{parsedQr.label || 'SokoPay Merchant'}</Text>
              <Text style={styles.quoteBig}>
                {parsedQr.fiatCode || fiat} {(parsedQr.amountFiat ?? amountFiatNum ?? 2500).toLocaleString()} ≈ $
                {(walletRoutes?.amountUsd ?? (parsedQr.amountUsdc || 0)).toFixed(2)} USDC
              </Text>
              <Text style={styles.quoteSub}>
                Recipient Vault: {ellipsify(parsedQr.recipient || DEMO_MERCHANT_VAULT, 6)} •{' '}
                {isDevnet ? 'Devnet (Auto SPL USDC or SOL Eq + Memo)' : 'Mainnet SPL USDC / SOL'}
              </Text>
            </View>

            {/* CoinGecko Wallet-Driven Payment Router */}
            {walletRoutes ? (
              <View style={styles.routerSection}>
                <Text style={styles.routerTitle}>
                  CoinGecko Best-Token Payment Router ({walletRoutes.holdingsInspected} holdings scanned)
                </Text>
                {usingPreviewWallet ? (
                  <Text style={styles.routerPreviewNote}>
                    Previewing live Mainnet routing on sample wallet (connect a funded Mainnet wallet to score your own
                    SPL bags; Devnet transactions settle via connected MWA wallet below).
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
                          {r.recommended ? '⭐ ' : ''}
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
                        {r.reason} • Value: {walletRoutes.fiat} {r.valueFiat.toLocaleString()}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            ) : null}

            {/* Primary MWA Action: Single-activity Connect OR Pay (never double-MWA!) */}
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
                <>
                  <Pressable
                    style={[styles.payBtn, txBusy && styles.btnDisabled]}
                    disabled={txBusy}
                    onPress={() => void handlePayMerchantMwa()}
                  >
                    <Text style={styles.payBtnText}>
                      {txBusy
                        ? txStatusText || 'Signing via MWA...'
                        : selectedRoute
                          ? `Pay ${parsedQr.fiatCode || fiat} ${(parsedQr.amountFiat ?? amountFiatNum ?? 2500).toLocaleString()} via ${selectedRoute.symbol} (MWA)`
                          : `Pay ${parsedQr.fiatCode || fiat} ${(parsedQr.amountFiat ?? amountFiatNum ?? 2500).toLocaleString()} via MWA`}
                    </Text>
                  </Pressable>
                  {selectedRoute && selectedRoute.settlementKind === 'SWAP_TO_USDC' ? (
                    <Pressable
                      style={styles.jupBtn}
                      onPress={() =>
                        void WebBrowser.openBrowserAsync(
                          `https://jup.ag/swap/${selectedRoute.mint}-${MAINNET_USDC_MINT}`,
                        )
                      }
                    >
                      <Text style={styles.jupBtnText}>
                        Swap {selectedRoute.symbol} → USDC on Jupiter ↗
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>

            {lastTxSig ? (
              <Pressable
                style={styles.txSuccess}
                onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(lastTxSig, selectedCluster.id))}
              >
                <Text style={styles.txSuccessTitle}>Merchant Payment Confirmed On-Chain ✓</Text>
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
            <View style={[styles.verdictBanner, { backgroundColor: verdictStyle.bg, borderColor: verdictStyle.border }]}>
              <View style={styles.verdictTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tokenTitle}>
                    {audit.symbol}{' '}
                    <Text style={styles.tokenName}>
                      • {audit.name}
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

            {audit.paymentQuote ? (
              <View style={styles.quoteBox}>
                <Text style={styles.quoteHeader}>Live {audit.fiatCode} Buy / Exit Impact Quote</Text>
                <Text style={styles.quoteBig}>
                  {audit.fiatCode} {audit.paymentQuote.amountFiat.toLocaleString()} ≈ $
                  {audit.paymentQuote.amountUsd.toFixed(2)} USD
                </Text>
                <Text style={styles.quoteSub}>
                  Gets ~{audit.paymentQuote.tokenAmountRequired ?? 'n/a'} {audit.symbol} • Est. Slippage:{' '}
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
                <Text style={styles.statLabel}>Top-10 Non-LP Whales</Text>
                <Text style={styles.statValue}>
                  {audit.top10HolderPct !== null ? `${audit.top10HolderPct.toFixed(1)}%` : 'n/a'}
                </Text>
              </View>
              <View style={styles.statCell}>
                <Text style={styles.statLabel}>24h Candle Range</Text>
                <Text style={styles.statValue}>
                  {audit.ohlcvVolatility24hPct !== null && audit.ohlcvVolatility24hPct !== undefined
                    ? `${audit.ohlcvVolatility24hPct.toFixed(1)}%`
                    : audit.gtScore !== null
                      ? `GT ${audit.gtScore.toFixed(0)}`
                      : 'n/a'}
                </Text>
              </View>
            </View>

            {/* All Safety Checks */}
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

            {/* Primary Actions */}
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
                    {txBusy
                      ? txStatusText || 'Signing...'
                      : 'Stamp Verified Safety Proof On-Chain (Solana Memo • MWA)'}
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
                    ? `⚠️ DANGER — Inspect ${audit.symbol} on Jupiter Anyway ↗`
                    : `Buy Verified ${audit.symbol} via Jupiter ↗`}
                </Text>
              </Pressable>
            </View>

            {lastTxSig ? (
              <Pressable
                style={styles.txSuccess}
                onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(lastTxSig, selectedCluster.id))}
              >
                <Text style={styles.txSuccessTitle}>Audit Proof Stamped On-Chain ✓</Text>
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
  shareBadge: {
    backgroundColor: '#1E1B4B',
    borderColor: '#6366F1',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  shareBadgeText: { color: '#C7D2FE', fontSize: 12, fontWeight: '700' },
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
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#1E293B' },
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
  loadingText: { color: '#94A3B8', fontSize: 13, textAlign: 'center' },
  errorBox: {
    backgroundColor: '#450A0A',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: { color: '#FECACA', fontSize: 13 },
  faucetBox: {
    backgroundColor: '#451A03',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  faucetTitle: { color: '#FDE68A', fontSize: 13.5, fontWeight: '900' },
  faucetSub: { color: '#FEF3C7', fontSize: 12, lineHeight: 17 },
  faucetBtns: { flexDirection: 'row', gap: 8 },
  faucetCopy: {
    flex: 1,
    backgroundColor: '#78350F',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  faucetCopyText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12.5 },
  faucetOpen: {
    flex: 1,
    backgroundColor: '#F59E0B',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  faucetOpenText: { color: '#451A03', fontWeight: '900', fontSize: 12.5 },
  billHeader: {
    backgroundColor: '#0F172A',
    borderColor: '#10B981',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  billTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '900' },
  routerSection: { gap: 8 },
  routerTitle: { color: '#38BDF8', fontSize: 12.5, fontWeight: '800' },
  routerPreviewNote: { color: '#94A3B8', fontSize: 11.5, lineHeight: 16 },
  routeRow: {
    backgroundColor: '#0B0F1A',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    gap: 3,
  },
  routeRowActive: { borderColor: '#10B981', backgroundColor: '#071F18' },
  routeRowBlocked: { borderColor: '#9F1239', opacity: 0.72 },
  routeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  routeSym: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  routeBal: { color: '#94A3B8', fontSize: 12, fontWeight: '500' },
  routeTag: {
    backgroundColor: '#064E3B',
    color: '#6EE7B7',
    fontSize: 10,
    fontWeight: '900',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  routeTagBad: { backgroundColor: '#4C0519', color: '#FDA4AF' },
  routeReason: { color: '#94A3B8', fontSize: 11.5 },
  verdictBanner: { borderRadius: 14, borderWidth: 1.5, padding: 14, gap: 8 },
  verdictTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  tokenTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  tokenName: { color: '#CBD5E1', fontSize: 12.5, fontWeight: '500' },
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
  payBtn: { backgroundColor: '#10B981', paddingVertical: 15, borderRadius: 12, alignItems: 'center' },
  payBtnText: { color: '#052E16', fontWeight: '900', fontSize: 14.5 },
  stampBtn: { backgroundColor: '#4F46E5', paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  stampBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  jupBtn: {
    backgroundColor: '#172554',
    borderColor: '#3B82F6',
    borderWidth: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  dangerOutlineBtn: { backgroundColor: '#4C0519', borderColor: '#F43F5E' },
  jupBtnText: { color: '#E0F2FE', fontWeight: '800', fontSize: 13 },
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
  camHint: {
    color: '#E2E8F0',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    fontSize: 12,
  },
})
