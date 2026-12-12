import { createContext, type PropsWithChildren, use, useMemo, useState } from 'react'
import { SignInOutput, useMobileWallet } from '@wallet-ui/react-native-web3js'
import { AppConfig } from '@/constants/app-config'
import { useMutation } from '@tanstack/react-query'

export interface AuthState {
  isAuthenticated: boolean
  isWalletConnected: boolean
  isGuestMode: boolean
  isLoading: boolean
  signIn: () => Promise<SignInOutput>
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

function useSignInMutation() {
  const { signIn } = useMobileWallet()

  return useMutation({
    mutationFn: async () =>
      await signIn({
        uri: AppConfig.uri,
      }),
  })
}

export function AuthProvider({ children }: PropsWithChildren) {
  const { accounts, disconnect } = useMobileWallet()
  const signInMutation = useSignInMutation()
  const [isGuestMode, setIsGuestMode] = useState(false)

  const isWalletConnected = (accounts?.length ?? 0) > 0

  const value: AuthState = useMemo(
    () => ({
      signIn: async () => {
        const res = await signInMutation.mutateAsync()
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
      isLoading: signInMutation.isPending,
    }),
    [disconnect, isGuestMode, isWalletConnected, signInMutation],
  )

  return <Context value={value}>{children}</Context>
}
