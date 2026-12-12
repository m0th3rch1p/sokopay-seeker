import { Tabs } from 'expo-router'
import React from 'react'
import { UiIconSymbol } from '@/components/ui/ui-icon-symbol'

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#0D111C',
          borderTopColor: '#1E293B',
        },
        tabBarActiveTintColor: '#10B981',
        tabBarInactiveTintColor: '#64748B',
      }}
    >
      <Tabs.Screen name="index" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen
        name="scan"
        options={{
          title: 'Scan & Pay',
          tabBarIcon: ({ color }) => <UiIconSymbol size={24} name="qrcode.viewfinder" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="pos"
        options={{
          title: 'Till POS',
          tabBarIcon: ({ color }) => <UiIconSymbol size={24} name="creditcard.fill" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: 'Receipts',
          tabBarIcon: ({ color }) => <UiIconSymbol size={24} name="doc.text.fill" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: 'Wallet',
          tabBarIcon: ({ color }) => <UiIconSymbol size={24} name="wallet.pass.fill" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color }) => <UiIconSymbol size={24} name="gearshape.fill" color={color as string} />,
        }}
      />
      <Tabs.Screen name="demo" options={{ tabBarItemStyle: { display: 'none' } }} />
    </Tabs>
  )
}
