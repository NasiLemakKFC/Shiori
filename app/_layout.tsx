import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getCookieHeader, getDb } from '../src/db';
import { flushPendingSyncs } from '../src/features/trackers';
import { VaultAuthModal, useVaultAutoLock } from '../src/features/vault';
import { setCookieProvider } from '../src/sources';
import {
  useDownloadStore,
  useSettingsStore,
  useTrackerStore,
  useVaultStore,
} from '../src/store';
import { colors, layout, radii, spacing, typography } from '../src/theme/tokens';

function PrivacyShieldOverlay() {
  return (
    <View style={styles.privacyShield} pointerEvents="auto">
      <BlurView intensity={95} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={styles.privacyOpaqueVeil} />
      <View style={styles.privacyBadge}>
        <View style={styles.privacyIconCircle}>
          <Ionicons name="lock-closed" size={32} color={colors.vault} />
        </View>
        <Text style={styles.privacyTitle}>Shiori</Text>
        <Text style={styles.privacySubtitle}>Protected</Text>
      </View>
    </View>
  );
}

function AppShell() {
  const { isPrivacyShieldVisible } = useVaultAutoLock();

  useEffect(() => {
    setCookieProvider((sourceId) => getCookieHeader(sourceId));

    void (async () => {
      try {
        await getDb();
        await Promise.all([
          useVaultStore.getState().hydrate(),
          useSettingsStore.getState().hydrate(),
          useTrackerStore.getState().hydrate(),
          useDownloadStore.getState().hydrate(),
        ]);
        void flushPendingSyncs();
      } catch {
        // Store hydrate handles errors gracefully; avoid crashing root boot
      }
    })();

    return () => {
      setCookieProvider(null);
    };
  }, []);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.canvas },
          animation: 'ios_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="source/[sourceId]"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="manga/[sourceId]/[mangaId]"
          options={{ headerShown: false }}
        />
        <Stack.Screen name="downloads" options={{ headerShown: false }} />
        <Stack.Screen
          name="reader/[sourceId]/[mangaId]/[chapterId]"
          options={{
            headerShown: false,
            animation: 'fade',
          }}
        />
      </Stack>

      <VaultAuthModal />

      {isPrivacyShieldVisible ? <PrivacyShieldOverlay /> : null}
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <AppShell />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  privacyShield: {
    ...StyleSheet.absoluteFill,
    zIndex: 9999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyOpaqueVeil: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.96)',
  },
  privacyBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  privacyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  privacyTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  privacySubtitle: {
    ...typography.footnote,
    color: colors.textTertiary,
  },
});
