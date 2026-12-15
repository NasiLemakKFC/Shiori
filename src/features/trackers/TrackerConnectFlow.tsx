import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTrackerStore } from '../../store/useTrackerStore';
import type { TrackerId } from '../../types/tracker';
import { TrackerAuthWebViewModal } from './TrackerAuthWebViewModal';
import {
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
 * Coordinates the two-stage iOS-safe OAuth flow (`TrackerSetupModal` -> 240ms
 * dismissal -> `TrackerAuthWebViewModal` -> token exchange) without concurrent
 * native `<Modal>` collisions.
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
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (handoffTimerRef.current !== null) {
        clearTimeout(handoffTimerRef.current);
        handoffTimerRef.current = null;
      }
    };
  }, []);

  const clearHandoffTimer = useCallback(() => {
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  const handleLaunchOAuth = useCallback(
    (params: OAuthLaunchParams) => {
      clearHandoffTimer();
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
    setWebViewVisible(false);
    setOauthLaunch(null);
  }, []);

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

  return (
    <>
      <TrackerSetupModal
        visible={visible}
        trackerId={trackerId}
        onLaunchOAuth={handleLaunchOAuth}
        onSuccess={() => onConnected?.(trackerId)}
        onClose={onClose}
      />

      <TrackerAuthWebViewModal
        visible={webViewVisible}
        trackerId={oauthLaunch?.trackerId ?? trackerId}
        authorizeUrl={oauthLaunch?.authorizeUrl ?? ''}
        expectedState={oauthLaunch?.state}
        onMalCode={handleMalCode}
        onAnilistToken={handleAnilistToken}
        onError={handleWebViewError}
        onClose={handleWebViewClose}
      />
    </>
  );
}
