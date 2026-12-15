import React from 'react';
import { StyleSheet, View } from 'react-native';

export type ReaderTintPreset = 'none' | 'warm' | 'sepia' | 'blue_filter';

export interface ReaderOverlayProps {
  /** Extra-dim AMOLED black opacity in range 0..0.75 */
  dimLevel: number;
  /** Pure-JS color tint overlay preset */
  tintPreset: ReaderTintPreset;
}

const MAX_DIM_LEVEL = 0.75;

function getTintColor(preset: ReaderTintPreset): string | null {
  switch (preset) {
    case 'warm':
      return 'rgba(255, 166, 77, 0.14)';
    case 'sepia':
      return 'rgba(180, 128, 68, 0.18)';
    case 'blue_filter':
      return 'rgba(255, 140, 40, 0.22)';
    case 'none':
    default:
      return null;
  }
}

/**
 * Pure-JS Expo Go-compatible AMOLED dimmer and color tint overlay.
 * Mounted above the reader canvas and below the HUD with pointerEvents="none".
 */
export const ReaderOverlay: React.FC<ReaderOverlayProps> = React.memo(
  ({ dimLevel, tintPreset }) => {
    const clampedDim = Number.isFinite(dimLevel)
      ? Math.max(0, Math.min(MAX_DIM_LEVEL, dimLevel))
      : 0;
    const tintColor = getTintColor(tintPreset);

    if (clampedDim <= 0.001 && !tintColor) {
      return null;
    }

    return (
      <View style={styles.root} pointerEvents="none">
        {tintColor ? (
          <View
            style={[StyleSheet.absoluteFill, { backgroundColor: tintColor }]}
            pointerEvents="none"
          />
        ) : null}
        {clampedDim > 0.001 ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: `rgba(0, 0, 0, ${clampedDim.toFixed(3)})` },
            ]}
            pointerEvents="none"
          />
        ) : null}
      </View>
    );
  }
);

ReaderOverlay.displayName = 'ReaderOverlay';

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
});
