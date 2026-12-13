import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Polygon, Polyline, Stop } from 'react-native-svg'

function fmtCompactPrice(v: number): string {
  if (!Number.isFinite(v)) return 'n/a'
  if (v >= 1000) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
  if (v >= 0.01) return `$${v.toFixed(4)}`
  return `$${v.toPrecision(3)}`
}

/**
 * Native 24-Hour OHLCV SVG Sparkline powered directly by CoinGecko hourly pool candles.
 * Zero extra dependencies (uses react-native-svg already bundled with the app).
 */
export function SparklineChart({
  closes,
  change24hPct,
  worstHourlyDropPct,
}: {
  closes?: number[]
  change24hPct: number | null
  worstHourlyDropPct?: number | null
}) {
  if (!closes || closes.length < 2) return null

  const width = 288
  const height = 56
  const padX = 2
  const padY = 6
  const minVal = Math.min(...closes)
  const maxVal = Math.max(...closes)
  const span = maxVal - minVal || minVal * 0.01 || 1

  const coords = closes.map((val, i) => {
    const x = padX + (i / (closes.length - 1)) * (width - padX * 2)
    const y = height - padY - ((val - minVal) / span) * (height - padY * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })

  const first = closes[0]
  const last = closes[closes.length - 1]
  const derivedDelta = first > 0 ? ((last - first) / first) * 100 : 0
  const delta = change24hPct !== null ? change24hPct : derivedDelta
  const isPositive = delta >= 0
  const strokeColor = isPositive ? '#10B981' : '#F43F5E'
  const gradId = isPositive ? 'sparkUp' : 'sparkDown'

  const linePoints = coords.join(' ')
  const areaPoints = `${padX},${height - padY} ${linePoints} ${(width - padX).toFixed(1)},${height - padY}`

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>24H HOURLY OHLCV (COINGECKO)</Text>
        <Text style={[styles.delta, { color: strokeColor }]}>
          {delta >= 0 ? '+' : ''}
          {delta.toFixed(2)}%
        </Text>
      </View>

      <View style={styles.svgWrap}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
              <Stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </LinearGradient>
          </Defs>
          <Polygon points={areaPoints} fill={`url(#${gradId})`} />
          <Polyline
            points={linePoints}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </View>

      <View style={styles.footer}>
        <Text style={styles.rangeText}>
          Low {fmtCompactPrice(minVal)} · High {fmtCompactPrice(maxVal)}
        </Text>
        {worstHourlyDropPct !== null && worstHourlyDropPct !== undefined ? (
          <Text style={styles.rangeText}>Worst 1h: {worstHourlyDropPct.toFixed(1)}%</Text>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#0A0E17',
    borderColor: '#1C2436',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: '#64748B',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  delta: {
    fontSize: 12,
    fontWeight: '800',
  },
  svgWrap: {
    width: '100%',
    height: 56,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rangeText: {
    color: '#94A3B8',
    fontSize: 10.5,
    fontWeight: '600',
  },
})
