import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTrackerStore } from '../../store/useTrackerStore';
import type { TrackerId } from '../../types/tracker';
import { TrackerAuthWebViewModal } from './TrackerAuthWebViewModal';
import {
  type MalSafariSession,
  type OAuthLaunchParams,
  TrackerSetupModal,
} from './TrackerSetupModal';

export interface TrackerConnectFlowProps {
  visible: boolean;
  trackerId: TrackerId;
  onConnected?: (trackerId: TrackerId) => void;
  onClose: () => void;
}

const MODAL_HANDOFF_DELAY_MS = 240;

/**
 * Coordinates the iOS-safe OAuth flow (`TrackerSetupModal` <-> 240ms
 * dismissal <-> `TrackerAuthWebViewModal` / Safari fallback -> token exchange)
 * without concurrent native `<Modal>` collisions.
 */
export function TrackerConnectFlow({
  visible,
  trackerId,
  onConnected,
  onClose,
}: TrackerConnectFlowProps) {
  const completeMalAuth = useTrackerStore((s) => s.completeMalAuth);
  const completeAnilistAuth = useTrackerStore((s) => s.completeAnilistAuth);

  const [oauthLaunch, setOauthLaunch] = useState<OAuthLaunchParams | null>(null);
  const [webViewVisible, setWebViewVisible] = useState(false);
  const [safariResumeVisible, setSafariResumeVisible] = useState(false);
  const [safariResumeTrackerId, setSafariResumeTrackerId] =
    useState<TrackerId | null>(null);
  const [safariMalSession, setSafariMalSession] =
    useState<MalSafariSession | null>(null);
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (handoffTimerRef.current !== null) {
        clearTimeout(handoffTimerRef.current);
        handoffTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setSafariResumeVisible(false);
      setSafariResumeTrackerId(null);
      setSafariMalSession(null);
    }
  }, [visible]);

  const clearHandoffTimer = useCallback(() => {
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  const handleSetupClose = useCallback(() => {
    setSafariResumeVisible(false);
    setSafariResumeTrackerId(null);
    setSafariMalSession(null);
    onClose();
  }, [onClose]);

  const handleLaunchOAuth = useCallback(
    (params: OAuthLaunchParams) => {
      clearHandoffTimer();
      setSafariResumeVisible(false);
      setSafariResumeTrackerId(null);
      setSafariMalSession(null);
      setOauthLaunch(params);
      onClose();
      handoffTimerRef.current = setTimeout(() => {
        handoffTimerRef.current = null;
        setWebViewVisible(true);
      }, MODAL_HANDOFF_DELAY_MS);
    },
    [clearHandoffTimer, onClose],
  );

  const handleWebViewClose = useCallback(() => {
    clearHandoffTimer();
    setWebViewVisible(false);
    setOauthLaunch(null);
  }, [clearHandoffTimer]);

  const handleOpenInSafariFromWebView = useCallback(() => {
    const launch = oauthLaunch;
    clearHandoffTimer();
    setWebViewVisible(false);
    setOauthLaunch(null);

    if (!launch) return;

    void Linking.openURL(launch.authorizeUrl).catch(() => {
      Alert.alert('Cannot Open Safari', launch.authorizeUrl);
    });

    const nextMalSession: MalSafariSession | null =
      launch.trackerId === 'mal' && launch.codeVerifier
        ? {
            codeVerifier: launch.codeVerifier,
            state: launch.state,
          }
        : null;

    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null;
      setSafariResumeTrackerId(launch.trackerId);
      setSafariMalSession(nextMalSession);
      setSafariResumeVisible(true);
    }, MODAL_HANDOFF_DELAY_MS);
  }, [clearHandoffTimer, oauthLaunch]);

  const handleMalCode = useCallback(
    (code: string) => {
      const launch = oauthLaunch;
      setWebViewVisible(false);
      setOauthLaunch(null);
      if (!launch || !launch.codeVerifier) return;

      void (async () => {
        try {
          const account = await completeMalAuth(
            launch.clientId,
            code,
            launch.codeVerifier ?? '',
          );
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          );
          Alert.alert(
            'MyAnimeList Connected',
            account.username
              ? `Signed in as @${account.username}.`
              : 'MyAnimeList account connected.',
          );
          onConnected?.('mal');
        } catch (err) {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Error,
          );
          Alert.alert(
            'MyAnimeList Sign-In Failed',
            err instanceof Error
              ? err.message
              : 'Could not complete MyAnimeList authentication.',
          );
        }
      })();
    },
    [completeMalAuth, oauthLaunch, onConnected],
  );

  const handleAnilistToken = useCallback(
    (accessToken: string) => {
      const launch = oauthLaunch;
      setWebViewVisible(false);
      setOauthLaunch(null);

      void (async () => {
        try {
          const account = await completeAnilistAuth(
            accessToken,
            launch?.clientId,
          );
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          );
          Alert.alert(
            'AniList Connected',
            account.username
              ? `Signed in as @${account.username}.`
              : 'AniList account connected.',
          );
          onConnected?.('anilist');
        } catch (err) {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Error,
          );
          Alert.alert(
            'AniList Sign-In Failed',
            err instanceof Error
              ? err.message
              : 'Could not verify AniList token.',
          );
        }
      })();
    },
    [completeAnilistAuth, oauthLaunch, onConnected],
  );

  const handleWebViewError = useCallback((message: string) => {
    setWebViewVisible(false);
    setOauthLaunch(null);
    Alert.alert('Sign-In Error', message);
  }, []);

  const effectiveSetupVisible = visible || safariResumeVisible;
  const effectiveSetupTrackerId =
    safariResumeVisible && safariResumeTrackerId
      ? safariResumeTrackerId
      : trackerId;

  return (
    <>
      <TrackerSetupModal
        visible={effectiveSetupVisible}
        trackerId={effectiveSetupTrackerId}
        initialMalSafariSession={safariResumeVisible ? safariMalSession : null}
        onLaunchOAuth={handleLaunchOAuth}
        onSuccess={() => onConnected?.(effectiveSetupTrackerId)}
        onClose={handleSetupClose}
      />

      <TrackerAuthWebViewModal
        visible={webViewVisible}
        trackerId={oauthLaunch?.trackerId ?? trackerId}
        authorizeUrl={oauthLaunch?.authorizeUrl ?? ''}
        expectedState={oauthLaunch?.state}
        onMalCode={handleMalCode}
        onAnilistToken={handleAnilistToken}
        onOpenInSafari={handleOpenInSafariFromWebView}
        onError={handleWebViewError}
        onClose={handleWebViewClose}
      />
    </>
  );
}
