const { withAndroidManifest, withMainActivity } = require('@expo/config-plugins')

/**
 * Android-OS-Only Moat Plugin for SokoPay Seeker:
 * 1. Registers Android System Share-Sheet (`ACTION_SEND` text/plain) -> "Check & Pay with SokoPay"
 *    so users can share ANY Solana contract address, Pump.fun/DexScreener link, or `solana:` QR
 *    directly from X, Telegram, or WhatsApp into SokoPay Safety Shield.
 * 2. Registers native `solana:` Solana Pay URI handler in AndroidManifest.
 * 3. Rewrites incoming `ACTION_SEND` `EXTRA_TEXT` inside `MainActivity.kt` into a `sokopay://scan?payload=...`
 *    VIEW intent so Expo Router opens the Scan & Pay Safety Shield immediately.
 */
function withSokoPayAndroidShareIntent(config) {
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0]
    if (!app?.activity) return cfg

    const mainActivity =
      app.activity.find((a) => a.$?.['android:name'] === '.MainActivity') || app.activity[0]
    if (!mainActivity) return cfg

    mainActivity['intent-filter'] = mainActivity['intent-filter'] || []

    const hasSend = mainActivity['intent-filter'].some((f) =>
      f.action?.some((a) => a.$?.['android:name'] === 'android.intent.action.SEND'),
    )
    if (!hasSend) {
      mainActivity['intent-filter'].push({
        $: { 'android:label': 'Check & Pay with SokoPay' },
        action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': 'text/plain' } }],
      })
    }

    const hasSolanaScheme = mainActivity['intent-filter'].some((f) =>
      f.data?.some((d) => d.$?.['android:scheme'] === 'solana'),
    )
    if (!hasSolanaScheme) {
      mainActivity['intent-filter'].push({
        $: { 'android:label': 'Pay via SokoPay' },
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        category: [
          { $: { 'android:name': 'android.intent.category.DEFAULT' } },
          { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
        ],
        data: [{ $: { 'android:scheme': 'solana' } }],
      })
    }

    return cfg
  })

  config = withMainActivity(config, (cfg) => {
    let src = cfg.modResults.contents

    if (!src.includes('import android.content.Intent')) {
      src = src.replace('import android.os.Bundle', 'import android.content.Intent\nimport android.net.Uri\nimport android.os.Bundle')
    }

    if (!src.includes('rewriteShareIntent')) {
      const helper = `
  private fun rewriteShareIntent(incoming: Intent?): Intent? {
    if (incoming != null && Intent.ACTION_SEND == incoming.action && "text/plain" == incoming.type) {
      val shared = incoming.getStringExtra(Intent.EXTRA_TEXT)?.trim()
      if (!shared.isNullOrEmpty()) {
        val deepUri = Uri.parse("sokopay://scan?payload=" + Uri.encode(shared))
        incoming.action = Intent.ACTION_VIEW
        incoming.data = deepUri
      }
    }
    return incoming
  }

  override fun onNewIntent(intent: Intent) {
    rewriteShareIntent(intent)
    super.onNewIntent(intent)
    setIntent(intent)
  }
`
      src = src.replace(
        'super.onCreate(null)',
        'rewriteShareIntent(intent)\n    super.onCreate(null)',
      )
      src = src.replace(
        'override fun getMainComponentName(): String = "main"',
        `${helper}\n  override fun getMainComponentName(): String = "main"`,
      )
    }

    cfg.modResults.contents = src
    return cfg
  })

  return config
}

module.exports = withSokoPayAndroidShareIntent
