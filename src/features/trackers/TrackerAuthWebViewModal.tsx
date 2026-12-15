import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { MOBILE_USER_AGENT } from '../../sources/http';
import { colors, layout, radii, spacing, typography } from '../../theme/tokens';
import type { TrackerId } from '../../types/tracker';
import { ANILIST_CALLBACK_URI, ANILIST_REDIRECT_URI } from './anilistClient';
import { MAL_REDIRECT_URI } from './malClient';

export interface TrackerAuthWebViewModalProps {
  visible: boolean;
  trackerId: TrackerId;
  authorizeUrl: string;
  expectedState?: string;
  onMalCode: (code: string) => void;
  onAnilistToken: (accessToken: string) => void;
  onOpenInSafari?: () => void;
  onError: (message: string) => void;
  onClose: () => void;
}

const ANILIST_PIN_EXTRACT_JS = `
(function() {
  try {
    var hash = window.location.hash || '';
    if (hash.indexOf('access_token=') !== -1) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'ANILIST_HASH',
        hash: hash
      }));
      return;
    }
    var codeEl = document.querySelector('textarea, code, input[readonly], pre');
    var textVal = codeEl ? (codeEl.value || codeEl.textContent || '') : '';
    if (textVal && textVal.trim().length > 20) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'ANILIST_TOKEN_DOM',
        token: textVal.trim()
      }));
    }
  } catch (e) {}
})();
true;
`;

function parseQueryParam(url: string, key: string): string | null {
  const qIndex = url.indexOf('?');
  if (qIndex === -1) return null;
  const hashIndex = url.indexOf('#', qIndex);
  const queryStr =
    hashIndex === -1 ? url.slice(qIndex + 1) : url.slice(qIndex + 1, hashIndex);
  const params = new URLSearchParams(queryStr);
  return params.get(key);
}

function parseHashParam(urlOrHash: string, key: string): string | null {
  const hashIdx = urlOrHash.indexOf('#');
  const rawHash =
    hashIdx === -1 ? urlOrHash : urlOrHash.slice(hashIdx + 1);
  if (!rawHash) return null;
  const params = new URLSearchParams(rawHash);
  return params.get(key);
}

export function TrackerAuthWebViewModal({
  visible,
  trackerId,
  authorizeUrl,
  expectedState,
  onMalCode,
  onAnilistToken,
  onOpenInSafari,
  onError,
  onClose,
}: TrackerAuthWebViewModalProps) {
  const webViewRef = useRef<WebView<{}> | null>(null);
  const handledRef = useRef(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    if (visible) {
      handledRef.current = false;
      setIsLoading(true);
      setLoadProgress(0);
    }
  }, [visible, authorizeUrl, trackerId]);

  const tryHandleUrl = useCallback(
    (rawUrl: string): boolean => {
      if (!rawUrl || handledRef.current) return false;

      if (trackerId === 'mal' && rawUrl.startsWith(MAL_REDIRECT_URI)) {
        handledRef.current = true;
        const err = parseQueryParam(rawUrl, 'error');
        if (err) {
          const desc = parseQueryParam(rawUrl, 'error_description') || err;
          onError(`MyAnimeList sign-in cancelled or denied: ${desc}`);
          return true;
        }
        const state = parseQueryParam(rawUrl, 'state');
        if (expectedState && state && state !== expectedState) {
          onError('MyAnimeList OAuth state mismatch. Please try again.');
          return true;
        }
        const code = parseQueryParam(rawUrl, 'code');
        if (!code) {
          onError('MyAnimeList did not return an authorization code.');
          return true;
        }
        onMalCode(code);
        return true;
      }

      if (trackerId === 'anilist') {
        const isCallback =
          rawUrl.startsWith(ANILIST_REDIRECT_URI) ||
          rawUrl.startsWith(ANILIST_CALLBACK_URI);
        const token = parseHashParam(rawUrl, 'access_token');
        if (token) {
          handledRef.current = true;
          onAnilistToken(token);
          return true;
        }
        if (isCallback) {
          const err =
            parseQueryParam(rawUrl, 'error') ||
            parseHashParam(rawUrl, 'error');
          if (err) {
            handledRef.current = true;
            onError(`AniList sign-in denied: ${err}`);
            return true;
          }
        }
      }

      return false;
    },
    [expectedState, onAnilistToken, onError, onMalCode, trackerId],
  );

  const handleShouldStartLoad = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      if (tryHandleUrl(request.url)) {
        return false;
      }
      return true;
    },
    [tryHandleUrl],
  );

  const handleNavigationChange = useCallback(
    (navState: WebViewNavigation) => {
      setIsLoading(navState.loading);
      if (navState.url) {
        if (tryHandleUrl(navState.url)) {
          return;
        }
        if (
          trackerId === 'anilist' &&
          !navState.loading &&
          navState.url.startsWith(ANILIST_REDIRECT_URI)
        ) {
          webViewRef.current?.injectJavaScript(ANILIST_PIN_EXTRACT_JS);
        }
      }
    },
    [trackerId, tryHandleUrl],
  );

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (handledRef.current) return;
      try {
        const data = JSON.parse(event.nativeEvent.data) as {
          type?: string;
          hash?: string;
          token?: string;
        };
        if (data.type === 'ANILIST_HASH' && data.hash) {
          const token = parseHashParam(data.hash, 'access_token');
          if (token) {
            handledRef.current = true;
            onAnilistToken(token);
          }
        } else if (data.type === 'ANILIST_TOKEN_DOM' && data.token) {
          handledRef.current = true;
          onAnilistToken(data.token);
        }
      } catch {
        // Ignore unrelated page messages
      }
    },
    [onAnilistToken],
  );

  const handleOpenInSafari = useCallback(() => {
    if (onOpenInSafari) {
      onOpenInSafari();
      return;
    }
    if (!authorizeUrl) return;
    void Linking.openURL(authorizeUrl).catch(() => {
      Alert.alert('Cannot Open Safari', authorizeUrl);
    });
  }, [authorizeUrl, onOpenInSafari]);

  const trackerLabel = trackerId === 'mal' ? 'MyAnimeList' : 'AniList';
  const brandColor = trackerId === 'mal' ? '#2E51A2' : '#02A9FF';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={layout.hitSlop}
            style={styles.headerBtn}
            accessibilityRole="button"
            accessibilityLabel="Cancel sign in"
          >
            <Ionicons name="close" size={22} color={colors.textPrimary} />
          </Pressable>

          <View style={styles.headerCenter}>
            <View style={[styles.brandDot, { backgroundColor: brandColor }]} />
            <Text style={styles.headerTitle} numberOfLines={1}>
              Sign in to {trackerLabel}
            </Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              onPress={handleOpenInSafari}
              hitSlop={layout.hitSlop}
              style={styles.safariHeaderBtn}
              accessibilityRole="button"
              accessibilityLabel="Open in Safari"
            >
              <Ionicons name="compass-outline" size={18} color={colors.accent} />
              <Text style={styles.safariHeaderBtnText}>Safari</Text>
            </Pressable>

            <Pressable
              onPress={() => webViewRef.current?.reload()}
              hitSlop={layout.hitSlop}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Reload"
            >
              <Ionicons name="refresh" size={19} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>

        {isLoading ? (
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.max(10, Math.round(loadProgress * 100))}%`,
                  backgroundColor: brandColor,
                },
              ]}
            />
          </View>
        ) : (
          <View style={styles.progressDivider} />
        )}

        <View style={styles.webViewWrap}>
          {visible && authorizeUrl ? (
            <WebView<{}>
              ref={webViewRef}
              source={{ uri: authorizeUrl }}
              userAgent={MOBILE_USER_AGENT}
              style={styles.webView}
              javaScriptEnabled
              domStorageEnabled
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              startInLoadingState
              onShouldStartLoadWithRequest={handleShouldStartLoad}
              onNavigationStateChange={handleNavigationChange}
              onMessage={handleMessage}
              onLoadProgress={({ nativeEvent }) =>
                setLoadProgress(nativeEvent.progress)
              }
              renderLoading={() => (
                <View style={styles.loadingOverlay}>
                  <ActivityIndicator size="large" color={brandColor} />
                  <Text style={styles.loadingText}>
                    Opening {trackerLabel} OAuth...
                  </Text>
                </View>
              )}
            />
          ) : null}
        </View>

        <Pressable
          onPress={handleOpenInSafari}
          style={styles.footerTip}
          accessibilityRole="button"
          accessibilityLabel="Open in Safari"
        >
          <Ionicons
            name="compass-outline"
            size={14}
            color={colors.textSecondary}
          />
          <Text style={styles.footerTipText}>
            Stuck on Cloudflare? Tap Safari icon above to sign in using Safari.
          </Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
  },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  safariHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    borderWidth: layout.hairline,
    borderColor: colors.borderFocused,
  },
  safariHeaderBtnText: {
    ...typography.caption1,
    fontWeight: '600',
    color: colors.accent,
  },
  headerCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  brandDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  headerTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  progressTrack: {
    height: 2,
    width: '100%',
    backgroundColor: colors.borderSubtle,
  },
  progressFill: {
    height: '100%',
  },
  progressDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
  },
  webViewWrap: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  webView: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    ...typography.subheadline,
    color: colors.textSecondary,
  },
  footerTip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
  },
  footerTipText: {
    ...typography.caption1,
    color: colors.textSecondary,
    flexShrink: 1,
    textAlign: 'center',
  },
});
