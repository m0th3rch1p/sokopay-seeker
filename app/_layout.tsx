import { PortalHost } from '@rn-primitives/portal'
import { useFonts } from 'expo-font'
import * as Linking from 'expo-linking'
import { router, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import { useCallback, useEffect, useRef } from 'react'
import * as SplashScreen from 'expo-splash-screen'
import { View } from 'react-native'
import { useTrackLocations } from '@/hooks/use-track-locations'
import { AppSplashController } from '@/components/app-splash-controller'
import { useAuth } from '@/components/auth/auth-provider'
import { extractCustomSchemeParam } from '@/lib/solana-pay'

SplashScreen.preventAutoHideAsync()

export default function RootLayout() {
  useTrackLocations((pathname, params) => {
    console.log(`Track ${pathname}`, { params })
  })
  const [loaded] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  })

  const onLayoutRootView = useCallback(async () => {
    if (loaded) {
      await SplashScreen.hideAsync()
    }
  }, [loaded])

  if (!loaded) {
    return null
  }

  return (
    <View style={{ flex: 1 }} onLayout={onLayoutRootView}>
      <AppProviders>
        <AppSplashController />
        <RootNavigator />
        <StatusBar style="auto" />
      </AppProviders>
      <PortalHost />
    </View>
  )
}

function RootNavigator() {
  const { isAuthenticated, enterGuestMode } = useAuth()
  const initialHandledRef = useRef(false)
  const isAuthRef = useRef(isAuthenticated)

  useEffect(() => {
    isAuthRef.current = isAuthenticated
  }, [isAuthenticated])

  // Handle Android Share-Sheet (ACTION_SEND), NFC Tap-to-Pay (ACTION_NDEF_DISCOVERED), & solana: deep links
  useEffect(() => {
    const handleIncomingUrl = (rawUrl: string | null) => {
      if (!rawUrl) return
      const low = rawUrl.toLowerCase()
      if (low.startsWith('solana:') || low.startsWith('sokopay://scan')) {
        if (!isAuthRef.current) {
          enterGuestMode()
        }
        // Pure regex extraction — never relies on Hermes custom-scheme new URL().searchParams
        const payload = low.startsWith('sokopay://scan')
          ? extractCustomSchemeParam(rawUrl, 'payload') || extractCustomSchemeParam(rawUrl, 'mint') || rawUrl
          : rawUrl
        setTimeout(() => {
          router.replace({ pathname: '/(tabs)/scan', params: { payload } })
        }, 60)
      }
    }

    if (!initialHandledRef.current) {
      initialHandledRef.current = true
      void Linking.getInitialURL().then(handleIncomingUrl)
    }
    const sub = Linking.addEventListener('url', (event) => handleIncomingUrl(event.url))
    return () => sub.remove()
  }, [enterGuestMode])

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="+not-found" />
      </Stack.Protected>
      <Stack.Protected guard={!isAuthenticated}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  )
}
