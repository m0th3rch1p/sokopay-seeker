import { useSyncExternalStore } from 'react'
import { useColorScheme as useRNColorScheme } from 'react-native'

const emptySubscribe = () => () => {}

/**
 * Hydration-safe color scheme hook for web without setState-in-effect.
 */
export function useColorScheme() {
  const hasHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )
  const colorScheme = useRNColorScheme()
  return hasHydrated ? colorScheme : 'light'
}
