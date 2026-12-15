import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { DiscoverResponse, fetchDiscoverTokens } from '@/lib/sokopay-api'
import { listReceipts, SokoReceipt, summarizeReceipts } from '@/lib/receipt-ledger'
import { solscanTxUrl } from '@/lib/solana-pay'
import { ellipsify } from '@/utils/ellipsify'

export default function LedgerAndDiscoverScreen() {
  const [tab, setTab] = useState<'receipts' | 'market'>('receipts')
  const [receipts, setReceipts] = useState<SokoReceipt[]>([])
  const [discover, setDiscover] = useState<DiscoverResponse | null>(null)
  const [loadingMarket, setLoadingMarket] = useState(true)

  const reloadReceipts = useCallback(async () => {
    const rows = await listReceipts()
    setReceipts(rows)
  }, [])

  useFocusEffect(
    useCallback(() => {
      void reloadReceipts()
    }, [reloadReceipts]),
  )

  useEffect(() => {
    let active = true
    void fetchDiscoverTokens('KES')
      .then((res) => {
        if (active) setDiscover(res)
      })
      .catch(() => null)
      .finally(() => {
        if (active) setLoadingMarket(false)
      })
    return () => {
      active = false
    }
  }, [])

  const stats = summarizeReceipts(receipts)

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>Offline Ledger &amp; Market</Text>
          <CoinGeckoAttribution compact mode={discover?.mode} />
        </View>
        <Text style={styles.sub}>
          On-device verifiable Solana Memo receipts (persisted offline) + live CoinGecko Solana pools in KES.
        </Text>

        <View style={styles.summaryRow}>
          <View style={styles.sumBox}>
            <Text style={styles.sumLabel}>Settled (KES)</Text>
            <Text style={styles.sumVal}>KES {stats.totalKesSettled.toLocaleString()}</Text>
          </View>
          <View style={styles.sumBox}>
            <Text style={styles.sumLabel}>On-Chain Proofs</Text>
            <Text style={styles.sumVal}>{stats.totalCount}</Text>
          </View>
        </View>

        <View style={styles.segRow}>
          <Pressable style={[styles.segBtn, tab === 'receipts' && styles.segActive]} onPress={() => setTab('receipts')}>
            <Text style={[styles.segText, tab === 'receipts' && styles.segTextActive]}>
              My Receipts ({receipts.length})
            </Text>
          </Pressable>
          <Pressable style={[styles.segBtn, tab === 'market' && styles.segActive]} onPress={() => setTab('market')}>
            <Text style={[styles.segText, tab === 'market' && styles.segTextActive]}>Live Solana Pools (KES)</Text>
          </Pressable>
        </View>

        {tab === 'receipts' ? (
          receipts.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No On-Chain Receipts Yet</Text>
              <Text style={styles.emptySub}>
                Scan a token or tap &quot;Demo KES 250 bill&quot; in the Scan &amp; Pay tab and sign via Mobile Wallet
                Adapter to record your first verifiable Solana Memo receipt.
              </Text>
              <Pressable style={styles.ctaBtn} onPress={() => router.push('/(tabs)/scan')}>
                <Text style={styles.ctaText}>Open Scan &amp; Pay →</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.list}>
              {receipts.map((r) => (
                <Pressable
                  key={r.id}
                  style={styles.itemCard}
                  onPress={() => void WebBrowser.openBrowserAsync(solscanTxUrl(r.signature, r.clusterId))}
                >
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>
                      {r.kind === 'payment'
                        ? `[PAY] ${r.label || 'SokoPay Payment'}`
                        : `[AUDIT] ${r.tokenSymbol} Safety Stamp`}
                    </Text>
                    <Text
                      style={[
                        styles.verdictPill,
                        r.kind === 'payment' || r.verdict === 'SAFE'
                          ? styles.pillSafe
                          : r.verdict === 'CAUTION'
                            ? styles.pillCaution
                            : styles.pillDanger,
                      ]}
                    >
                      {r.kind === 'payment' ? 'PAID' : `${r.verdict ?? 'NOT CHECKED'} ${r.score ?? ''}`}
                    </Text>
                  </View>
                  <Text style={styles.itemMeta}>
                    {r.amountFiat ? `${r.fiatCode} ${r.amountFiat.toLocaleString()} • ` : ''}
                    {r.tokenSymbol} • {new Date(r.createdAt).toLocaleString()}
                  </Text>
                  <Text style={styles.itemSig}>Solscan Tx: {ellipsify(r.signature, 10)} ↗</Text>
                </Pressable>
              ))}
            </View>
          )
        ) : loadingMarket ? (
          <ActivityIndicator color="#10B981" style={{ marginTop: 24 }} />
        ) : (
          <View style={styles.list}>
            {(discover?.tokens || []).map((t) => (
              <Pressable
                key={t.mint}
                style={styles.itemCard}
                onPress={() => router.push({ pathname: '/(tabs)/scan', params: { mint: t.mint } })}
              >
                <View style={styles.itemTop}>
                  <Text style={styles.itemTitle}>{t.poolName}</Text>
                  <Text style={styles.priceKes}>
                    {t.priceFiat !== null ? `KES ${t.priceFiat.toLocaleString()}` : 'n/a'}
                  </Text>
                </View>
                <Text style={styles.itemMeta}>
                  DEX: {t.dex} • Liq: ${t.liquidityUsd ? Math.round(t.liquidityUsd).toLocaleString() : 'n/a'} • 24h:{' '}
                  {t.change24hPct !== null ? `${t.change24hPct >= 0 ? '+' : ''}${t.change24hPct.toFixed(1)}%` : 'n/a'}
                </Text>
                <Text style={styles.tapHint}>Tap to run full Safety Shield audit →</Text>
              </Pressable>
            ))}
          </View>
        )}

        <CoinGeckoAttribution mode={discover?.mode} endpointsCount={discover?.endpointsUsed?.length} />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#080B11' },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  title: { color: '#F8FAFC', fontSize: 22, fontWeight: '900', letterSpacing: -0.4 },
  sub: { color: '#94A3B8', fontSize: 12.5, lineHeight: 18 },
  summaryRow: { flexDirection: 'row', gap: 10 },
  sumBox: {
    flex: 1,
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  sumLabel: { color: '#64748B', fontSize: 11, fontWeight: '700' },
  sumVal: { color: '#10B981', fontSize: 18, fontWeight: '900', marginTop: 2 },
  segRow: { flexDirection: 'row', backgroundColor: '#111623', borderRadius: 12, padding: 4, gap: 4 },
  segBtn: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
  segActive: { backgroundColor: '#4F46E5' },
  segText: { color: '#94A3B8', fontSize: 12.5, fontWeight: '700' },
  segTextActive: { color: '#FFFFFF', fontWeight: '800' },
  emptyCard: {
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  emptySub: { color: '#94A3B8', fontSize: 13, textAlign: 'center', lineHeight: 19 },
  ctaBtn: { backgroundColor: '#10B981', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, marginTop: 4 },
  ctaText: { color: '#052E16', fontWeight: '900', fontSize: 13 },
  list: { gap: 10 },
  itemCard: {
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 5,
  },
  itemTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  itemTitle: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '800', flex: 1 },
  priceKes: { color: '#10B981', fontSize: 13.5, fontWeight: '800' },
  verdictPill: {
    fontSize: 11,
    fontWeight: '900',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  pillSafe: { backgroundColor: '#064E3B', color: '#6EE7B7' },
  pillCaution: { backgroundColor: '#451A03', color: '#FCD34D' },
  pillDanger: { backgroundColor: '#4C0519', color: '#FDA4AF' },
  itemMeta: { color: '#94A3B8', fontSize: 12 },
  itemSig: { color: '#60A5FA', fontSize: 12, textDecorationLine: 'underline' },
  tapHint: { color: '#818CF8', fontSize: 11.5, fontWeight: '700' },
})
