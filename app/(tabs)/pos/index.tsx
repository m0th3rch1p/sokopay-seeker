import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import QRCode from 'react-qr-code'
import Clipboard from '@react-native-clipboard/clipboard'
import Snackbar from 'react-native-snackbar'
import { router } from 'expo-router'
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
} from '@/lib/solana-pay'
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
    if (!walletBase58) {
      return
    }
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
      }),
    [recipientAddr, usdcAmount, amountNum, fiat, merchantName, note, isDevnet],
  )

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Merchant Till POS</Text>
        <Text style={styles.sub}>
          Price in local fiat ({fiat}). Customers scan your spec-compliant Solana Pay USDC QR and pay with the lowest-
          slippage asset in their wallet.
        </Text>

        {/* Seeker Bonus Verification Strip */}
        <View style={styles.seekerCard}>
          <View style={styles.seekerRow}>
            <Text style={styles.seekerTitle}>Solana Seeker Merchant Perks</Text>
            <View
              style={[
                styles.perkBadge,
                (effectivePerks?.hasSkr || effectivePerks?.hasSeekerGenesisToken) && styles.perkBadgeActive,
              ]}
            >
              <Text style={styles.perkBadgeText}>
                {effectivePerks?.hasSeekerGenesisToken
                  ? 'SGT VERIFIED • 0% FEE'
                  : effectivePerks?.hasSkr
                    ? `$SKR HOLDER (${effectivePerks.skrBalance.toFixed(1)})`
                    : 'STANDARD TIER'}
              </Text>
            </View>
          </View>
          <Text style={styles.seekerSub}>
            Verifies on-chain $SKR balance &amp; Seeker Genesis Token (Token-2022 group) on connected wallet:{' '}
            {walletBase58 ? ellipsify(walletBase58, 4) : 'connect wallet to verify'}.
          </Text>
        </View>

        {/* Fiat Keypad / Inputs */}
        <View style={styles.card}>
          <View style={styles.fiatRow}>
            {(['KES', 'USD', 'NGN', 'UGX', 'TZS'] as FiatCode[]).map((c) => (
              <Pressable key={c} style={[styles.chip, fiat === c && styles.chipActive]} onPress={() => setFiat(c)}>
                <Text style={[styles.chipText, fiat === c && styles.chipTextActive]}>{c}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Amount to Charge ({fiat})</Text>
          <TextInput
            style={styles.bigInput}
            keyboardType="numeric"
            value={amountStr}
            onChangeText={setAmountStr}
            placeholder="2500"
            placeholderTextColor="#64748B"
          />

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

          <View style={styles.rateStrip}>
            <Text style={styles.rateText}>
              ≈ ${usdcAmount.toFixed(2)} USDC • {solAmount.toFixed(5)} SOL
            </Text>
            <Text style={styles.rateSub}>
              1 USD = {fx?.fiatPerUsd?.toFixed(2) ?? '...'} {fiat} • 1 SOL = ${fx?.solUsd ? fx.solUsd.toFixed(2) : '...'}
            </Text>
          </View>
        </View>

        {/* Live Solana Pay QR Code */}
        <View style={styles.qrCard}>
          <Text style={styles.qrHeader}>
            {merchantName || 'SokoPay Till'} — {fiat} {amountNum.toLocaleString()}
          </Text>
          <View style={styles.qrWrap}>
            <QRCode value={qrUri} size={210} bgColor="#FFFFFF" fgColor="#080615" />
          </View>
          <Text style={styles.qrAddr}>Till Vault: {ellipsify(recipientAddr, 6)}</Text>

          <View style={styles.qrActions}>
            <Pressable
              style={styles.copyBtn}
              onPress={() => {
                Clipboard.setString(qrUri)
                Snackbar.show({ text: 'Solana Pay URI copied', duration: Snackbar.LENGTH_SHORT })
              }}
            >
              <Text style={styles.copyBtnText}>Copy Payment URI</Text>
            </Pressable>
            <Pressable
              style={styles.testPayBtn}
              onPress={() => router.push({ pathname: '/(tabs)/scan', params: { payload: qrUri } })}
            >
              <Text style={styles.testPayBtnText}>Test Checkout →</Text>
            </Pressable>
          </View>
        </View>

        <CoinGeckoAttribution mode={fx?.mode} endpointsCount={fx?.endpointsUsed?.length} />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0D14' },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  sub: { color: '#94A3B8', fontSize: 12.5, lineHeight: 18 },
  seekerCard: {
    backgroundColor: '#17153B',
    borderColor: '#6366F1',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 5,
  },
  seekerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  seekerTitle: { color: '#E0E7FF', fontSize: 13, fontWeight: '800' },
  perkBadge: { backgroundColor: '#312E81', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  perkBadgeActive: { backgroundColor: '#059669' },
  perkBadgeText: { color: '#FFFFFF', fontSize: 10.5, fontWeight: '900' },
  seekerSub: { color: '#A5B4FC', fontSize: 11.5, lineHeight: 16 },
  card: {
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  fiatRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#1E293B' },
  chipActive: { backgroundColor: '#10B981' },
  chipText: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: '#052E16' },
  label: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  bigInput: {
    backgroundColor: '#0B0F1A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 12,
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '900',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  quickRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  quickBtn: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
  },
  quickText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  metaInputs: { flexDirection: 'row', gap: 8 },
  smallInput: {
    flex: 1,
    backgroundColor: '#0B0F1A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    color: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
  },
  rateStrip: { backgroundColor: '#0B1324', borderRadius: 10, padding: 10, gap: 2 },
  rateText: { color: '#10B981', fontSize: 15, fontWeight: '900' },
  rateSub: { color: '#94A3B8', fontSize: 11.5 },
  qrCard: {
    backgroundColor: '#111623',
    borderColor: '#10B981',
    borderWidth: 1.5,
    borderRadius: 18,
    padding: 16,
    alignItems: 'center',
    gap: 12,
  },
  qrHeader: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  qrWrap: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 14 },
  qrAddr: { color: '#94A3B8', fontSize: 12 },
  qrActions: { flexDirection: 'row', gap: 10, width: '100%' },
  copyBtn: {
    flex: 1,
    backgroundColor: '#1E293B',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  copyBtnText: { color: '#E2E8F0', fontWeight: '800', fontSize: 13 },
  testPayBtn: {
    flex: 1,
    backgroundColor: '#10B981',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  testPayBtnText: { color: '#052E16', fontWeight: '900', fontSize: 13 },
})
