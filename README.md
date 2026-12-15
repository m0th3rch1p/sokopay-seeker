# SokoPay — Seeker Native QR POS, Wallet Payment Router & Share-Sheet Token Shield

> **M-Pesa Till convenience for 51M+ Solana tokens:** Merchants price in local fiat (**KES**, NGN, UGX, USD) using spec-compliant RFC 3986 Solana Pay USDC QRs; payers scan or tap NFC to route the **cheapest, lowest-slippage token in their wallet** via CoinGecko Wallet Balances (swap and payment in one transaction with one wallet approval, so the shop gets the exact bill in USDC or nothing moves); and any token CA or DexScreener/Pump.fun link shared from **Android X, Telegram, or WhatsApp** opens directly into a **9-check CoinGecko + Solana RPC Token-2022 Safety Shield** with a **native 24-hour SVG OHLCV sparkline**, **Realized/Unrealized KES PnL**, and offline-verifiable Solana Memo receipts.

- **Track:** CoinGecko *Long Tail* Hackathon — **Solana Mobile (Seeker Mobile Apps)**
- **Live CoinGecko Analyst Proxy (`v1.4.0`, 30s edge-cached):** `https://sokopay-coingecko-proxy.binasta.workers.dev` *(zero API keys ever bundled in APK or repo)*
- **Installable Release-Signed APK (`v1.4.0`, `versionCode 2`, `arm64-v8a` + `x86_64`, zero keys):** [Download `sokopay-seeker-v1.4.0.apk`](https://github.com/m0th3rch1p/sokopay-seeker/releases/download/v1.4.0/sokopay-seeker-v1.4.0.apk)
- **Demo Video (≤ 3:00):** `[ATTACH_PUBLIC_DEMO_VIDEO_URL]`

---

## Screenshots (Captured Live on Physical Android Hardware)

| Sign-In & MWA Hero (Analyst Proxy Live) | Android Share-Sheet → Safety Shield + 24h Sparkline | Solana Pay Checkout & Best-Token Router | Merchant Till POS (`reference` Soundbox & Beam) |
| :---: | :---: | :---: | :---: |
| ![Sign-In Hero](docs/screenshots/01-signin-hero.png) | ![Share-Sheet Safety Shield](docs/screenshots/02-share-sheet-safety-shield.png) | ![Merchant Checkout & Router](docs/screenshots/03-merchant-checkout-router.png) | ![Merchant Till POS](docs/screenshots/04-merchant-till-pos.png) |

---

## Why This Only Makes Sense on a Phone (Android-OS Moat)

1. **Android System Share-Sheet, NFC Tap-to-Pay & Native Bill Beaming (`plugins/with-android-share-intent.js`):** Highlight or share *any* Solana contract address, Pump.fun/DexScreener/Solscan link, or `solana:` payment URI from **X, Telegram, or WhatsApp** → tap **"Check & Pay with SokoPay"** — OR physically tap an **NFC NDEF tag** (`ACTION_NDEF_DISCOVERED` for `solana:`/`sokopay:`) to wake SokoPay directly into Checkout or the 9-check Safety Shield. Merchants can beam live RFC 3986 Solana Pay bills directly into Android's native `Share.share()` sheet. Impossible in a browser tab or PWA.
2. **A till that checks the money arrived + one-approval swap checkout:** Every bill QR carries its own Solana Pay `reference` key. The till looks that key up on-chain every 2.5 s and adds up what actually reached the shop's wallet ([lib/verify-payment.ts](lib/verify-payment.ts)). It turns green only when the full amount is there, and shows "Received X of Y" for a part payment. A transaction that merely mentions the reference changes nothing. On the payer side, SokoPay reads holdings from CoinGecko `/onchain/wallets/{address}/balances?networks=solana`, ranks them by estimated slippage, and pays a USDC bill with:
   - **USDC**, sent directly to the shop, or
   - **any other liquid token, including SOL**, in **one transaction** ([lib/atomic-checkout.ts](lib/atomic-checkout.ts)): Jupiter swaps the token to USDC, then the shop is paid the exact bill. Solana runs all of it or none of it, so a customer can't end up swapped but unpaid. The app simulates the transaction before it opens the wallet, and refuses a swap that costs over 5% more than the CoinGecko price.

   Look-alike tokens (for example one that calls itself USDC) and tokens with too little liquidity are blocked. **Swaps run on Mainnet. On Devnet, bills are paid in test SOL**, because Jupiter has no Devnet. No exchange rate is ever guessed: without a live CoinGecko rate the till shows no QR.
3. **Camera-First "Scan Before You Buy" Token-2022 Safety Shield + Native 24h OHLCV Sparkline:** Point the native camera at any token QR or share a CA to view a native `react-native-svg` 24-hour hourly price sparkline alongside 9 live checks—including **Solana RPC Token-2022** inspection (`mintAuthority`, `freezeAuthority`, `permanentDelegate`, `transferFeeConfig`, `scaledUiAmountConfig` xStocks RWA badge), **DEX pool-vault exclusion** on Top-10 holders, and **24h Hourly OHLCV** flash-dump candle detection.
4. **Wallet Realized & Unrealized KES PnL + Offline Receipts + Seeker `$SKR`/SGT Perks:** Wallet tab renders live CoinGecko Realized & Unrealized PnL in KES + USD (with a 1-tap Mainnet Analyst preview toggle for empty Devnet Fake Wallets), every signed payment/stamp writes an immutable **Solana Memo Program** receipt persisted offline via AsyncStorage, and Merchant POS verifies **`$SKR`** and **Seeker Genesis Token** (`GT22s89...`) on-chain.

---

## How CoinGecko API is Used

All CoinGecko traffic is routed through our edge-cached Cloudflare Worker proxy ([proxy/src/index.ts](proxy/src/index.ts)) so **zero API keys ever touch the Android APK or Git history**:

| App Feature | CoinGecko Endpoint (via Cloudflare Proxy) | Code Reference |
|---|---|---|
| Live KES / NGN / UGX / USD FX & SOL rates | `GET /api/v3/simple/price` | `proxy/src/index.ts` (`/v1/fx`) |
| Wallet Best-Token Payment Router *(Dec 1 Analyst)* | `GET /api/v3/onchain/wallets/{address}/balances?networks=solana` | `proxy/src/index.ts` (`/v1/wallet/:address/route-payment`) |
| Wallet KES Portfolio & Realized/Unrealized PnL *(Analyst)* | `GET /api/v3/onchain/wallets/{address}/balances` & `/pnl` | `proxy/src/index.ts` (`/v1/wallet/:address/overview`) |
| Token price, FDV, volume & total liquidity | `GET /api/v3/onchain/networks/solana/tokens/{address}` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Security GT Score & token metadata | `GET /api/v3/onchain/networks/solana/tokens/{address}/info` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Pool age & DEX LP vault filtering | `GET /api/v3/onchain/networks/solana/tokens/{address}/pools` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| 24h Hourly OHLCV Sparkline & flash-dump check | `GET /api/v3/onchain/networks/solana/pools/{pool}/ohlcv/hour` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Non-LP Top-10 whale concentration *(Analyst)* | `GET /api/v3/onchain/networks/solana/tokens/{address}/top_holders` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| 24h buy/sell pressure imbalance *(Analyst)* | `GET /api/v3/onchain/networks/solana/tokens/{address}/trades` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Liquid Solana pool discovery in KES *(Analyst)* | `GET /api/v3/onchain/pools/megafilter?networks=solana` | `proxy/src/index.ts` (`/v1/discover`) |

**Attribution:** Every screen displays visible above-the-fold clickable `"Data by CoinGecko API"` attribution linking directly to [coingecko.com/en/api](https://www.coingecko.com/en/api) (`components/coingecko-attribution.tsx`).

---

## How Solana Mobile is Used

- **Official Native Scaffold:** Created with `npx solana-mobile@latest create sokopay-seeker --template expo-web3js-wallet` (native React Native / Expo Android build — zero PWAs, webshells, or Bubblewrap wrappers).
- **Hardened Mobile Wallet Adapter (MWA):** Uses `@wallet-ui/react-native-web3js` (`connect()` + `signAndSendTransactions`), AsyncStorage PublicKey rehydration guard (`lib/pubkey.ts`), **automatic 0.5 SOL Devnet airdrop** for freshly generated 0-SOL Fake Wallets (with 1-tap `faucet.solana.com` fallback if rate-limited), and real SPL Token `createTransferCheckedInstruction` + Solana Pay `reference` + Solana Memo v2 settlement (`lib/solana-pay.ts`).
- **Native Android OS & Hardware Integration:** Android `ACTION_SEND` Share-Sheet, hardware NFC `ACTION_NDEF_DISCOVERED`, & `solana:` URI deep-link plugin (`plugins/with-android-share-intent.js`), throttled back-camera QR scanner (`expo-camera` with `recordAudioAndroid: false`), native `Share.share()` bill beaming, tactile haptics (`expo-haptics`), offline receipt storage (`AsyncStorage`), blocked `SEND_SMS`/`CALL_PHONE`/`SYSTEM_ALERT_WINDOW`/`RECORD_AUDIO` permissions (`app.json`), and Solana dApp Store manifest (`publishing/config.yaml`).
- **Seeker-Specific Perks:** On-chain `$SKR` SPL token balance and Token-2022 Seeker Genesis Token group verification (`lib/solana-pay.ts`).

---

## Built From Dec 1 Onwards

100% of this repository (`sokopay-seeker` native mobile app and `proxy/` Cloudflare Worker) was built fresh in **December 2026** specifically for the CoinGecko Long Tail hackathon.

---

## Setup & How to Run

### 1. Proxy Worker (Cloudflare)
```bash
cd proxy
cp .env.example .dev.vars
node --experimental-strip-types --test test/*.test.ts
npx wrangler dev
# Production deploy + secret:
# npx wrangler deploy && npx wrangler secret put COINGECKO_PRO_API_KEY
```

### 2. Native Android Mobile App
```bash
cp .env.example .env
npm install
npx tsc --noEmit
npm run lint:check
node --experimental-strip-types --test lib/solana-pay.test.ts proxy/test/safety-engine.test.ts
# Build standalone release APK (never .aab):
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
# Output: android/app/build/outputs/apk/release/app-release.apk
```

### 3. Verify Zero Leaked Keys in Compiled APK
```bash
unzip -p android/app/build/outputs/apk/release/app-release.apk assets/index.android.bundle | grep -E "CG-[A-Za-z0-9]{10,}" || echo "CLEAN: zero CoinGecko keys in APK"
```

---

*Market & on-chain data provided by [CoinGecko API](https://www.coingecko.com/en/api).*
