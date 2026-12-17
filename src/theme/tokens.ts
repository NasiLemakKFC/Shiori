import { StyleSheet, type TextStyle } from 'react-native';

/**
 * Shiori iOS AMOLED Dark Design System
 * Modeled after Komikku's clean dark minimalism with true #000000 OLED canvas.
 */
export const colors = {
  // Surfaces
  canvas: '#000000',
  surface: '#0D0D0F',
  surfaceElevated: '#121216',
  card: '#16161A',
  cardPressed: '#1F1F26',
  input: '#18181D',
  overlay: 'rgba(0, 0, 0, 0.72)',
  blurTint: 'rgba(13, 13, 15, 0.82)',

  // Borders
  border: '#242429',
  borderSubtle: '#1A1A1F',
  borderFocused: '#5B8DEF',

  // Brand & Accents
  accent: '#5B8DEF',
  accentMuted: 'rgba(91, 141, 239, 0.16)',
  accentPressed: '#4A7CE0',
  accentForeground: '#FFFFFF',

  // Private Vault Accents
  vault: '#A855F7',
  vaultMuted: 'rgba(168, 85, 247, 0.16)',
  vaultAmber: '#F59E0B',
  vaultAmberMuted: 'rgba(245, 158, 11, 0.16)',
  vaultBorder: 'rgba(168, 85, 247, 0.35)',

  // Text
  textPrimary: '#FFFFFF',
  textSecondary: '#A1A1AA',
  textTertiary: '#71717A',
  textMuted: '#52525B',
  textOnAccent: '#FFFFFF',

  // Semantic
  success: '#22C55E',
  successMuted: 'rgba(34, 197, 94, 0.16)',
  warning: '#F59E0B',
  warningMuted: 'rgba(245, 158, 11, 0.16)',
  danger: '#EF4444',
  dangerMuted: 'rgba(239, 68, 68, 0.16)',

  // Reader Backgrounds
  readerBlack: '#000000',
  readerDarkGray: '#141416',
  readerSepia: '#1E1A14',

  // Badges
  unreadBadgeBg: '#5B8DEF',
  unreadBadgeText: '#FFFFFF',
  downloadedBadgeBg: '#22C55E',
  downloadedBadgeText: '#000000',
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 9999,
} as const;

/**
 * iOS Human Interface Guidelines dark-mode typography scale.
 */
export const typography: Record<string, TextStyle> = {
  largeTitle: {
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.textPrimary,
  },
  title1: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.textPrimary,
  },
  title2: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  title3: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  headline: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  body: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '400',
    color: colors.textPrimary,
  },
  callout: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '400',
    color: colors.textPrimary,
  },
  subheadline: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    color: colors.textSecondary,
  },
  caption1: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  caption2: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.1,
    color: colors.textTertiary,
  },
};

export const layout = {
  hairline: StyleSheet.hairlineWidth,
  tabBarHeight: 84,
  headerHeight: 44,
  coverAspectRatio: 2 / 3,
  hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
} as const;

export const theme = {
  colors,
  spacing,
  radii,
  typography,
  layout,
} as const;

export type Theme = typeof theme;
