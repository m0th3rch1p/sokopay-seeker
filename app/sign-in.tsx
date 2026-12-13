import { router } from 'expo-router'
import { useAuth } from '@/components/auth/auth-provider'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { PROXY_BASE_URL } from '@/lib/sokopay-api'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useEffect, useState } from 'react'
import { showError } from '@/utils/show-error'

export default function SignIn() {
  const { signIn, enterGuestMode } = useAuth()
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [proxyMode, setProxyMode] = useState<'analyst_live' | 'demo_fallback' | undefined>('analyst_live')

  useEffect(() => {
    let active = true
    void fetch(`${PROXY_BASE_URL}/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { mode?: 'analyst_live' | 'demo_fallback' } | null) => {
        if (active && d?.mode) setProxyMode(d.mode)
      })
      .catch(() => null)
    return () => {
      active = false
    }
  }, [])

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
          <View style={styles.topRow}>
            <View style={styles.badge}>
              <View style={styles.liveDot} />
              <Text style={styles.badgeText}>SOLANA MOBILE · SEEKER NATIVE</Text>
            </View>
            <Text style={styles.verText}>v1.4</Text>
          </View>

          <Text style={styles.title}>SokoPay</Text>
          <Text style={styles.subtitle}>
            Local-fiat QR checkout, best-token wallet routing, and Android Share-Sheet safety verification across 51M+
            Solana assets—settled natively through Mobile Wallet Adapter.
          </Text>

          <View style={styles.pillars}>
            <View style={styles.pillar}>
              <Text style={styles.pillarNum}>01</Text>
              <View style={styles.pillarBody}>
                <Text style={styles.pillarTitle}>Wallet Best-Token Payment Router</Text>
                <Text style={styles.pillarDesc}>
                  Scores your holdings via CoinGecko Balances and settles KES/NGN/USD merchant bills via direct USDC or
                  Jupiter Swap V2 + Solana Pay reference.
                </Text>
              </View>
            </View>

            <View style={styles.pillar}>
              <Text style={styles.pillarNum}>02</Text>
              <View style={styles.pillarBody}>
                <Text style={styles.pillarTitle}>Share-Sheet &amp; Camera Safety Shield</Text>
                <Text style={styles.pillarDesc}>
                  Share any Pump.fun or DexScreener link from X/WhatsApp to inspect Token-2022 extensions, 24h OHLCV
                  candles, and non-LP whale concentration before buying.
                </Text>
              </View>
            </View>

            <View style={styles.pillar}>
              <Text style={styles.pillarNum}>03</Text>
              <View style={styles.pillarBody}>
                <Text style={styles.pillarTitle}>Live POS Soundbox &amp; Seeker Perks</Text>
                <Text style={styles.pillarDesc}>
                  Auto-confirms merchant Solana Pay reference keys in under 1s, supports NFC NDEF tap-to-pay, and
                  verifies on-chain $SKR &amp; Seeker Genesis Token perks.
                </Text>
              </View>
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
            <Text style={styles.secondaryBtnText}>Explore Live Shield &amp; POS First</Text>
          </Pressable>

          <CoinGeckoAttribution mode={proxyMode} endpointsCount={10} />
        </View>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#080B11' },
  safe: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 16 },
  hero: { marginTop: 12, gap: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#101827',
    borderColor: '#243249',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
  badgeText: { color: '#93C5FD', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.7 },
  verText: { color: '#64748B', fontSize: 11.5, fontWeight: '700' },
  title: { color: '#F8FAFC', fontSize: 38, fontWeight: '900', letterSpacing: -1.1 },
  subtitle: { color: '#94A3B8', fontSize: 14, lineHeight: 20.5 },
  pillars: { marginTop: 6, gap: 10 },
  pillar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: '#0E131E',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
  },
  pillarNum: {
    color: '#10B981',
    fontSize: 12,
    fontWeight: '900',
    backgroundColor: '#052E22',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    overflow: 'hidden',
    marginTop: 1,
  },
  pillarBody: { flex: 1, gap: 3 },
  pillarTitle: { color: '#F1F5F9', fontSize: 13.5, fontWeight: '800' },
  pillarDesc: { color: '#94A3B8', fontSize: 12, lineHeight: 17.5 },
  actions: { gap: 10, marginBottom: 4 },
  primaryBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: '#04241A', fontSize: 15.5, fontWeight: '900' },
  secondaryBtn: {
    backgroundColor: '#111726',
    borderColor: '#263147',
    borderWidth: 1,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontSize: 13.5, fontWeight: '700' },
})
