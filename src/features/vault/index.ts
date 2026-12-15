export {
  clearPin,
  getStoredPinLength,
  hasStoredPin,
  isValidPin,
  savePin,
  sha256Hex,
  verifyPin,
} from './pinCrypto';

export { useVaultAutoLock } from './useVaultAutoLock';
export type { VaultAutoLockResult } from './useVaultAutoLock';

export { VaultAuthModal } from './VaultAuthModal';
export type { VaultAuthModalProps } from './VaultAuthModal';

export { EXPO_GO_FACE_ID_MESSAGE } from '../../store/useVaultStore';
export type {
  BiometricKind,
  BiometricToggleResult,
  VaultAuthModalMode,
  VaultStoreState,
} from '../../store/useVaultStore';
