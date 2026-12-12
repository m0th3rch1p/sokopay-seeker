import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { ComponentProps } from 'react'
import { OpaqueColorValue, type StyleProp, type TextStyle } from 'react-native'

const MAPPING = {
  'gearshape.fill': 'settings',
  'wallet.pass.fill': 'account-balance-wallet',
  'ladybug.fill': 'bug-report',
  'qrcode.viewfinder': 'qr-code-scanner',
  'creditcard.fill': 'point-of-sale',
  'doc.text.fill': 'receipt-long',
} as const satisfies Record<string, ComponentProps<typeof MaterialIcons>['name']>

export type UiIconSymbolName = keyof typeof MAPPING

export function UiIconSymbol({
  name,
  size = 24,
  color,
  style,
}: {
  name: UiIconSymbolName
  size?: number
  color: string | OpaqueColorValue
  style?: StyleProp<TextStyle>
}) {
  return <MaterialIcons color={color} size={size} name={MAPPING[name]} style={style} />
}
