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
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useCallback, useEffect, useState } from 'react'
import { useGetBalanceInvalidate } from '@/components/account/use-get-balance'
import { PublicKey } from '@solana/web3.js'
import { useGetTokenAccountsInvalidate } from '@/components/account/use-get-token-accounts'
import { WalletUiButtonConnect } from '@/components/solana/wallet-ui-button-connect'

export function AccountFeature() {
  const { account } = useMobileWallet()
  const [refreshing, setRefreshing] = useState(false)
  const [overview, setOverview] = useState<WalletOverviewResponse | null>(null)
  const invalidateBalance = useGetBalanceInvalidate({ address: account?.address as PublicKey })
  const invalidateTokenAccounts = useGetTokenAccountsInvalidate({ address: account?.address as PublicKey })

  const loadOverview = useCallback(async () => {
    if (!account?.address) {
      setOverview(null)
      return
    }
    try {
      const res = await fetchWalletOverview(account.address.toBase58(), 'KES')
      setOverview(res)
    } catch {
      setOverview(null)
    }
  }, [account?.address])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await Promise.all([invalidateBalance(), invalidateTokenAccounts(), loadOverview()])
    setRefreshing(false)
  }, [invalidateBalance, invalidateTokenAccounts, loadOverview])

  return (
    <AppPage>
      {account ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
        >
          <AppView style={{ alignItems: 'center', gap: 4 }}>
            <AccountUiBalance address={account.address} />
            <AppText style={{ opacity: 0.7 }}>{ellipsify(account.address.toString(), 8)}</AppText>
          </AppView>
          <AppView style={{ marginTop: 16, alignItems: 'center' }}>
            <AccountUiButtons />
          </AppView>

          {overview ? (
            <View style={styles.cgCard}>
              <Text style={styles.cgTitle}>CoinGecko Wallet Portfolio (KES / USD)</Text>
              <Text style={styles.cgTotal}>
                KES {overview.totalFiat.toLocaleString()} (${overview.totalUsd.toFixed(2)} USD)
              </Text>
              <Text style={styles.cgMeta}>
                Indexed SPL Balances: {overview.holdingsCount} • $SKR Balance:{' '}
                {overview.seekerPerks.hasSkr ? overview.seekerPerks.skrBalance.toFixed(2) : '0'}
              </Text>
              <CoinGeckoAttribution mode={overview.mode} endpointsCount={overview.endpointsUsed.length} />
            </View>
          ) : null}

          <AppView style={{ marginTop: 16, alignItems: 'center' }}>
            <AccountUiTokenAccounts address={account.address} />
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
