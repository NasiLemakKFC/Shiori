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
  extractAnilistToken,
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

export interface MalSafariSession {
  codeVerifier: string;
  state?: string;
}

export interface TrackerSetupModalProps {
  visible: boolean;
  trackerId: TrackerId;
  initialMalSafariSession?: MalSafariSession | null;
  onLaunchOAuth: (params: OAuthLaunchParams) => void;
  onSuccess?: () => void;
  onClose: () => void;
}

interface ExtractedMalCallback {
  code: string | null;
  state: string | null;
  error: string | null;
}

function extractMalAuthCode(rawInput: string): ExtractedMalCallback {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { code: null, state: null, error: null };
  }

  const queryIndex = trimmed.indexOf('?');
  const looksLikeParams =
    queryIndex !== -1 || /(?:^|&)(?:code|state|error)=/i.test(trimmed);

  if (looksLikeParams) {
    const hashIndex = trimmed.indexOf('#', queryIndex === -1 ? 0 : queryIndex);
    const queryStart = queryIndex === -1 ? 0 : queryIndex + 1;
    const queryStr =
      hashIndex === -1
        ? trimmed.slice(queryStart)
        : trimmed.slice(queryStart, hashIndex);
    const params = new URLSearchParams(queryStr);
    const err = params.get('error');
    if (err) {
      const desc = params.get('error_description') || err;
      return {
        code: null,
        state: params.get('state')?.trim() || null,
        error: `MyAnimeList sign-in cancelled or denied: ${desc}`,
      };
    }
    const code = params.get('code')?.trim() || null;
    const state = params.get('state')?.trim() || null;
    if (code) {
      return { code, state, error: null };
    }
    return {
      code: null,
      state,
      error:
        'No authorization code found in that URL. Copy the full localhost redirect URL containing ?code=... or paste just the code value.',
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return {
      code: null,
      state: null,
      error:
        'No authorization code found in that URL. Copy the full localhost redirect URL containing ?code=... or paste just the code value.',
    };
  }

  return {
    code: trimmed.replace(/\s+/g, ''),
    state: null,
    error: null,
  };
}

export function TrackerSetupModal({
  visible,
  trackerId,
  initialMalSafariSession,
  onLaunchOAuth,
  onSuccess,
  onClose,
}: TrackerSetupModalProps) {
  const saveClientId = useTrackerStore((s) => s.saveClientId);
  const completeAnilistAuth = useTrackerStore((s) => s.completeAnilistAuth);
  const completeMalAuth = useTrackerStore((s) => s.completeMalAuth);

  const [clientId, setClientId] = useState(
    () => useTrackerStore.getState().savedClientIds[trackerId],
  );
  const [anilistToken, setAnilistToken] = useState('');
  const [anilistSafariOpened, setAnilistSafariOpened] = useState(false);
  const [malSafariExpanded, setMalSafariExpanded] = useState(false);
  const [malSafariVerifier, setMalSafariVerifier] = useState<string | null>(
    null,
  );
  const [malSafariState, setMalSafariState] = useState<string | null>(null);
  const [malCallbackInput, setMalCallbackInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const clientInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (visible) {
      setClientId(useTrackerStore.getState().savedClientIds[trackerId]);
      setAnilistToken('');
      setAnilistSafariOpened(false);
      setMalSafariExpanded(Boolean(initialMalSafariSession));
      setMalSafariVerifier(initialMalSafariSession?.codeVerifier ?? null);
      setMalSafariState(initialMalSafariSession?.state ?? null);
      setMalCallbackInput('');
      setBusy(false);
      setErrorText(null);
    }
  }, [visible, trackerId, initialMalSafariSession]);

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

  const requireClientId = async (): Promise<string | null> => {
    const trimmed = clientId.trim();
    if (!trimmed) {
      setErrorText(
        `Paste your ${isMal ? 'MyAnimeList' : 'AniList'} Client ID first.`,
      );
      clientInputRef.current?.focus();
      return null;
    }
    setErrorText(null);
    await saveClientId(trackerId, trimmed);
    return trimmed;
  };

  const handleOpenAnilistInSafari = async () => {
    const trimmed = await requireClientId();
    if (!trimmed) return;

    const authorizeUrl = buildAnilistAuthorizeUrl(trimmed);
    try {
      await Linking.openURL(authorizeUrl);
      setAnilistSafariOpened(true);
    } catch {
      Alert.alert('Cannot Open Safari', authorizeUrl);
    }
  };

  const handleLaunchInAppOAuth = async () => {
    const trimmed = await requireClientId();
    if (!trimmed) return;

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

  const handleVerifyAnilistToken = async () => {
    const raw = anilistToken.trim();
    if (!raw) {
      setErrorText(
        'Paste your AniList token or full #access_token=... URL first.',
      );
      return;
    }

    const extractedToken = extractAnilistToken(raw);
    if (!extractedToken) {
      setErrorText(
        'Could not find an AniList access token in what you pasted. Paste the token from the PIN page or the full #access_token=... URL.',
      );
      return;
    }

    setBusy(true);
    setErrorText(null);
    try {
      const account = await completeAnilistAuth(
        extractedToken,
        clientId.trim() || undefined,
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        'AniList Connected',
        account.username
          ? `Signed in as @${account.username}.`
          : 'AniList account connected.',
      );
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

  const handleOpenMalInSafari = async () => {
    const trimmed = await requireClientId();
    if (!trimmed) return;

    const codeVerifier = generateMalCodeVerifier();
    const state = generateMalCodeVerifier(24);
    const authorizeUrl = buildMalAuthorizeUrl(trimmed, codeVerifier, state);
    setMalSafariVerifier(codeVerifier);
    setMalSafariState(state);

    try {
      await Linking.openURL(authorizeUrl);
    } catch {
      Alert.alert('Cannot Open Safari', authorizeUrl);
    }
  };

  const handleVerifyMalSafariCode = async () => {
    const trimmedClientId = await requireClientId();
    if (!trimmedClientId) return;

    if (!malSafariVerifier) {
      setErrorText(
        'Tap "Open MyAnimeList in Safari" first so a security verifier is prepared for this sign-in.',
      );
      return;
    }

    if (!malCallbackInput.trim()) {
      setErrorText(
        'Paste the redirected localhost URL or the authorization code from Safari.',
      );
      return;
    }

    const extracted = extractMalAuthCode(malCallbackInput);
    if (extracted.error || !extracted.code) {
      setErrorText(
        extracted.error ??
          'Paste the redirected localhost URL or the authorization code from Safari.',
      );
      return;
    }

    if (
      malSafariState &&
      extracted.state &&
      extracted.state !== malSafariState
    ) {
      setErrorText(
        'MyAnimeList OAuth state mismatch. Tap "Open MyAnimeList in Safari" again and paste the new redirect URL.',
      );
      return;
    }

    setBusy(true);
    setErrorText(null);
    try {
      const account = await completeMalAuth(
        trimmedClientId,
        extracted.code,
        malSafariVerifier,
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        'MyAnimeList Connected',
        account.username
          ? `Signed in as @${account.username}.`
          : 'MyAnimeList account connected.',
      );
      onSuccess?.();
      onClose();
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not complete MyAnimeList authentication.',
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

        {!isMal ? (
          <>
            {/* AniList Primary Action: Real iOS Safari */}
            <AnimatedPressable
              onPress={() => void handleOpenAnilistInSafari()}
              disabled={busy}
              pressScale={0.97}
              haptic="light"
              style={[styles.primaryBtn, { backgroundColor: brandColor }]}
            >
              <Ionicons name="compass-outline" size={19} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                Sign in with AniList in Safari
              </Text>
            </AnimatedPressable>

            {/* Step 3: Always-Visible AniList Token Paste */}
            <View style={styles.stepCard}>
              <View style={styles.stepHeader}>
                <View style={[styles.stepNum, { backgroundColor: brandColor }]}>
                  <Text style={styles.stepNumText}>3</Text>
                </View>
                <Text style={styles.stepTitle}>Paste AniList Token</Text>
              </View>

              <View style={styles.instructionsList}>
                <Text style={styles.instructionLine}>
                  1. Tap Sign in with AniList in Safari — Cloudflare passes
                  normally in Safari.
                </Text>
                <Text style={styles.instructionLine}>
                  2. Tap Authorize on AniList, then copy the token shown on the
                  PIN page.
                </Text>
                <Text style={styles.instructionLine}>
                  3. Return to Shiori, paste the token below, and tap Verify &amp;
                  Connect.
                </Text>
              </View>

              {anilistSafariOpened ? (
                <View style={styles.statusHintBox}>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={15}
                    color={colors.success}
                  />
                  <Text style={styles.statusHintText}>
                    Safari opened — paste the PIN token or full callback URL
                    below.
                  </Text>
                </View>
              ) : null}

              <TextInput
                value={anilistToken}
                onChangeText={(text) => {
                  setAnilistToken(text);
                  if (errorText) setErrorText(null);
                }}
                placeholder="Paste AniList JWT token or #access_token=... URL"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                style={[styles.input, styles.tokenInput]}
              />

              <AnimatedPressable
                onPress={() => void handleVerifyAnilistToken()}
                disabled={busy}
                pressScale={0.97}
                haptic="light"
                style={styles.verifyBtn}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons
                      name="checkmark-circle"
                      size={17}
                      color="#FFFFFF"
                    />
                    <Text style={styles.verifyBtnText}>
                      Verify &amp; Connect
                    </Text>
                  </>
                )}
              </AnimatedPressable>
            </View>

            {/* Subtle Secondary Fallback: In-App WebView */}
            <AnimatedPressable
              onPress={() => void handleLaunchInAppOAuth()}
              disabled={busy}
              pressScale={0.98}
              haptic="selection"
              style={styles.subtleFallbackLink}
            >
              <Ionicons
                name="browsers-outline"
                size={14}
                color={colors.textTertiary}
              />
              <Text style={styles.subtleFallbackText}>
                Use in-app browser instead
              </Text>
            </AnimatedPressable>
          </>
        ) : (
          <>
            {/* MAL Primary Action: In-App WebView */}
            <AnimatedPressable
              onPress={() => void handleLaunchInAppOAuth()}
              disabled={busy}
              pressScale={0.97}
              haptic="light"
              style={[styles.primaryBtn, { backgroundColor: brandColor }]}
            >
              <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                Sign in with MyAnimeList
              </Text>
            </AnimatedPressable>

            {/* MAL Expandable Safari Fallback */}
            <View style={styles.manualSection}>
              <AnimatedPressable
                onPress={() => setMalSafariExpanded((v) => !v)}
                pressScale={0.98}
                haptic="selection"
                style={styles.manualToggle}
              >
                <Ionicons
                  name="compass-outline"
                  size={15}
                  color={colors.textSecondary}
                />
                <Text style={styles.manualToggleText}>
                  Having trouble with Cloudflare? Sign in via Safari
                </Text>
                <Ionicons
                  name={malSafariExpanded ? 'chevron-up' : 'chevron-down'}
                  size={15}
                  color={colors.textTertiary}
                />
              </AnimatedPressable>

              {malSafariExpanded ? (
                <View style={styles.stepCard}>
                  <View style={styles.instructionsList}>
                    <Text style={styles.instructionLine}>
                      1. Tap Open MyAnimeList in Safari to sign in and approve
                      access.
                    </Text>
                    <Text style={styles.instructionLine}>
                      2. Safari will redirect to a localhost URL that cannot
                      load — copy the full URL from Safari&apos;s address bar
                      (or just the code= value).
                    </Text>
                    <Text style={styles.instructionLine}>
                      3. Return to Shiori, paste it below, and tap Verify &amp;
                      Connect.
                    </Text>
                  </View>

                  <AnimatedPressable
                    onPress={() => void handleOpenMalInSafari()}
                    disabled={busy}
                    pressScale={0.97}
                    haptic="light"
                    style={styles.safariSecondaryBtn}
                  >
                    <Ionicons
                      name="compass-outline"
                      size={17}
                      color={colors.accent}
                    />
                    <Text style={styles.safariSecondaryBtnText}>
                      Open MyAnimeList in Safari
                    </Text>
                  </AnimatedPressable>

                  {malSafariVerifier ? (
                    <View style={styles.statusHintBox}>
                      <Ionicons
                        name="checkmark-circle-outline"
                        size={15}
                        color={colors.success}
                      />
                      <Text style={styles.statusHintText}>
                        Safari PKCE session ready — paste the redirected URL or
                        code below.
                      </Text>
                    </View>
                  ) : null}

                  <TextInput
                    value={malCallbackInput}
                    onChangeText={(text) => {
                      setMalCallbackInput(text);
                      if (errorText) setErrorText(null);
                    }}
                    placeholder="Paste http://localhost/shiori-mal-callback?code=... or code"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    multiline
                    style={[styles.input, styles.tokenInput]}
                  />

                  <AnimatedPressable
                    onPress={() => void handleVerifyMalSafariCode()}
                    disabled={busy}
                    pressScale={0.97}
                    haptic="light"
                    style={styles.verifyBtn}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons
                          name="checkmark-circle"
                          size={17}
                          color="#FFFFFF"
                        />
                        <Text style={styles.verifyBtnText}>
                          Verify &amp; Connect
                        </Text>
                      </>
                    )}
                  </AnimatedPressable>
                </View>
              ) : null}
            </View>
          </>
        )}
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
    ...typography.subheadline,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  stepBody: {
    ...typography.footnote,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  instructionsList: {
    gap: spacing.xs,
  },
  instructionLine: {
    ...typography.footnote,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  statusHintBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.successMuted,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  statusHintText: {
    ...typography.caption1,
    color: colors.success,
    flex: 1,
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
    ...typography.subheadline,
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
  verifyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.sm + 3,
  },
  verifyBtnText: {
    ...typography.subheadline,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  safariSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.accentMuted,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.borderFocused,
    paddingVertical: spacing.sm + 2,
  },
  safariSecondaryBtnText: {
    ...typography.subheadline,
    fontWeight: '600',
    color: colors.accent,
  },
  subtleFallbackLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  subtleFallbackText: {
    ...typography.footnote,
    color: colors.textTertiary,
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
    color: colors.textSecondary,
  },
  tokenInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
});
