import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { MOBILE_USER_AGENT } from '../sources/http';
import { colors, layout, radii, spacing } from '../theme/tokens';
import { AnimatedPressable } from './motion';

export interface MangaWebViewModalProps {
  visible: boolean;
  url: string;
  title?: string;
  onClose: () => void;
}

function extractDisplayHost(rawUrl: string): string {
  const match = rawUrl.match(/^https?:\/\/([^/]+)/i);
  return match?.[1] ?? rawUrl;
}

export function MangaWebViewModal({
  visible,
  url,
  title,
  onClose,
}: MangaWebViewModalProps) {
  const webViewRef = useRef<WebView<{}> | null>(null);
  const [currentUrl, setCurrentUrl] = useState(url);
  const [pageTitle, setPageTitle] = useState(title ?? '');
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    if (visible) {
      setCurrentUrl(url);
      setPageTitle(title ?? '');
      setCanGoBack(false);
      setCanGoForward(false);
      setIsLoading(true);
      setLoadProgress(0);
    }
  }, [visible, url, title]);

  const handleNavigationChange = useCallback((navState: WebViewNavigation) => {
    if (navState.url) {
      setCurrentUrl(navState.url);
    }
    if (navState.title) {
      setPageTitle(navState.title);
    }
    setCanGoBack(Boolean(navState.canGoBack));
    setCanGoForward(Boolean(navState.canGoForward));
    setIsLoading(Boolean(navState.loading));
  }, []);

  const handleOpenInSafari = useCallback(async () => {
    const target = currentUrl || url;
    if (!target) return;
    try {
      await Linking.openURL(target);
    } catch {
      Alert.alert('Cannot Open Browser', 'Unable to open this URL externally.');
    }
  }, [currentUrl, url]);

  const handleShare = useCallback(async () => {
    const target = currentUrl || url;
    if (!target) return;
    try {
      await Share.share({
        title: pageTitle || title || undefined,
        message: target,
        url: target,
      });
    } catch {
      // User cancelled share
    }
  }, [currentUrl, url, pageTitle, title]);

  const handleReloadOrStop = useCallback(() => {
    void Haptics.selectionAsync();
    if (isLoading) {
      webViewRef.current?.stopLoading();
    } else {
      webViewRef.current?.reload();
    }
  }, [isLoading]);

  const safeEdges: ('top' | 'bottom')[] =
    Platform.OS === 'ios' ? ['top', 'bottom'] : ['top', 'bottom'];

  const displayHost = extractDisplayHost(currentUrl || url);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={safeEdges}>
        {/* Top Browser Bar */}
        <View style={styles.header}>
          <AnimatedPressable
            onPress={onClose}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.headerBtn}
            accessibilityRole="button"
            accessibilityLabel="Close Web View"
          >
            <Ionicons name="close" size={21} color={colors.textPrimary} />
          </AnimatedPressable>

          <View style={styles.titleBlock}>
            <Text style={styles.titleText} numberOfLines={1}>
              {pageTitle || title || displayHost || 'Web View'}
            </Text>
            <View style={styles.hostRow}>
              <Ionicons
                name="lock-closed"
                size={10}
                color={colors.textTertiary}
              />
              <Text style={styles.hostText} numberOfLines={1}>
                {displayHost}
              </Text>
            </View>
          </View>

          <AnimatedPressable
            onPress={() => void handleOpenInSafari()}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.headerBtn}
            accessibilityRole="button"
            accessibilityLabel="Open in Safari"
          >
            <Ionicons
              name="compass-outline"
              size={20}
              color={colors.accent}
            />
          </AnimatedPressable>
        </View>

        {/* Progress Bar */}
        <View style={styles.progressTrack}>
          {isLoading && loadProgress > 0 && loadProgress < 1 ? (
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(loadProgress * 100)}%` },
              ]}
            />
          ) : null}
        </View>

        {/* WebView Content */}
        <View style={styles.webWrap}>
          {url ? (
            <WebView
              ref={webViewRef}
              source={{ uri: url }}
              userAgent={MOBILE_USER_AGENT}
              onNavigationStateChange={handleNavigationChange}
              onLoadProgress={({ nativeEvent }) =>
                setLoadProgress(nativeEvent.progress)
              }
              onLoadStart={() => setIsLoading(true)}
              onLoadEnd={() => setIsLoading(false)}
              allowsBackForwardNavigationGestures
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              javaScriptEnabled
              domStorageEnabled
              startInLoadingState
              renderLoading={() => (
                <View style={styles.loadingOverlay}>
                  <ActivityIndicator size="small" color={colors.accent} />
                </View>
              )}
              style={styles.webview}
            />
          ) : (
            <View style={styles.emptyState}>
              <Ionicons
                name="globe-outline"
                size={32}
                color={colors.textTertiary}
              />
              <Text style={styles.emptyText}>No URL available for this title.</Text>
            </View>
          )}
        </View>

        {/* Bottom Navigation Bar */}
        <View style={styles.toolbar}>
          <AnimatedPressable
            onPress={() => webViewRef.current?.goBack()}
            disabled={!canGoBack}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={[styles.toolBtn, !canGoBack && styles.toolBtnDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={canGoBack ? colors.textPrimary : colors.textMuted}
            />
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => webViewRef.current?.goForward()}
            disabled={!canGoForward}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={[styles.toolBtn, !canGoForward && styles.toolBtnDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Forward"
          >
            <Ionicons
              name="chevron-forward"
              size={22}
              color={canGoForward ? colors.textPrimary : colors.textMuted}
            />
          </AnimatedPressable>

          <AnimatedPressable
            onPress={handleReloadOrStop}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.toolBtn}
            accessibilityRole="button"
            accessibilityLabel={isLoading ? 'Stop loading' : 'Reload page'}
          >
            <Ionicons
              name={isLoading ? 'close' : 'refresh'}
              size={20}
              color={colors.textPrimary}
            />
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => void handleShare()}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.toolBtn}
            accessibilityRole="button"
            accessibilityLabel="Share page link"
          >
            <Ionicons
              name="share-outline"
              size={20}
              color={colors.textPrimary}
            />
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => void handleOpenInSafari()}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.toolBtn}
            accessibilityRole="button"
            accessibilityLabel="Open in external browser"
          >
            <Ionicons
              name="open-outline"
              size={20}
              color={colors.textPrimary}
            />
          </AnimatedPressable>
        </View>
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
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  titleText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hostText: {
    fontSize: 11,
    color: colors.textTertiary,
  },
  progressTrack: {
    height: 2,
    backgroundColor: colors.canvas,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
  },
  webWrap: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.border,
  },
  toolBtn: {
    width: 42,
    height: 36,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnDisabled: {
    opacity: 0.4,
  },
});
