import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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

import { MOBILE_USER_AGENT } from '../../sources/http';
import { colors, layout, radii, spacing, typography } from '../../theme/tokens';

export interface CloudflareWebViewModalProps {
  visible: boolean;
  sourceId: string;
  sourceName: string;
  url: string;
  onCookiesCaptured: (cookieString: string, userAgent?: string) => void;
  onClose: () => void;
}

interface CookieCapturePayload {
  type: 'SHIORI_CF_COOKIES';
  cookies: string;
  userAgent?: string;
}

const READ_COOKIES_SCRIPT = `
(function() {
  try {
    var payload = {
      type: 'SHIORI_CF_COOKIES',
      cookies: document.cookie || '',
      userAgent: navigator.userAgent || ''
    };
    window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  } catch (e) {
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'SHIORI_CF_COOKIES',
      cookies: '',
      userAgent: ''
    }));
  }
})();
true;
`;

function extractDisplayHost(rawUrl: string): string {
  const match = rawUrl.match(/^https?:\/\/([^/]+)/i);
  return match?.[1] ?? rawUrl;
}

/**
 * Built-in iOS AMOLED modal sheet for manual Cloudflare verification.
 * Renders the target site in a visible WebView so the user can complete any
 * browser check directly, then explicitly saves `document.cookie` when tapped.
 */
export function CloudflareWebViewModal({
  visible,
  sourceId,
  sourceName,
  url,
  onCookiesCaptured,
  onClose,
}: CloudflareWebViewModalProps) {
  const webViewRef = useRef<WebView<{}> | null>(null);
  const captureTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [currentUrl, setCurrentUrl] = useState(url);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setCurrentUrl(url);
      setLoadProgress(0);
      setIsLoading(true);
      setIsCapturing(false);
      setStatusNote(null);
    }
    return () => {
      if (captureTimeoutRef.current) {
        clearTimeout(captureTimeoutRef.current);
        captureTimeoutRef.current = null;
      }
    };
  }, [visible, url, sourceId]);

  const clearCaptureTimeout = useCallback(() => {
    if (captureTimeoutRef.current) {
      clearTimeout(captureTimeoutRef.current);
      captureTimeoutRef.current = null;
    }
  }, []);

  const handleNavigationChange = useCallback((navState: WebViewNavigation) => {
    if (navState.url) {
      setCurrentUrl(navState.url);
    }
    setIsLoading(navState.loading);
  }, []);

  const handleReload = useCallback(() => {
    setStatusNote(null);
    webViewRef.current?.reload();
  }, []);

  const handleSaveSession = useCallback(() => {
    if (!webViewRef.current || isCapturing) {
      return;
    }
    setIsCapturing(true);
    setStatusNote(null);
    clearCaptureTimeout();

    captureTimeoutRef.current = setTimeout(() => {
      setIsCapturing(false);
      setStatusNote('Could not read page cookies yet. Wait for page load and try again.');
    }, 5000);

    webViewRef.current.injectJavaScript(READ_COOKIES_SCRIPT);
  }, [isCapturing, clearCaptureTimeout]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data) as Partial<CookieCapturePayload>;
        if (parsed.type !== 'SHIORI_CF_COOKIES') {
          return;
        }
        clearCaptureTimeout();
        setIsCapturing(false);

        const cookieString = (parsed.cookies ?? '').trim();
        const userAgent = (parsed.userAgent ?? '').trim() || MOBILE_USER_AGENT;
        onCookiesCaptured(cookieString, userAgent);
      } catch {
        // Ignore unrelated postMessages from the loaded site
      }
    },
    [clearCaptureTimeout, onCookiesCaptured]
  );

  const safeEdges: ('top' | 'bottom')[] =
    Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom'];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={safeEdges}>
        {/* Top Modal Header */}
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Cancel verification"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>

          <View style={styles.titleBlock}>
            <View style={styles.titleRow}>
              <Ionicons
                name="shield-checkmark-outline"
                size={15}
                color={colors.accent}
              />
              <Text style={styles.title} numberOfLines={1}>
                Verify {sourceName}
              </Text>
            </View>
            <View style={styles.hostRow}>
              <Ionicons
                name="lock-closed"
                size={11}
                color={colors.textTertiary}
              />
              <Text style={styles.hostText} numberOfLines={1}>
                {extractDisplayHost(currentUrl || url)}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={handleReload}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.headerIconButton,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Reload page"
          >
            <Ionicons name="refresh" size={20} color={colors.textPrimary} />
          </Pressable>
        </View>

        {/* Progress Bar */}
        <View style={styles.progressTrack}>
          {isLoading && (
            <View
              style={[
                styles.progressFill,
                { width: `${Math.max(8, Math.round(loadProgress * 100))}%` },
              ]}
            />
          )}
        </View>

        {/* Instruction Banner */}
        <View style={styles.banner}>
          <Ionicons
            name="information-circle-outline"
            size={16}
            color={colors.textSecondary}
          />
          <Text style={styles.bannerText}>
            Complete any verification below, wait for the site to load, then tap
            Done / Save Session.
          </Text>
        </View>

        {/* WebView */}
        <View style={styles.webViewWrapper}>
          {visible && url ? (
            <WebView<{}>
              ref={webViewRef}
              source={{ uri: url }}
              userAgent={MOBILE_USER_AGENT}
              style={styles.webView}
              javaScriptEnabled
              domStorageEnabled
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              allowsBackForwardNavigationGestures
              startInLoadingState
              onNavigationStateChange={handleNavigationChange}
              onLoadProgress={({ nativeEvent }) =>
                setLoadProgress(nativeEvent.progress)
              }
              onLoadEnd={() => setIsLoading(false)}
              onMessage={handleMessage}
              renderLoading={() => (
                <View style={styles.loadingOverlay}>
                  <ActivityIndicator size="large" color={colors.accent} />
                  <Text style={styles.loadingText}>Loading {sourceName}…</Text>
                </View>
              )}
            />
          ) : null}
        </View>

        {/* Bottom Action Footer */}
        <View style={styles.footer}>
          {statusNote ? (
            <Text style={styles.statusNote}>{statusNote}</Text>
          ) : null}
          <Pressable
            onPress={handleSaveSession}
            disabled={isCapturing}
            style={({ pressed }) => [
              styles.saveButton,
              pressed && styles.saveButtonPressed,
              isCapturing && styles.saveButtonDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Done and save session cookies"
          >
            {isCapturing ? (
              <ActivityIndicator size="small" color={colors.textOnAccent} />
            ) : (
              <Ionicons
                name="checkmark-circle"
                size={18}
                color={colors.textOnAccent}
              />
            )}
            <Text style={styles.saveButtonText}>
              {isCapturing ? 'Saving Session…' : 'Done / Save Session'}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
  },
  headerButton: {
    minWidth: 60,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerIconButton: {
    minWidth: 60,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  cancelText: {
    ...typography.body,
    color: colors.accent,
    fontWeight: '500',
  },
  titleBlock: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  title: {
    ...typography.headline,
    fontSize: 16,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 2,
  },
  hostText: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  progressTrack: {
    height: 2,
    backgroundColor: colors.surface,
    width: '100%',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceElevated,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  bannerText: {
    ...typography.caption1,
    color: colors.textSecondary,
    flex: 1,
  },
  webViewWrapper: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  webView: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.canvas,
    gap: spacing.md,
  },
  loadingText: {
    ...typography.subheadline,
    color: colors.textSecondary,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.border,
    gap: spacing.sm,
  },
  statusNote: {
    ...typography.caption1,
    color: colors.warning,
    textAlign: 'center',
  },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingVertical: 14,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
  },
  saveButtonPressed: {
    backgroundColor: colors.accentPressed,
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonText: {
    ...typography.headline,
    color: colors.textOnAccent,
    fontSize: 16,
  },
});
