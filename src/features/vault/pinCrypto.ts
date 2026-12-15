import * as SecureStore from 'expo-secure-store';

const PIN_STORAGE_KEY = 'mihon_vault_pin_hash_v1';
const HASH_ITERATIONS = 1024;
const PIN_REGEX = /^\d{4,6}$/;

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// Standard FIPS 180-4 SHA-256 round constants
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8ToBytes(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      }
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr(n: number, x: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure JavaScript SHA-256 (FIPS 180-4) producing a 64-char lowercase hex digest.
 * Zero native dependencies — 100% compatible with Expo Go and Hermes.
 */
export function sha256Hex(message: string): string {
  const data = utf8ToBytes(message);
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor(bitLen / 0x100000000);
  const bitLenLo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    const seed = `${Date.now()}-${Math.random()}-${Math.random()}`;
    const digest = sha256Hex(seed);
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = parseInt(digest.slice(i * 2, i * 2 + 2), 16);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function derivePinHash(pin: string, salt: string): string {
  let hash = sha256Hex(`mihon-vault:v1:${salt}:${pin}`);
  for (let i = 0; i < HASH_ITERATIONS; i += 1) {
    hash = sha256Hex(`${hash}:${salt}:${pin}:${i}`);
  }
  return hash;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

interface ParsedStoredPin {
  length: number;
  salt: string;
  hash: string;
}

function parseStoredPinRecord(raw: string | null): ParsedStoredPin | null {
  if (!raw) return null;
  const parts = raw.split('$');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return null;
  }
  const length = Number.parseInt(parts[1], 10);
  if (Number.isNaN(length) || length < 4 || length > 6) {
    return null;
  }
  const salt = parts[2];
  const hash = parts[3];
  if (!salt || !hash) {
    return null;
  }
  return { length, salt, hash };
}

/**
 * Validates that a PIN is strictly 4 to 6 numeric digits.
 */
export function isValidPin(pin: string): boolean {
  return PIN_REGEX.test(pin);
}

/**
 * Returns true if a vault PIN hash is currently saved in SecureStore.
 */
export async function hasStoredPin(): Promise<boolean> {
  const available = await SecureStore.isAvailableAsync();
  if (!available) return false;
  const raw = await SecureStore.getItemAsync(PIN_STORAGE_KEY, SECURE_STORE_OPTIONS);
  return parseStoredPinRecord(raw) !== null;
}

/**
 * Returns the configured PIN length (4..6) if a PIN is stored, else `null`.
 */
export async function getStoredPinLength(): Promise<number | null> {
  const available = await SecureStore.isAvailableAsync();
  if (!available) return null;
  const raw = await SecureStore.getItemAsync(PIN_STORAGE_KEY, SECURE_STORE_OPTIONS);
  const parsed = parseStoredPinRecord(raw);
  return parsed ? parsed.length : null;
}

/**
 * Hashes a 4–6 digit PIN with a fresh random salt and saves it in iOS Keychain / SecureStore.
 */
export async function savePin(pin: string): Promise<void> {
  if (!isValidPin(pin)) {
    throw new Error('PIN must be 4 to 6 numeric digits.');
  }
  const available = await SecureStore.isAvailableAsync();
  if (!available) {
    throw new Error('SecureStore is not available on this device.');
  }
  const salt = generateSaltHex(16);
  const hash = derivePinHash(pin, salt);
  const serialized = `v1$${pin.length}$${salt}$${hash}`;
  await SecureStore.setItemAsync(PIN_STORAGE_KEY, serialized, SECURE_STORE_OPTIONS);
}

/**
 * Verifies a candidate PIN against the salted hash stored in SecureStore.
 */
export async function verifyPin(pin: string): Promise<boolean> {
  if (!isValidPin(pin)) {
    return false;
  }
  const available = await SecureStore.isAvailableAsync();
  if (!available) {
    return false;
  }
  const raw = await SecureStore.getItemAsync(PIN_STORAGE_KEY, SECURE_STORE_OPTIONS);
  const parsed = parseStoredPinRecord(raw);
  if (!parsed) {
    return false;
  }
  const candidate = derivePinHash(pin, parsed.salt);
  return constantTimeEquals(candidate, parsed.hash);
}

/**
 * Removes the stored PIN hash from SecureStore.
 */
export async function clearPin(): Promise<void> {
  const available = await SecureStore.isAvailableAsync();
  if (!available) return;
  await SecureStore.deleteItemAsync(PIN_STORAGE_KEY, SECURE_STORE_OPTIONS);
}
