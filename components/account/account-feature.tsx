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
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useGetBalanceInvalidate } from '@/components/account/use-get-balance'
import { useGetTokenAccountsInvalidate } from '@/components/account/use-get-token-accounts'
import { WalletUiButtonConnect } from '@/components/solana/wallet-ui-button-connect'

export function AccountFeature() {
  const { account } = useMobileWallet()
  const [refreshing, setRefreshing] = useState(false)
  const [overview, setOverview] = useState<WalletOverviewResponse | null>(null)

  const walletBase58 = toBase58Str(account?.address)
  const walletPubkey = useMemo(() => (walletBase58 ? toPubkey(walletBase58) : undefined), [walletBase58])

  const invalidateBalance = useGetBalanceInvalidate({ address: walletPubkey as never })
  const invalidateTokenAccounts = useGetTokenAccountsInvalidate({ address: walletPubkey as never })

  useEffect(() => {
    let active = true
    if (!walletBase58) return
    void fetchWalletOverview(walletBase58, 'KES')
      .then((res) => {
        if (active) setOverview(res)
      })
      .catch(() => {
        if (active) setOverview(null)
      })
    return () => {
      active = false
    }
  }, [walletBase58])

  const effectiveOverview = walletBase58 ? overview : null

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const tasks: Promise<unknown>[] = [invalidateBalance(), invalidateTokenAccounts()]
      if (walletBase58) {
        tasks.push(
          fetchWalletOverview(walletBase58, 'KES')
            .then(setOverview)
            .catch(() => setOverview(null)),
        )
      }
      await Promise.all(tasks)
    } finally {
      setRefreshing(false)
    }
  }, [invalidateBalance, invalidateTokenAccounts, walletBase58])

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
          <AppView style={{ marginTop: 16, alignItems: 'center' }}>
            <AccountUiButtons />
          </AppView>

          {effectiveOverview ? (
            <View style={styles.cgCard}>
              <Text style={styles.cgTitle}>CoinGecko Wallet Portfolio (KES / USD)</Text>
              <Text style={styles.cgTotal}>
                KES {effectiveOverview.totalFiat.toLocaleString()} (${effectiveOverview.totalUsd.toFixed(2)} USD)
              </Text>
              <Text style={styles.cgMeta}>
                Indexed SPL Balances: {effectiveOverview.holdingsCount} • $SKR Balance:{' '}
                {effectiveOverview.seekerPerks.hasSkr ? effectiveOverview.seekerPerks.skrBalance.toFixed(2) : '0'}
              </Text>
              <CoinGeckoAttribution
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
            Connect Phantom, Solflare, Seeker Seed Vault, or Solana Mobile Fake Wallet to view balances, claim Devnet
            airdrops, and sign SokoPay settlements.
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
    backgroundColor: '#111623',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  cgTitle: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  cgTotal: { color: '#10B981', fontSize: 20, fontWeight: '900' },
  cgMeta: { color: '#CBD5E1', fontSize: 12 },
})
