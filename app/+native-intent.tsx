/**
 * Expo Router native deep-link & Android Share-Sheet redirector.
 * Catches `solana:...` URIs and `sokopay://scan?payload=...` rewritten from Android ACTION_SEND
 * and routes directly into the SokoPay Shield & Payment Router tab.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const raw = (path || '').trim()
  if (!raw) return path

  if (raw.toLowerCase().startsWith('solana:')) {
    return `/(tabs)/scan?payload=${encodeURIComponent(raw)}`
  }

  if (raw.toLowerCase().startsWith('sokopay://scan') || raw.startsWith('/scan')) {
    const qIdx = raw.indexOf('?')
    const query = qIdx >= 0 ? raw.slice(qIdx) : ''
    return `/(tabs)/scan${query}`
  }

  return path
}
