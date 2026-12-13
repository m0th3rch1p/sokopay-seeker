import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { AppText } from '@/components/app-text'
import { ellipsify } from '@/utils/ellipsify'
import { AppView } from '@/components/app-view'
import { AppPage } from '@/components/app-page'
import { AccountUiButtons } from './account-ui-buttons'
import { AccountUiBalance } from '@/components/account/account-ui-balance'
import { AccountUiTokenAccounts } from '@/components/account/account-ui-token-accounts'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { fetchWalletOverview, WalletOverviewResponse } from '@/lib/sokopay-api'
import { toBase58Str, toPubkey } from '@/lib/pubkey'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useGetBalanceInvalidate } from '@/components/account/use-get-balance'
import { useGetTokenAccountsInvalidate } from '@/components/account/use-get-token-accounts'
import { WalletUiButtonConnect } from '@/components/solana/wallet-ui-button-connect'

const SAMPLE_MAINNET_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'

function fmtSignedUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a'
  const sign = v > 0 ? '+' : v < 0 ? '-' : ''
  return `${sign}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}

function fmtSignedKes(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a'
  const sign = v > 0 ? '+' : v < 0 ? '-' : ''
  return `${sign}KES ${Math.round(Math.abs(v)).toLocaleString()}`
}

export function AccountFeature() {
  const { account } = useMobileWallet()
  const [refreshing, setRefreshing] = useState(false)
  const [overview, setOverview] = useState<WalletOverviewResponse | null>(null)
  const [previewMainnet, setPreviewMainnet] = useState(false)

  const walletBase58 = toBase58Str(account?.address)
  const walletPubkey = useMemo(() => (walletBase58 ? toPubkey(walletBase58) : undefined), [walletBase58])
  const queryAddress = previewMainnet ? SAMPLE_MAINNET_WALLET : walletBase58

  const invalidateBalance = useGetBalanceInvalidate({ address: walletPubkey as never })
  const invalidateTokenAccounts = useGetTokenAccountsInvalidate({ address: walletPubkey as never })

  useEffect(() => {
    let active = true
    if (!queryAddress) return
    void fetchWalletOverview(queryAddress, 'KES')
      .then((res) => {
        if (active) setOverview(res)
      })
      .catch(() => {
        if (active) setOverview(null)
      })
    return () => {
      active = false
    }
  }, [queryAddress])

  const effectiveOverview = queryAddress ? overview : null

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const tasks: Promise<unknown>[] = [invalidateBalance(), invalidateTokenAccounts()]
      if (queryAddress) {
        tasks.push(
          fetchWalletOverview(queryAddress, 'KES')
            .then(setOverview)
            .catch(() => setOverview(null)),
        )
      }
      await Promise.all(tasks)
    } finally {
      setRefreshing(false)
    }
  }, [invalidateBalance, invalidateTokenAccounts, queryAddress])

  const pnl = effectiveOverview?.pnlSummary
  const realPositive = (pnl?.realizedPnlUsd ?? 0) >= 0
  const unrealPositive = (pnl?.unrealizedPnlUsd ?? 0) >= 0

  return (
    <AppPage>
      {walletPubkey ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
        >
          <AppView style={{ alignItems: 'center', gap: 4 }}>
            <AccountUiBalance address={walletPubkey} />
            <AppText style={{ opacity: 0.7 }}>{ellipsify(walletBase58, 8)}</AppText>
          </AppView>
          <AppView style={{ marginTop: 14, alignItems: 'center' }}>
            <AccountUiButtons />
          </AppView>

          {effectiveOverview ? (
            <View style={styles.cgCard}>
              <View style={styles.cgHeaderRow}>
                <Text style={styles.cgTitle}>
                  {previewMainnet ? 'COINGECKO MAINNET PORTFOLIO PREVIEW' : 'COINGECKO PORTFOLIO & PNL (KES / USD)'}
                </Text>
                <Pressable
                  style={styles.toggleBtn}
                  onPress={() => setPreviewMainnet((v) => !v)}
                >
                  <Text style={styles.toggleBtnText}>
                    {previewMainnet ? 'My Wallet' : 'Preview Mainnet PnL'}
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.cgTotal}>
                KES {effectiveOverview.totalFiat.toLocaleString()}
                <Text style={styles.cgTotalUsd}> (${effectiveOverview.totalUsd.toLocaleString()} USD)</Text>
              </Text>

              <View style={styles.pnlRow}>
                <View style={styles.pnlCell}>
                  <Text style={styles.pnlLabel}>REALIZED PNL</Text>
                  <Text style={[styles.pnlVal, realPositive ? styles.pnlPos : styles.pnlNeg]}>
                    {fmtSignedUsd(pnl?.realizedPnlUsd)}
                  </Text>
                  <Text style={styles.pnlSub}>{fmtSignedKes(pnl?.realizedPnlFiat)}</Text>
                </View>
                <View style={styles.pnlCell}>
                  <Text style={styles.pnlLabel}>UNREALIZED PNL</Text>
                  <Text style={[styles.pnlVal, unrealPositive ? styles.pnlPos : styles.pnlNeg]}>
                    {fmtSignedUsd(pnl?.unrealizedPnlUsd)}
                  </Text>
                  <Text style={styles.pnlSub}>{fmtSignedKes(pnl?.unrealizedPnlFiat)}</Text>
                </View>
              </View>

              <Text style={styles.cgMeta}>
                Indexed SPL Balances: {effectiveOverview.holdingsCount} · $SKR Balance:{' '}
                {effectiveOverview.seekerPerks.hasSkr ? effectiveOverview.seekerPerks.skrBalance.toFixed(2) : '0'}
              </Text>

              {effectiveOverview.holdingsCount === 0 && !previewMainnet ? (
                <Text style={styles.devnetHint}>
                  Connected wallet holds 0 Mainnet tokens indexed by CoinGecko. Tap &quot;Preview Mainnet PnL&quot;
                  above to inspect live Analyst /balances &amp; /pnl output.
                </Text>
              ) : null}

              <CoinGeckoAttribution
                compact
                mode={effectiveOverview.mode}
                endpointsCount={effectiveOverview.endpointsUsed.length}
              />
            </View>
          ) : null}

          <AppView style={{ marginTop: 16, alignItems: 'center' }}>
            <AccountUiTokenAccounts address={walletPubkey} />
          </AppView>
        </ScrollView>
      ) : (
        <AppView style={{ flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 14, flex: 1 }}>
          <AppText type="subtitle">Connect via Mobile Wallet Adapter</AppText>
          <AppText style={{ opacity: 0.75, textAlign: 'center' }}>
            Connect Phantom, Solflare, Seeker Seed Vault, or Solana Mobile Fake Wallet to view balances, CoinGecko
            Realized/Unrealized PnL, and sign SokoPay settlements.
          </AppText>
          <WalletUiButtonConnect />
        </AppView>
      )}
    </AppPage>
  )
}

const styles = StyleSheet.create({
  cgCard: {
    marginTop: 16,
    backgroundColor: '#0E131E',
    borderColor: '#1E2638',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  cgHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  cgTitle: { color: '#94A3B8', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.5, flex: 1 },
  toggleBtn: {
    backgroundColor: '#172033',
    borderColor: '#2B3A55',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  toggleBtnText: { color: '#93C5FD', fontSize: 11, fontWeight: '700' },
  cgTotal: { color: '#F8FAFC', fontSize: 21, fontWeight: '900' },
  cgTotalUsd: { color: '#94A3B8', fontSize: 13, fontWeight: '700' },
  pnlRow: { flexDirection: 'row', gap: 8 },
  pnlCell: {
    flex: 1,
    backgroundColor: '#090D16',
    borderColor: '#1B2334',
    borderWidth: 1,
    borderRadius: 9,
    padding: 10,
    gap: 2,
  },
  pnlLabel: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  pnlVal: { fontSize: 15, fontWeight: '900' },
  pnlPos: { color: '#10B981' },
  pnlNeg: { color: '#F43F5E' },
  pnlSub: { color: '#94A3B8', fontSize: 11 },
  cgMeta: { color: '#CBD5E1', fontSize: 12 },
  devnetHint: { color: '#94A3B8', fontSize: 11.5, lineHeight: 16 },
})
