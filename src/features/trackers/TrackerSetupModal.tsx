import React, { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import {
  AnimatedPressable,
  AnimatedSheet,
} from '../../components/motion';
import { useTrackerStore } from '../../store/useTrackerStore';
import { colors, layout, radii, spacing, typography } from '../../theme/tokens';
import type { TrackerId } from '../../types/tracker';
import {
  ANILIST_REDIRECT_URI,
  buildAnilistAuthorizeUrl,
} from './anilistClient';
import {
  buildMalAuthorizeUrl,
  generateMalCodeVerifier,
  MAL_REDIRECT_URI,
} from './malClient';

export interface OAuthLaunchParams {
  trackerId: TrackerId;
  clientId: string;
  authorizeUrl: string;
  codeVerifier?: string;
  state?: string;
}

export interface TrackerSetupModalProps {
  visible: boolean;
  trackerId: TrackerId;
  onLaunchOAuth: (params: OAuthLaunchParams) => void;
  onSuccess?: () => void;
  onClose: () => void;
}

export function TrackerSetupModal({
  visible,
  trackerId,
  onLaunchOAuth,
  onSuccess,
  onClose,
}: TrackerSetupModalProps) {
  const savedClientId = useTrackerStore(
    (s) => s.savedClientIds[trackerId],
  );
  const saveClientId = useTrackerStore((s) => s.saveClientId);
  const completeAnilistAuth = useTrackerStore((s) => s.completeAnilistAuth);

  const [clientId, setClientId] = useState(savedClientId);
  const [manualTokenMode, setManualTokenMode] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const clientInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (visible) {
      setClientId(savedClientId);
      setManualTokenMode(false);
      setManualToken('');
      setBusy(false);
      setErrorText(null);
    }
  }, [visible, savedClientId, trackerId]);

  const isMal = trackerId === 'mal';
  const title = isMal ? 'Connect MyAnimeList' : 'Connect AniList';
  const brandColor = isMal ? '#2E51A2' : '#02A9FF';
  const redirectUri = isMal ? MAL_REDIRECT_URI : ANILIST_REDIRECT_URI;
  const devPortalUrl = isMal
    ? 'https://myanimelist.net/apiconfig'
    : 'https://anilist.co/settings/developer';

  const handleOpenDevPortal = async () => {
    try {
      await Linking.openURL(devPortalUrl);
    } catch {
      Alert.alert('Cannot Open Link', devPortalUrl);
    }
  };

  const handleStartOAuth = async () => {
    const trimmed = clientId.trim();
    if (!trimmed) {
      setErrorText(
        `Paste your ${isMal ? 'MyAnimeList' : 'AniList'} Client ID first.`,
      );
      clientInputRef.current?.focus();
      return;
    }

    setErrorText(null);
    await saveClientId(trackerId, trimmed);

    if (isMal) {
      const codeVerifier = generateMalCodeVerifier();
      const state = generateMalCodeVerifier(24);
      const authorizeUrl = buildMalAuthorizeUrl(trimmed, codeVerifier, state);
      onLaunchOAuth({
        trackerId: 'mal',
        clientId: trimmed,
        authorizeUrl,
        codeVerifier,
        state,
      });
    } else {
      const authorizeUrl = buildAnilistAuthorizeUrl(trimmed);
      onLaunchOAuth({
        trackerId: 'anilist',
        clientId: trimmed,
        authorizeUrl,
      });
    }
  };

  const handleManualAnilistSubmit = async () => {
    const trimmedToken = manualToken.trim();
    if (!trimmedToken) {
      setErrorText('Paste your AniList access token first.');
      return;
    }
    setBusy(true);
    setErrorText(null);
    try {
      await completeAnilistAuth(trimmedToken, clientId.trim() || undefined);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSuccess?.();
      onClose();
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Failed to verify AniList token.',
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={colors.border}
      maxHeight="88%"
    >
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <View style={[styles.brandBadge, { backgroundColor: brandColor }]}>
            <Text style={styles.brandBadgeText}>
              {isMal ? 'MAL' : 'AL'}
            </Text>
          </View>
          <View>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>
              Direct on-device OAuth · Zero backend server
            </Text>
          </View>
        </View>
        <AnimatedPressable
          onPress={onClose}
          hitSlop={layout.hitSlop}
          pressScale={0.9}
          haptic="selection"
          style={styles.closeBtn}
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </AnimatedPressable>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollContent}
      >
        {/* Step 1: Create App */}
        <View style={styles.stepCard}>
          <View style={styles.stepHeader}>
            <View style={[styles.stepNum, { backgroundColor: brandColor }]}>
              <Text style={styles.stepNumText}>1</Text>
            </View>
            <Text style={styles.stepTitle}>
              Create a free {isMal ? 'MAL API' : 'AniList API'} Client
            </Text>
          </View>
          <Text style={styles.stepBody}>
            {isMal
              ? 'Open MAL API Config, click "Create ID", choose App Type "other", and set the App Redirect URL below.'
              : 'Open AniList Developer Settings, click "Create New Client", and set the Redirect URL below.'}
          </Text>
          <View style={styles.uriBox}>
            <Text style={styles.uriLabel}>Redirect URI</Text>
            <Text style={styles.uriValue} selectable>
              {redirectUri}
            </Text>
          </View>
          <AnimatedPressable
            onPress={() => void handleOpenDevPortal()}
            pressScale={0.97}
            haptic="light"
            style={styles.linkBtn}
          >
            <Ionicons name="open-outline" size={15} color={colors.accent} />
            <Text style={styles.linkBtnText}>
              Open {isMal ? 'MyAnimeList' : 'AniList'} Developer Page
            </Text>
          </AnimatedPressable>
        </View>

        {/* Step 2: Client ID */}
        <View style={styles.stepCard}>
          <View style={styles.stepHeader}>
            <View style={[styles.stepNum, { backgroundColor: brandColor }]}>
              <Text style={styles.stepNumText}>2</Text>
            </View>
            <Text style={styles.stepTitle}>Paste your Client ID</Text>
          </View>
          <TextInput
            ref={clientInputRef}
            value={clientId}
            onChangeText={(text) => {
              setClientId(text);
              if (errorText) setErrorText(null);
            }}
            placeholder={isMal ? 'e.g. a1b2c3d4e5f6...' : 'e.g. 12345'}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
        </View>

        {errorText ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{errorText}</Text>
          </View>
        ) : null}

        {/* Step 3: Sign In */}
        <AnimatedPressable
          onPress={() => void handleStartOAuth()}
          disabled={busy}
          pressScale={0.97}
          haptic="light"
          style={[styles.primaryBtn, { backgroundColor: brandColor }]}
        >
          <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
          <Text style={styles.primaryBtnText}>
            Sign in with {isMal ? 'MyAnimeList' : 'AniList'}
          </Text>
        </AnimatedPressable>

        {/* AniList Direct Token Option */}
        {!isMal ? (
          <View style={styles.manualSection}>
            <AnimatedPressable
              onPress={() => setManualTokenMode((v) => !v)}
              pressScale={0.98}
              haptic="selection"
              style={styles.manualToggle}
            >
              <Text style={styles.manualToggleText}>
                {manualTokenMode
                  ? 'Hide direct token paste'
                  : 'Or paste an AniList Access Token directly'}
              </Text>
              <Ionicons
                name={manualTokenMode ? 'chevron-up' : 'chevron-down'}
                size={15}
                color={colors.textTertiary}
              />
            </AnimatedPressable>

            {manualTokenMode ? (
              <View style={styles.manualBox}>
                <TextInput
                  value={manualToken}
                  onChangeText={setManualToken}
                  placeholder="Paste AniList JWT access token"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  style={[styles.input, styles.tokenInput]}
                />
                <AnimatedPressable
                  onPress={() => void handleManualAnilistSubmit()}
                  disabled={busy}
                  pressScale={0.97}
                  haptic="light"
                  style={styles.secondaryBtn}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={colors.textPrimary} />
                  ) : (
                    <Text style={styles.secondaryBtnText}>
                      Verify & Save Token
                    </Text>
                  )}
                </AnimatedPressable>
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  brandBadge: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandBadgeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  title: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  stepCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepNum: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  stepTitle: {
    ...typography.subhead,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  stepBody: {
    ...typography.footnote,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  uriBox: {
    backgroundColor: colors.input,
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    gap: 2,
  },
  uriLabel: {
    ...typography.caption2,
    color: colors.textTertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  uriValue: {
    ...typography.footnote,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
  },
  linkBtnText: {
    ...typography.footnote,
    color: colors.accent,
    fontWeight: '600',
  },
  input: {
    backgroundColor: colors.input,
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.textPrimary,
    ...typography.subhead,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.dangerMuted,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: {
    ...typography.footnote,
    color: colors.danger,
    flex: 1,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
  },
  primaryBtnText: {
    ...typography.headline,
    color: '#FFFFFF',
  },
  manualSection: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  manualToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  manualToggleText: {
    ...typography.footnote,
    color: colors.textTertiary,
  },
  manualBox: {
    gap: spacing.sm,
  },
  tokenInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  secondaryBtn: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingVertical: spacing.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    ...typography.subhead,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
