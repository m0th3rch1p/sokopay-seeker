import AsyncStorage from '@react-native-async-storage/async-storage'
import type { RiskLevel } from './sokopay-api'

const STORAGE_KEY = 'sokopay.receipts.v1'

export interface SokoReceipt {
  id: string
  kind: 'payment' | 'audit_stamp'
  signature: string
  clusterId: string
  fiatCode: string
  amountFiat: number | null
  amountSol: number | null
  tokenSymbol: string
  tokenMint: string
  /** Null when no safety check ran, as with payments */
  verdict: RiskLevel | null
  score: number | null
  recipient?: string
  label?: string
  memo: string
  createdAt: string
}

export async function listReceipts(): Promise<SokoReceipt[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SokoReceipt[]) : []
  } catch {
    return []
  }
}

export async function appendReceipt(receipt: Omit<SokoReceipt, 'id' | 'createdAt'>): Promise<SokoReceipt> {
  const entry: SokoReceipt = {
    ...receipt,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  }
  const existing = await listReceipts()
  const updated = [entry, ...existing].slice(0, 100)
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
  return entry
}

export async function clearReceipts(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY)
}

export function summarizeReceipts(receipts: SokoReceipt[]): {
  totalCount: number
  paymentCount: number
  totalKesSettled: number
} {
  let paymentCount = 0
  let totalKesSettled = 0
  // One phone can be both shop and customer in a demo. The same transaction counts once.
  const counted = new Set<string>()
  for (const r of receipts) {
    if (r.kind === 'payment' && !counted.has(r.signature)) {
      counted.add(r.signature)
      paymentCount += 1
      if (r.fiatCode === 'KES' && r.amountFiat) {
        totalKesSettled += r.amountFiat
      }
    }
  }
  return {
    totalCount: receipts.length,
    paymentCount,
    totalKesSettled: Math.round(totalKesSettled * 100) / 100,
  }
}
