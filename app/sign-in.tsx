import { router } from 'expo-router'
import { useAuth } from '@/components/auth/auth-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useState } from 'react'
import { showError } from '@/utils/show-error'

export default function SignIn() {
  const { signIn, enterGuestMode } = useAuth()
  const [isSigningIn, setIsSigningIn] = useState(false)

  async function handleSignIn() {
    if (isSigningIn) return
    setIsSigningIn(true)
    try {
      await signIn()
      router.replace('/(tabs)/scan')
    } catch (error) {
      showError('Wallet connection cancelled or failed', error)
    } finally {
      setIsSigningIn(false)
    }
  }

  function handleExploreDemo() {
    enterGuestMode()
    router.replace('/(tabs)/scan')
  }

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.hero}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>SOLANA MOBILE • SEEKER NATIVE</Text>
          </View>
          <Text style={styles.title}>SokoPay</Text>
          <Text style={styles.subtitle}>
            M-Pesa convenience for 51M+ Solana tokens. Scan any merchant QR or token mint for an instant rug & liquidity
            verdict, priced in KES and settled on-chain via Mobile Wallet Adapter.
          </Text>

          <View style={styles.pillars}>
            <View style={styles.pillar}>
              <Text style={styles.pillarTitle}>1. Scan Before You Pay</Text>
              <Text style={styles.pillarDesc}>Live CoinGecko liquidity, pool age, holder concentration & GT score</Text>
            </View>
            <View style={styles.pillar}>
              <Text style={styles.pillarTitle}>2. Local Fiat KES Till POS</Text>
              <Text style={styles.pillarDesc}>Merchants price in KES, NGN, UGX or USD and generate Solana Pay QRs</Text>
            </View>
            <View style={styles.pillar}>
              <Text style={styles.pillarTitle}>3. 1-Tap MWA & Offline Receipts</Text>
              <Text style={styles.pillarDesc}>On-chain Solana Memo proofs + $SKR / Seeker Genesis Merchant badge</Text>
            </View>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            style={[styles.primaryBtn, isSigningIn && styles.btnDisabled]}
            disabled={isSigningIn}
            onPress={() => void handleSignIn()}
          >
            <Text style={styles.primaryBtnText}>
              {isSigningIn ? 'Connecting via MWA...' : 'Connect Solana Wallet (MWA)'}
            </Text>
          </Pressable>

          <Pressable style={styles.secondaryBtn} onPress={handleExploreDemo}>
            <Text style={styles.secondaryBtnText}>Explore Live Shield & POS First</Text>
          </Pressable>

          <CoinGeckoAttribution />
        </View>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0D14' },
  safe: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 16 },
  hero: { marginTop: 18, gap: 14 },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#172554',
    borderColor: '#3B82F6',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeText: { color: '#93C5FD', fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  title: { color: '#FFFFFF', fontSize: 40, fontWeight: '900', letterSpacing: -1 },
  subtitle: { color: '#CBD5E1', fontSize: 15, lineHeight: 22 },
  pillars: { marginTop: 8, gap: 10 },
  pillar: {
    backgroundColor: '#121726',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 3,
  },
  pillarTitle: { color: '#10B981', fontSize: 14, fontWeight: '800' },
  pillarDesc: { color: '#94A3B8', fontSize: 12.5, lineHeight: 18 },
  actions: { gap: 10, marginBottom: 4 },
  primaryBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: '#052E16', fontSize: 16, fontWeight: '900' },
  secondaryBtn: {
    backgroundColor: '#161B2E',
    borderColor: '#334155',
    borderWidth: 1,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontSize: 14, fontWeight: '700' },
})
