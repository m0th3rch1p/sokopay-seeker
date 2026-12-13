import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function patchFile(relPath, transform) {
  const fullPath = path.join(rootDir, relPath)
  if (!fs.existsSync(fullPath)) return
  const before = fs.readFileSync(fullPath, 'utf8')
  const after = transform(before)
  if (after !== before) {
    fs.writeFileSync(fullPath, after, 'utf8')
    console.log(`[patch-agp9] patched ${relPath}`)
  }
}

// 1. react-native-snackbar: AGP 9 forbids proguard-android.txt and requires explicit namespace
patchFile('node_modules/react-native-snackbar/android/build.gradle', (src) => {
  let out = src.replace(
    "getDefaultProguardFile('proguard-android.txt')",
    "getDefaultProguardFile('proguard-android-optimize.txt')",
  )
  if (!out.includes('namespace ')) {
    out = out.replace('android {\n', "android {\n    namespace 'com.azendoo.reactnativesnackbar'\n")
  }
  return out
})

patchFile('node_modules/react-native-snackbar/android/src/main/AndroidManifest.xml', (src) =>
  src.replace(/\s*package="com\.azendoo\.reactnativesnackbar"/, ''),
)

// 2. @solana-mobile/mobile-wallet-adapter-protocol: AGP 9 requires explicit namespace + buildFeatures.buildConfig
patchFile('node_modules/@solana-mobile/mobile-wallet-adapter-protocol/android/build.gradle', (src) => {
  let out = src
  if (!out.includes('namespace ')) {
    out = out.replace(
      'android {\n',
      "android {\n  namespace 'com.solanamobile.mobilewalletadapter.reactnative'\n  buildFeatures {\n    buildConfig true\n  }\n",
    )
  }
  return out
})

patchFile(
  'node_modules/@solana-mobile/mobile-wallet-adapter-protocol/android/src/main/AndroidManifest.xml',
  (src) => src.replace(/\s*package="com\.solanamobile\.mobilewalletadapter\.reactnative"/, ''),
)
