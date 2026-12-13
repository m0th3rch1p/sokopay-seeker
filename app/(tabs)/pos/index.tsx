import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import QRCode from 'react-qr-code'
import Clipboard from '@react-native-clipboard/clipboard'
import * as Haptics from 'expo-haptics'
import * as WebBrowser from 'expo-web-browser'
import Snackbar from 'react-native-snackbar'
import { router } from 'expo-router'
import { Keypair, PublicKey } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { useCluster } from '@/components/cluster/cluster-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { fetchFxRates, FiatCode, FxResponse } from '@/lib/sokopay-api'
import {
  buildSokoPayQrUri,
  checkSeekerOnchainPerks,
  DEMO_MERCHANT_VAULT,
  DEVNET_USDC_MINT,
  MAINNET_USDC_MINT,
  SeekerOnchainStatus,
  solscanTxUrl,
} from '@/lib/solana-pay'
import { appendReceipt } from '@/lib/receipt-ledger'
import { toBase58Str, toPubkey } from '@/lib/pubkey'
import { ellipsify } from '@/utils/ellipsify'

const QUICK_AMOUNTS = [250, 1000, 2500, 5000, 10000]

export default function MerchantPosScreen() {
  const { account, connection } = useMobileWallet()
  const { selectedCluster } = useCluster()
  const [fiat, setFiat] = useState<FiatCode>('KES')
  const [amountStr, setAmountStr] = useState('2500')
  const [merchantName, setMerchantName] = useState('Nairobi Soko Till')
  const [note, setNote] = useState('Coffee + WiFi')
  const [fx, setFx] = useState<FxResponse | null>(null)
  const [seekerPerks, setSeekerPerks] = useState<SeekerOnchainStatus | null>(null)

  const [billRef, setBillRef] = useState<string>(() => Keypair.generate().publicKey.toBase58())
  const [confirmedSig, setConfirmedSig] = useState<string | null>(null)
  const recordedRef = useRef<string | null>(null)

  const walletBase58 = toBase58Str(account?.address)
  const isDevnet = selectedCluster.id.includes('devnet')

  useEffect(() => {
    let active = true
    void fetchFxRates(fiat)
      .then((res) => {
        if (active) setFx(res)
      })
      .catch(() => null)
    return () => {
      active = false
    }
  }, [fiat])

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

  const usdcAmount = useMemo(() => {
    const rate = fx?.fiatPerUsd || 130.16
    return amountNum > 0 ? amountNum / rate : 0
  }, [amountNum, fx?.fiatPerUsd])

  const solAmount = useMemo(() => {
    const solUsd = fx?.solUsd || 57.5
    return usdcAmount > 0 ? usdcAmount / solUsd : 0
  }, [usdcAmount, fx?.solUsd])

  const recipientAddr = walletBase58 || DEMO_MERCHANT_VAULT

  const qrUri = useMemo(
    () =>
      buildSokoPayQrUri({
        recipient: recipientAddr,
        amountUsdc: Math.max(0.01, Number(usdcAmount.toFixed(2))),
        amountFiat: amountNum || 2500,
        fiatCode: fiat,
        label: merchantName,
        note,
        splToken: isDevnet ? DEVNET_USDC_MINT : MAINNET_USDC_MINT,
        reference: billRef,
      }),
    [recipientAddr, usdcAmount, amountNum, fiat, merchantName, note, isDevnet, billRef],
  )

  useEffect(() => {
    if (confirmedSig) return
    let active = true
    const refPubkey = new PublicKey(billRef)

    const poll = async () => {
      try {
        const sigs = await connection.getSignaturesForAddress(refPubkey, { limit: 1 }, 'confirmed')
        if (!active || sigs.length === 0) return
        const hit = sigs[0]
        if (hit?.signature && !hit.err && recordedRef.current !== hit.signature) {
          recordedRef.current = hit.signature
          setConfirmedSig(hit.signature)
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          await appendReceipt({
            kind: 'payment',
            signature: hit.signature,
            clusterId: selectedCluster.id,
            fiatCode: fiat,
            amountFiat: amountNum || 2500,
            amountSol: solAmount,
            tokenSymbol: 'USDC/SOL',
            tokenMint: isDevnet ? DEVNET_USDC_MINT : MAINNET_USDC_MINT,
            verdict: 'SAFE',
            score: 100,
            recipient: recipientAddr,
            label: `${merchantName} (POS Received)`,
            memo: `SOKOPAY|POS_RECEIVED|${fiat}:${amountNum}|REF:${billRef.slice(0, 8)}`,
          })
          Snackbar.show({
            text: `PAYMENT RECEIVED: ${fiat} ${(amountNum || 2500).toLocaleString()} confirmed on Solana`,
            duration: Snackbar.LENGTH_LONG,
          })
        }
      } catch {
        // silent poll retry
      }
    }

    const timer = setInterval(() => {
      void poll()
    }, 2500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [billRef, confirmedSig, connection, fiat, amountNum, solAmount, isDevnet, recipientAddr, merchantName, selectedCluster.id])

  function handleResetBill(nextAmt?: string) {
    if (nextAmt !== undefined) setAmountStr(nextAmt)
    setConfirmedSig(null)
    recordedRef.current = null
    setBillRef(Keypair.generate().publicKey.toBase58())
  }

  async function handleShareBill() {
    try {
      await Share.share({
        title: `${merchantName} — ${fiat} ${amountNum.toLocaleString()} Solana Pay Bill`,
        message: `${merchantName} bill (${fiat} ${amountNum.toLocaleString()} ≈ $${usdcAmount.toFixed(2)} USDC). Tap or share into SokoPay:\n${qrUri}`,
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
              {selectedCluster.name} · {walletBase58 ? ellipsify(walletBase58, 4) : 'Demo Vault'}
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

        {/* Live Solana Pay QR + Soundbox Card placed ABOVE THE FOLD for immediate counter checkout */}
        {confirmedSig ? (
          <View style={styles.paidCard}>
            <Text style={styles.paidCheck}>PAYMENT RECEIVED ON SOLANA</Text>
            <Text style={styles.paidBig}>
              {fiat} {(amountNum || 2500).toLocaleString()}
            </Text>
            <Text style={styles.paidSub}>
              {merchantName} · Ref {ellipsify(billRef, 6)} confirmed on {selectedCluster.name}
            </Text>
            <Pressable
              style={styles.paidSolscanBtn}
              onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(confirmedSig, selectedCluster.id))}
            >
              <Text style={styles.paidSolscanText}>View Proof on Solscan: {ellipsify(confirmedSig, 8)} ↗</Text>
            </Pressable>
            <Pressable style={styles.newBillBtn} onPress={() => handleResetBill()}>
              <Text style={styles.newBillText}>Create New Merchant Bill</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.qrCard}>
            <View style={styles.qrTopRow}>
              <Text style={styles.qrHeader}>
                {merchantName || 'SokoPay Till'} — {fiat} {amountNum.toLocaleString()}
              </Text>
              <Text style={styles.qrUsdBadge}>≈ ${usdcAmount.toFixed(2)} USDC</Text>
            </View>

            <View style={styles.qrWrap}>
              <QRCode value={qrUri} size={184} bgColor="#FFFFFF" fgColor="#080B11" />
            </View>

            <Text style={styles.listenBadge}>
              ● Live Soundbox listening on Solana RPC (Ref {ellipsify(billRef, 4)}) · NFC NDEF Ready
            </Text>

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

            <CoinGeckoAttribution compact mode={fx?.mode || 'analyst_live'} endpointsCount={fx?.endpointsUsed?.length} />
          </View>
        )}

        {/* Compact Fiat Keypad & Merchant Config */}
        <View style={styles.card}>
          <View style={styles.fiatRow}>
            {(['KES', 'USD', 'NGN', 'UGX', 'TZS'] as FiatCode[]).map((c) => (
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
              onChangeText={(txt) => handleResetBill(txt)}
              placeholder="2500"
              placeholderTextColor="#64748B"
            />
            <View style={styles.rateMeta}>
              <Text style={styles.rateText}>{solAmount.toFixed(4)} SOL</Text>
              <Text style={styles.rateSub}>
                1 USD = {fx?.fiatPerUsd?.toFixed(2) ?? '...'} {fiat}
              </Text>
            </View>
          </View>

          <View style={styles.quickRow}>
            {QUICK_AMOUNTS.map((amt) => (
              <Pressable key={amt} style={styles.quickBtn} onPress={() => handleResetBill(String(amt))}>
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
