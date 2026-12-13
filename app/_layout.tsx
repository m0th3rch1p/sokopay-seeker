import { PortalHost } from '@rn-primitives/portal'
import { useFonts } from 'expo-font'
import * as Linking from 'expo-linking'
import { router, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import { useCallback, useEffect } from 'react'
import * as SplashScreen from 'expo-splash-screen'
import { View } from 'react-native'
import { useTrackLocations } from '@/hooks/use-track-locations'
import { AppSplashController } from '@/components/app-splash-controller'
import { useAuth } from '@/components/auth/auth-provider'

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

  // Handle Android Share-Sheet (ACTION_SEND -> sokopay://scan?payload=...) & solana: deep links
  useEffect(() => {
    const handleIncomingUrl = (rawUrl: string | null) => {
      if (!rawUrl) return
      const low = rawUrl.toLowerCase()
      if (low.startsWith('solana:') || low.startsWith('sokopay://scan')) {
        if (!isAuthenticated) {
          enterGuestMode()
        }
        let payload = rawUrl
        if (low.startsWith('sokopay://scan')) {
          try {
            const parsed = new URL(rawUrl)
            payload = parsed.searchParams.get('payload') || rawUrl
          } catch {
            payload = rawUrl
          }
        }
        setTimeout(() => {
          router.replace({ pathname: '/(tabs)/scan', params: { payload } })
        }, 60)
      }
    }

    void Linking.getInitialURL().then(handleIncomingUrl)
    const sub = Linking.addEventListener('url', (event) => handleIncomingUrl(event.url))
    return () => sub.remove()
  }, [enterGuestMode, isAuthenticated])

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
