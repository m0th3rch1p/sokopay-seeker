import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import QRCode from 'react-qr-code'
import Clipboard from '@react-native-clipboard/clipboard'
import * as Haptics from 'expo-haptics'
import * as WebBrowser from 'expo-web-browser'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Snackbar from 'react-native-snackbar'
import { router } from 'expo-router'
import { Connection, Keypair, PublicKey } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { useCluster } from '@/components/cluster/cluster-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { buildTillQr, formatUnits, resolveBill, usdcMintFor } from '@/lib/bill'
import { fetchFxRates, FIAT_CHOICES, FiatCode, FxResponse } from '@/lib/sokopay-api'
import {
  checkSeekerOnchainPerks,
  DEMO_MERCHANT_VAULT,
  parseScannedPayload,
  SeekerOnchainStatus,
  solscanTxUrl,
} from '@/lib/solana-pay'
import { checkPayment, PaymentStatus } from '@/lib/verify-payment'
import { appendReceipt } from '@/lib/receipt-ledger'
import { toBase58Str, toPubkey } from '@/lib/pubkey'
import { ellipsify } from '@/utils/ellipsify'

const QUICK_AMOUNTS = [100, 250, 500, 1000, 2500]
const SHOP_WALLET_KEY = 'sokopay.shop-wallet.v1'
const POLL_MS = 2500
// Solana's own public endpoint rate-limits hard, so payment checks try this one first
const mainnetPaymentRpc = new Connection('https://solana-rpc.publicnode.com', 'confirmed')

interface BillSession {
  /** Everything that changes what the QR asks for. A change starts a new bill with a new reference. */
  key: string
  reference: string
  payment: PaymentStatus | null
  unreachable: boolean
}

const openBill = (key: string): BillSession => ({
  key,
  reference: Keypair.generate().publicKey.toBase58(),
  payment: null,
  unreachable: false,
})

function isWalletAddress(address: string): boolean {
  try {
    return new PublicKey(address).toBase58() === address
  } catch {
    return false
  }
}

export default function MerchantPosScreen() {
  const { account, connection } = useMobileWallet()
  const { selectedCluster } = useCluster()
  const [fiat, setFiat] = useState<FiatCode>('KES')
  const [amountStr, setAmountStr] = useState('250')
  const [merchantName, setMerchantName] = useState('Nairobi Soko Till')
  const [note, setNote] = useState('Coffee')
  const [shopWallet, setShopWallet] = useState('')
  const [fx, setFx] = useState<FxResponse | null>(null)
  const [fxError, setFxError] = useState<string | null>(null)
  const [fxRequest, setFxRequest] = useState(0)
  const [seekerPerks, setSeekerPerks] = useState<SeekerOnchainStatus | null>(null)
  const recordedRef = useRef<string | null>(null)

  const walletBase58 = toBase58Str(account?.address)
  const isDevnet = selectedCluster.id.includes('devnet')

  useEffect(() => {
    void AsyncStorage.getItem(SHOP_WALLET_KEY)
      .then((saved) => {
        if (saved) setShopWallet(saved)
      })
      .catch(() => null)
  }, [])

  useEffect(() => {
    let active = true
    void fetchFxRates(fiat)
      .then((res) => {
        if (!active) return
        setFx(res)
        setFxError(null)
      })
      .catch((err) => {
        if (!active) return
        setFx(null)
        setFxError(err instanceof Error ? err.message : 'Exchange rate unavailable')
      })
    return () => {
      active = false
    }
  }, [fiat, fxRequest])

  useEffect(() => {
    let active = true
    if (!walletBase58) return
    void checkSeekerOnchainPerks(connection, toPubkey(walletBase58))
      .then((res) => {
        if (active) setSeekerPerks(res)
      })
      .catch(() => null)
    return () => {
      active = false
    }
  }, [walletBase58, connection])

  const effectivePerks = walletBase58 ? seekerPerks : null

  const amountNum = useMemo(() => {
    const n = Number(amountStr.replace(/,/g, '').trim())
    return Number.isFinite(n) && n > 0 ? n : 0
  }, [amountStr])

  // On Devnet the demo shop is paid by default, so one phone can act as both the shop and the customer
  const typedWallet = shopWallet.trim()
  const typedWalletOk = isWalletAddress(typedWallet)
  const recipientAddr = typedWallet
    ? typedWalletOk
      ? typedWallet
      : null
    : isDevnet
      ? DEMO_MERCHANT_VAULT
      : walletBase58 || null

  // A rate for another currency must never price this bill
  const rates = fx?.fiat === fiat ? fx : null

  const billKey = [fiat, amountNum, recipientAddr, isDevnet, rates?.timestamp].join('|')
  const [session, setSession] = useState<BillSession>(() => openBill(billKey))
  if (session.key !== billKey) setSession(openBill(billKey))

  const qrUri = useMemo(
    () =>
      rates && recipientAddr && amountNum > 0
        ? buildTillQr({
            recipient: recipientAddr,
            fiatAmount: amountNum,
            rates,
            isDevnet,
            label: merchantName,
            note,
            reference: session.reference,
          })
        : null,
    [rates, recipientAddr, amountNum, merchantName, note, isDevnet, session.reference],
  )
  // Read the bill back out of the QR, so the till waits for exactly what the customer is asked to pay
  const bill = useMemo(() => {
    if (!qrUri || !rates) return null
    const resolved = resolveBill(parseScannedPayload(qrUri), { isDevnet, rates })
    return resolved.ok ? resolved.bill : null
  }, [qrUri, rates, isDevnet])

  const billRaw = bill?.raw ?? null
  const billCurrency = bill?.currency ?? null
  const billUnits = bill?.amount ?? null
  const payment = session.payment
  const isPaid = payment?.status === 'paid'
  const { reference } = session

  useEffect(() => {
    if (isPaid || !recipientAddr || billRaw === null || billCurrency === null) return
    let active = true
    let busy = false
    const seen = new Map<string, bigint>()
    const update = (change: Partial<BillSession>) =>
      setSession((s) => (s.reference === reference ? { ...s, ...change } : s))

    const poll = async () => {
      if (busy) return
      busy = true
      try {
        const status = await checkPayment({
          connections: isDevnet ? [connection] : [mainnetPaymentRpc, connection],
          reference,
          recipient: recipientAddr,
          isDevnet,
          bill: { currency: billCurrency, raw: billRaw },
          seen,
        })
        if (!active) return
        update({ payment: status, unreachable: false })
        if (status.status !== 'paid' || !status.signature || recordedRef.current === reference) return
        recordedRef.current = reference
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        await appendReceipt({
          kind: 'payment',
          signature: status.signature,
          clusterId: selectedCluster.id,
          fiatCode: fiat,
          amountFiat: amountNum,
          amountSol: billCurrency === 'SOL' ? billUnits : 0,
          tokenSymbol: billCurrency,
          tokenMint: usdcMintFor(isDevnet),
          verdict: null,
          score: null,
          recipient: recipientAddr,
          label: `${merchantName} (received)`,
          memo: `Received ${formatUnits(status.received, billCurrency)} | REF:${reference.slice(0, 8)}`,
        })
      } catch {
        if (active) update({ unreachable: true })
      } finally {
        busy = false
      }
    }

    const timer = setInterval(() => void poll(), POLL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [
    isPaid,
    reference,
    recipientAddr,
    billRaw,
    billCurrency,
    billUnits,
    connection,
    isDevnet,
    fiat,
    amountNum,
    merchantName,
    selectedCluster.id,
  ])

  function handleNewBill() {
    setSession(openBill(billKey))
    setFxRequest((n) => n + 1)
  }

  function handleShopWallet(value: string) {
    setShopWallet(value)
    const address = value.trim()
    if (!address) void AsyncStorage.removeItem(SHOP_WALLET_KEY).catch(() => null)
    else if (isWalletAddress(address)) void AsyncStorage.setItem(SHOP_WALLET_KEY, address).catch(() => null)
  }

  let qrBlocker = 'Getting the live rate...'
  if (typedWallet && !typedWalletOk) qrBlocker = 'The shop wallet is not a valid Solana address'
  else if (!recipientAddr) qrBlocker = 'Connect a wallet, or enter the shop wallet address below'
  else if (amountNum <= 0) qrBlocker = 'Enter an amount'
  else if (fxError) qrBlocker = `${fxError}\nNo QR is shown without a live rate.`
  else if (rates) qrBlocker = 'Could not price this bill from live rates'

  async function handleShareBill() {
    if (!qrUri || !bill) return
    try {
      await Share.share({
        title: `${merchantName} — ${fiat} ${amountNum.toLocaleString()} Solana Pay Bill`,
        message: `${merchantName} bill (${fiat} ${amountNum.toLocaleString()} = ${formatUnits(bill.raw, bill.currency)}). Tap or share into SokoPay:\n${qrUri}`,
      })
    } catch {
      Clipboard.setString(qrUri)
      Snackbar.show({ text: 'Solana Pay URI copied to clipboard', duration: Snackbar.LENGTH_SHORT })
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.topHeader}>
          <View>
            <Text style={styles.title}>Merchant Till POS</Text>
            <Text style={styles.sub}>
              {selectedCluster.name} ·{' '}
              {recipientAddr === DEMO_MERCHANT_VAULT
                ? 'Demo shop wallet'
                : recipientAddr
                  ? `Paid to ${ellipsify(recipientAddr, 4)}`
                  : 'No shop wallet'}
            </Text>
          </View>
          <View
            style={[
              styles.perkBadge,
              (effectivePerks?.hasSkr || effectivePerks?.hasSeekerGenesisToken) && styles.perkBadgeActive,
            ]}
          >
            <Text style={styles.perkBadgeText}>
              {effectivePerks?.hasSeekerGenesisToken
                ? 'SGT VERIFIED'
                : effectivePerks?.hasSkr
                  ? `$SKR (${effectivePerks.skrBalance.toFixed(0)})`
                  : 'SEEKER POS'}
            </Text>
          </View>
        </View>

        {/* QR and payment status sit above the fold for the counter */}
        {isPaid && payment?.signature && bill ? (
          <View style={styles.paidCard}>
            <Text style={styles.paidCheck}>PAYMENT RECEIVED ON SOLANA</Text>
            <Text style={styles.paidBig}>
              {fiat} {amountNum.toLocaleString()}
            </Text>
            <Text style={styles.paidSub}>
              {formatUnits(payment.received, bill.currency)} arrived in the shop wallet on {selectedCluster.name}
            </Text>
            <Pressable
              style={styles.paidSolscanBtn}
              onPress={() =>
                void WebBrowser.openBrowserAsync(solscanTxUrl(payment.signature as string, selectedCluster.id))
              }
            >
              <Text style={styles.paidSolscanText}>View on Solscan: {ellipsify(payment.signature, 8)} ↗</Text>
            </Pressable>
            <Pressable style={styles.newBillBtn} onPress={handleNewBill}>
              <Text style={styles.newBillText}>New bill</Text>
            </Pressable>
          </View>
        ) : !qrUri || !bill ? (
          <View style={styles.qrCard}>
            <Text style={styles.qrBlocker}>{qrBlocker}</Text>
            {fxError ? (
              <Pressable style={styles.newBillBtn} onPress={() => setFxRequest((n) => n + 1)}>
                <Text style={styles.newBillText}>Try again</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.qrCard}>
            <View style={styles.qrTopRow}>
              <Text style={styles.qrHeader}>
                {merchantName || 'SokoPay Till'} — {fiat} {amountNum.toLocaleString()}
              </Text>
              <Text style={styles.qrUsdBadge}>{formatUnits(bill.raw, bill.currency)}</Text>
            </View>

            <View style={styles.qrWrap}>
              <QRCode value={qrUri} size={184} bgColor="#FFFFFF" fgColor="#080B11" />
            </View>

            <Text
              style={[styles.listenBadge, (session.unreachable || payment?.status === 'partial') && styles.warnBadge]}
            >
              {session.unreachable
                ? 'Can’t reach Solana right now. Still trying...'
                : payment?.status === 'partial'
                  ? `Received ${formatUnits(payment.received, bill.currency)} of ${formatUnits(bill.raw, bill.currency)}`
                  : `● Waiting for payment (Ref ${ellipsify(reference, 4)})`}
            </Text>
            {isDevnet ? <Text style={styles.warnBadge}>Devnet: test SOL, not real money</Text> : null}

            <View style={styles.qrActions}>
              <Pressable style={styles.copyBtn} onPress={() => void handleShareBill()}>
                <Text style={styles.copyBtnText}>Beam / Share Bill</Text>
              </Pressable>
              <Pressable
                style={styles.copyBtn}
                onPress={() => {
                  Clipboard.setString(qrUri)
                  Snackbar.show({ text: 'Solana Pay URI copied', duration: Snackbar.LENGTH_SHORT })
                }}
              >
                <Text style={styles.copyBtnText}>Copy URI</Text>
              </Pressable>
              <Pressable
                style={styles.testPayBtn}
                onPress={() => router.push({ pathname: '/(tabs)/scan', params: { payload: qrUri } })}
              >
                <Text style={styles.testPayBtnText}>Checkout →</Text>
              </Pressable>
            </View>

            <CoinGeckoAttribution compact mode={fx?.mode} endpointsCount={fx?.endpointsUsed?.length} />
          </View>
        )}

        {/* Compact Fiat Keypad & Merchant Config */}
        <View style={styles.card}>
          <View style={styles.fiatRow}>
            {FIAT_CHOICES.map((c) => (
              <Pressable key={c} style={[styles.chip, fiat === c && styles.chipActive]} onPress={() => setFiat(c)}>
                <Text style={[styles.chipText, fiat === c && styles.chipTextActive]}>{c}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.amountStrip}>
            <TextInput
              style={styles.bigInput}
              keyboardType="numeric"
              value={amountStr}
              onChangeText={setAmountStr}
              placeholder="250"
              placeholderTextColor="#64748B"
            />
            <View style={styles.rateMeta}>
              <Text style={styles.rateText}>{bill ? formatUnits(bill.raw, bill.currency) : '...'}</Text>
              <Text style={styles.rateSub}>
                1 USD = {rates ? rates.fiatPerUsd.toFixed(2) : '...'} {fiat}
              </Text>
            </View>
          </View>

          <View style={styles.quickRow}>
            {QUICK_AMOUNTS.map((amt) => (
              <Pressable key={amt} style={styles.quickBtn} onPress={() => setAmountStr(String(amt))}>
                <Text style={styles.quickText}>{amt.toLocaleString()}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.metaInputs}>
            <TextInput
              style={styles.smallInput}
              value={merchantName}
              onChangeText={setMerchantName}
              placeholder="Merchant Name"
              placeholderTextColor="#64748B"
            />
            <TextInput
              style={styles.smallInput}
              value={note}
              onChangeText={setNote}
              placeholder="Item / Reference"
              placeholderTextColor="#64748B"
            />
          </View>
          <View style={styles.metaInputs}>
            <TextInput
              style={styles.smallInput}
              value={shopWallet}
              onChangeText={handleShopWallet}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Shop wallet address (optional)"
              placeholderTextColor="#64748B"
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#080B11' },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { color: '#F8FAFC', fontSize: 22, fontWeight: '900', letterSpacing: -0.4 },
  sub: { color: '#94A3B8', fontSize: 12, marginTop: 1 },
  perkBadge: {
    backgroundColor: '#131A2A',
    borderColor: '#2B3A55',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
  },
  perkBadgeActive: { backgroundColor: '#052E22', borderColor: '#10B981' },
  perkBadgeText: { color: '#93C5FD', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  qrCard: {
    backgroundColor: '#0E131E',
    borderColor: '#10B981',
    borderWidth: 1.25,
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    gap: 10,
  },
  qrTopRow: { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  qrHeader: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '900', flex: 1 },
  qrUsdBadge: {
    color: '#6EE7B7',
    backgroundColor: '#052E22',
    fontSize: 11.5,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  qrWrap: { backgroundColor: '#FFFFFF', padding: 12, borderRadius: 12 },
  listenBadge: { color: '#34D399', fontSize: 11, fontWeight: '700', textAlign: 'center' },
  warnBadge: { color: '#FCD34D', fontSize: 11, fontWeight: '700', textAlign: 'center' },
  qrBlocker: {
    color: '#E2E8F0',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 20,
    paddingVertical: 40,
  },
  qrActions: { flexDirection: 'row', gap: 7, width: '100%' },
  copyBtn: {
    flex: 1,
    backgroundColor: '#172033',
    borderColor: '#263147',
    borderWidth: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  copyBtnText: { color: '#E2E8F0', fontWeight: '800', fontSize: 11.5 },
  testPayBtn: {
    flex: 1,
    backgroundColor: '#10B981',
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  testPayBtnText: { color: '#04241A', fontWeight: '900', fontSize: 12 },
  paidCard: {
    backgroundColor: '#052E22',
    borderColor: '#10B981',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
    gap: 9,
  },
  paidCheck: { color: '#6EE7B7', fontSize: 12, fontWeight: '900', letterSpacing: 0.7 },
  paidBig: { color: '#FFFFFF', fontSize: 30, fontWeight: '900' },
  paidSub: { color: '#A7F3D0', fontSize: 12, textAlign: 'center' },
  paidSolscanBtn: {
    backgroundColor: '#022018',
    borderColor: '#34D399',
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  paidSolscanText: { color: '#6EE7B7', fontWeight: '800', fontSize: 12 },
  newBillBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
  },
  newBillText: { color: '#04241A', fontWeight: '900', fontSize: 13.5 },
  card: {
    backgroundColor: '#0E131E',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
    gap: 10,
  },
  fiatRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7, backgroundColor: '#172033' },
  chipActive: { backgroundColor: '#10B981' },
  chipText: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: '#04241A', fontWeight: '900' },
  amountStrip: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bigInput: {
    flex: 1,
    backgroundColor: '#090C14',
    borderColor: '#263147',
    borderWidth: 1,
    borderRadius: 10,
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '900',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  rateMeta: { alignItems: 'flex-end', gap: 2 },
  rateText: { color: '#10B981', fontSize: 14, fontWeight: '900' },
  rateSub: { color: '#94A3B8', fontSize: 11 },
  quickRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  quickBtn: {
    backgroundColor: '#172033',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  quickText: { color: '#E2E8F0', fontSize: 11.5, fontWeight: '700' },
  metaInputs: { flexDirection: 'row', gap: 8 },
  smallInput: {
    flex: 1,
    backgroundColor: '#090C14',
    borderColor: '#263147',
    borderWidth: 1,
    borderRadius: 8,
    color: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
  },
})
