import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import * as WebBrowser from 'expo-web-browser'

export function CoinGeckoAttribution({
  mode,
  endpointsCount,
  compact = false,
}: {
  mode?: 'analyst_live' | 'demo_fallback'
  endpointsCount?: number
  compact?: boolean
}) {
  const isFallback = mode === 'demo_fallback'
  const dotColor = isFallback ? '#8DC63F' : '#10B981'
  // Say nothing about the data source until a response has told us what it was
  const statusLabel = mode ? (isFallback ? 'Public Fallback' : 'Analyst Proxy') : null

  if (compact) {
    return (
      <Pressable
        onPress={() => void WebBrowser.openBrowserAsync('https://www.coingecko.com/en/api')}
        style={styles.compactContainer}
      >
        <View style={[styles.compactDot, { backgroundColor: dotColor }]} />
        <Text style={styles.compactText}>Data by CoinGecko API{statusLabel ? ` (${statusLabel})` : ''} ↗</Text>
      </Pressable>
    )
  }

  return (
    <Pressable
      onPress={() => void WebBrowser.openBrowserAsync('https://www.coingecko.com/en/api')}
      style={styles.container}
    >
      <View style={styles.dotRow}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <Text style={styles.text}>Data provided by CoinGecko API</Text>
      </View>
      <Text style={styles.meta}>
        {statusLabel ?? 'Loading'}
        {endpointsCount ? ` · ${endpointsCount} live endpoints` : ''} · coingecko.com ↗
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  compactContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 6,
    backgroundColor: '#0D1320',
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  compactDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  compactText: {
    color: '#CBD5E1',
    fontSize: 10.5,
    fontWeight: '700',
  },
  container: {
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#0E1320',
    borderWidth: 1,
    borderColor: '#1E2638',
    gap: 3,
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  text: {
    color: '#E5E7EB',
    fontSize: 12,
    fontWeight: '700',
  },
  meta: {
    color: '#94A3B8',
    fontSize: 11,
  },
})
