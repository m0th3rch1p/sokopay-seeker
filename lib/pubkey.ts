import { PublicKey } from '@solana/web3.js'

/**
 * Safely converts an MWA account address (which may be a PublicKey instance on first connect
 * OR a plain Base58 string after AsyncStorageCache rehydration on 2nd app launch) into a PublicKey.
 */
export function toPubkey(addr: PublicKey | string): PublicKey {
  if (addr instanceof PublicKey) return addr
  return new PublicKey(String(addr))
}

/**
 * Safely converts an MWA account address into a Base58 string without assuming .toBase58() exists.
 */
export function toBase58Str(addr: PublicKey | string | null | undefined): string {
  if (!addr) return ''
  if (typeof addr === 'string') return addr
  if (typeof addr.toBase58 === 'function') return addr.toBase58()
  return String(addr)
}
