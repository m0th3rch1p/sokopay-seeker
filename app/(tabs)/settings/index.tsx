import { SettingsUiCluster } from '@/components/settings/settings-ui-cluster'
import { AppText } from '@/components/app-text'
import { SettingsAppConfig } from '@/components/settings/settings-app-config'
import { SettingsUiAccount } from '@/components/settings/settings-ui-account'
import { CoinGeckoAttribution } from '@/components/coingecko-attribution'
import { PROXY_BASE_URL } from '@/lib/sokopay-api'
import { AppPage } from '@/components/app-page'

export default function TabSettingsScreen() {
  return (
    <AppPage>
      <SettingsUiAccount />
      <SettingsAppConfig />
      <SettingsUiCluster />
      <AppText type="default" style={{ opacity: 0.7, fontSize: 13 }}>
        Zero-key Cloudflare CoinGecko Proxy: {PROXY_BASE_URL}
      </AppText>
      <AppText type="default" style={{ opacity: 0.65, fontSize: 12.5 }}>
        Android Share-Sheet &amp; solana: deep-link handler enabled — share any contract address or Solana Pay URI from
        X, Telegram, or WhatsApp directly to SokoPay Shield.
      </AppText>
      <CoinGeckoAttribution />
    </AppPage>
  )
}
