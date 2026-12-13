import { createContext, type PropsWithChildren, use, useMemo, useState } from 'react'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { useMutation } from '@tanstack/react-query'

export interface AuthState {
  isAuthenticated: boolean
  isWalletConnected: boolean
  isGuestMode: boolean
  isLoading: boolean
  signIn: () => Promise<unknown>
  enterGuestMode: () => void
  signOut: () => Promise<void>
}

const Context = createContext<AuthState>({} as AuthState)

export function useAuth() {
  const value = use(Context)
  if (!value) {
    throw new Error('useAuth must be wrapped in a <AuthProvider />')
  }
  return value
}

/**
 * Uses MWA standard connect() so wallets without SIWS sign_in_result (including Fake Wallet
 * and older Seed Vault firmware) connect reliably without throwing "Sign in result not retrieved."
 */
function useConnectMutation() {
  const { connect } = useMobileWallet()

  return useMutation({
    mutationFn: async () => await connect(),
  })
}

export function AuthProvider({ children }: PropsWithChildren) {
  const { accounts, disconnect } = useMobileWallet()
  const connectMutation = useConnectMutation()
  const [isGuestMode, setIsGuestMode] = useState(false)

  const isWalletConnected = (accounts?.length ?? 0) > 0

  const value: AuthState = useMemo(
    () => ({
      signIn: async () => {
        const res = await connectMutation.mutateAsync()
        setIsGuestMode(false)
        return res
      },
      enterGuestMode: () => setIsGuestMode(true),
      signOut: async () => {
        setIsGuestMode(false)
        if (isWalletConnected) {
          await disconnect()
        }
      },
      isWalletConnected,
      isGuestMode,
      isAuthenticated: isWalletConnected || isGuestMode,
      isLoading: connectMutation.isPending,
    }),
    [disconnect, isGuestMode, isWalletConnected, connectMutation],
  )

  return <Context value={value}>{children}</Context>
}
