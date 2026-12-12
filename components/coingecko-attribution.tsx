import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import * as WebBrowser from 'expo-web-browser'

export function CoinGeckoAttribution({
  mode,
  endpointsCount,
}: {
  mode?: 'analyst_live' | 'demo_fallback'
  endpointsCount?: number
}) {
  return (
    <Pressable
      onPress={() => void WebBrowser.openBrowserAsync('https://www.coingecko.com/en/api')}
      style={styles.container}
    >
      <View style={styles.dotRow}>
        <View style={[styles.dot, { backgroundColor: mode === 'analyst_live' ? '#10B981' : '#8DC63F' }]} />
        <Text style={styles.text}>Data provided by CoinGecko API</Text>
      </View>
      <Text style={styles.meta}>
        {mode === 'analyst_live' ? 'Analyst Proxy' : 'Public Fallback'}
        {endpointsCount ? ` • ${endpointsCount} live endpoints` : ''} • coingecko.com ↗
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  container: {
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#131622',
    borderWidth: 1,
    borderColor: '#24293D',
    gap: 3,
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  text: {
    color: '#E5E7EB',
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    color: '#9CA3AF',
    fontSize: 11,
  },
})
