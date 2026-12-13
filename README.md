# SokoPay — Seeker Native QR POS, Wallet Payment Router & Share-Sheet Token Shield

> **M-Pesa Till convenience for 51M+ Solana tokens:** Merchants price in local fiat (**KES**, NGN, UGX, TZS, USD) using spec-compliant Solana Pay USDC QRs; payers scan to route the **cheapest, lowest-slippage token in their wallet** via CoinGecko Wallet Balances; and any token CA or DexScreener/Pump.fun link shared from **Android X, Telegram, or WhatsApp** opens directly into a **9-check CoinGecko + Solana RPC Token-2022 Safety Shield** with 1-tap **Mobile Wallet Adapter** settlement and offline-verifiable Solana Memo receipts.

- **Track:** CoinGecko *Long Tail* Hackathon — **Solana Mobile (Seeker Mobile Apps)**
- **Live CoinGecko Analyst Proxy:** `https://sokopay-coingecko-proxy.binasta.workers.dev` *(zero API keys ever bundled in APK or repo)*
- **Installable Release-Signed APK (`v1.3.0`, `arm64-v8a` + `x86_64`, zero keys):** [Download `sokopay-seeker-v1.3.0.apk`](https://github.com/m0th3rch1p/sokopay-seeker/releases/download/v1.3.0/sokopay-seeker-v1.3.0.apk)
- **Demo Video (≤ 3:00):** `[ATTACH_PUBLIC_DEMO_VIDEO_URL]`

---

## Screenshots (Captured Live on Physical Android Hardware)

| Sign-In & MWA Hero | Android Share-Sheet → Safety Shield | Solana Pay Checkout & Payment Router | Merchant Till POS (`reference` Soundbox) |
| :---: | :---: | :---: | :---: |
| ![Sign-In Hero](docs/screenshots/01-signin-hero.png) | ![Share-Sheet Safety Shield](docs/screenshots/02-share-sheet-safety-shield.png) | ![Merchant Checkout & Router](docs/screenshots/03-merchant-checkout-router.png) | ![Merchant Till POS](docs/screenshots/04-merchant-till-pos.png) |

---

## Why This Only Makes Sense on a Phone (Android-OS Moat)

1. **Android System Share-Sheet, NFC Tap-to-Pay & `solana:` Intent Handler (`plugins/with-android-share-intent.js`):** Highlight or share *any* Solana contract address, Pump.fun/DexScreener/Solscan link, or `solana:` payment URI from **X, Telegram, or WhatsApp** → tap **"Check & Pay with SokoPay"** — OR physically tap an **NFC NDEF tag** (`ACTION_NDEF_DISCOVERED` for `solana:`/`sokopay:`) to wake SokoPay directly into Checkout or the 9-check Safety Shield. Impossible in a browser tab or PWA.
2. **Live Two-Sided Solana Pay `reference`-Key Soundbox + Best-Token Wallet Router:** Merchant POS attaches a unique ephemeral Solana Pay `reference` key to every KES/USD bill QR and polls `getSignaturesForAddress(reference)` every 2.5s—the instant a customer signs via MWA (~400ms), the Merchant POS automatically flips emerald green (`"✓ PAYMENT RECEIVED ON SOLANA"`), vibrates, and saves the receipt. On the payer side, SokoPay pulls the payer's holdings via CoinGecko `/onchain/wallets/{address}/balances?networks=solana`, scores each token's realizable exit liquidity & slippage, and routes straight into **Direct SPL USDC (`createTransferCheckedInstruction`)**, **In-App MWA Jupiter Swap V2 (`/v1/swap-to-merchant`)**, or **Devnet SOL + Reference Memo** while blocking illiquid dust traps.
3. **Camera-First "Scan Before You Buy" Token-2022 Safety Shield:** Point the native camera at any token QR or share a CA to run 9 live checks—including **Solana RPC Token-2022** inspection (`mintAuthority`, `freezeAuthority`, `permanentDelegate`, `transferFeeConfig` transfer-tax rug check, `scaledUiAmountConfig` xStocks RWA badge), **DEX pool-vault exclusion** on Top-10 holders, and **24h Hourly OHLCV** flash-dump candle detection.
4. **Offline-First Receipts + Seeker `$SKR`/SGT Perks:** Every signed payment or safety stamp writes an immutable **Solana Memo Program** receipt (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) persisted locally via AsyncStorage, while Merchant POS checks connected wallets on-chain for **`$SKR`** (`SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3`) and the **Seeker Genesis Token** Token-2022 group (`GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`).

---

## How CoinGecko API is Used

All CoinGecko traffic is routed through our Cloudflare Worker proxy ([proxy/src/index.ts](proxy/src/index.ts)) so **zero API keys ever touch the Android APK or Git history**:

| App Feature | CoinGecko Endpoint (via Cloudflare Proxy) | Code Reference |
|---|---|---|
| Live KES / NGN / UGX / TZS / USD FX & SOL rates | `GET /api/v3/simple/price` | `proxy/src/index.ts` (`/v1/fx`) |
| Wallet Best-Token Payment Router *(Dec 1 Analyst)* | `GET /api/v3/onchain/wallets/{address}/balances?networks=solana` | `proxy/src/index.ts` (`/v1/wallet/:address/route-payment`) |
| Wallet KES Portfolio & PnL *(Analyst)* | `GET /api/v3/onchain/wallets/{address}/balances` & `/pnl` | `proxy/src/index.ts` (`/v1/wallet/:address/overview`) |
| Token price, FDV, volume & total liquidity | `GET /api/v3/onchain/networks/solana/tokens/{address}` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Security GT Score & token metadata | `GET /api/v3/onchain/networks/solana/tokens/{address}/info` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Pool age & DEX LP vault filtering | `GET /api/v3/onchain/networks/solana/tokens/{address}/pools` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| 24h Hourly OHLCV flash-dump & volatility check | `GET /api/v3/onchain/networks/solana/pools/{pool}/ohlcv/hour` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Non-LP Top-10 whale concentration *(Analyst)* | `GET /api/v3/onchain/networks/solana/tokens/{address}/top_holders` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| 24h buy/sell pressure imbalance *(Analyst)* | `GET /api/v3/onchain/networks/solana/tokens/{address}/trades` | `proxy/src/index.ts` (`/v1/token/:mint/audit`) |
| Liquid Solana pool discovery in KES *(Analyst)* | `GET /api/v3/onchain/pools/megafilter?networks=solana` | `proxy/src/index.ts` (`/v1/discover`) |

**Attribution:** Every screen displays clickable `"Data provided by CoinGecko API"` attribution linking directly to [coingecko.com/en/api](https://www.coingecko.com/en/api) (`components/coingecko-attribution.tsx`).

---

## How Solana Mobile is Used

- **Official Native Scaffold:** Created with `npx solana-mobile@latest create sokopay-seeker --template expo-web3js-wallet` (native React Native / Expo Android build — zero PWAs, webshells, or Bubblewrap wrappers).
- **Hardened Mobile Wallet Adapter (MWA):** Uses `@wallet-ui/react-native-web3js` (`connect()` + `signAndSendTransactions`), AsyncStorage PublicKey rehydration guard (`lib/pubkey.ts`), **automatic 0.5 SOL Devnet airdrop** for freshly generated 0-SOL Fake Wallets (with 1-tap `faucet.solana.com` fallback if rate-limited), and real SPL Token `createTransferCheckedInstruction` + Solana Memo v2 settlement (`lib/solana-pay.ts`).
- **Native Android OS & Hardware Integration:** Android `ACTION_SEND` Share-Sheet, hardware NFC `ACTION_NDEF_DISCOVERED`, & `solana:` URI deep-link plugin (`plugins/with-android-share-intent.js`), throttled back-camera QR scanner (`expo-camera` with `recordAudioAndroid: false`), tactile haptics (`expo-haptics`), offline receipt storage (`AsyncStorage`), blocked `SEND_SMS`/`CALL_PHONE`/`SYSTEM_ALERT_WINDOW`/`RECORD_AUDIO` permissions (`app.json`), and Solana dApp Store manifest (`publishing/config.yaml`).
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
