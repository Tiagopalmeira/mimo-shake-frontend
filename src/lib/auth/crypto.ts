import type { PinVerifier } from '@/lib/api/types';

// Verificadores PBKDF2-SHA256 via WebCrypto. Nunca guardamos senha nem PIN em claro.

export const PASSWORD_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const DEFAULT_BITS = 256;

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto indisponível neste navegador (é preciso HTTPS ou localhost).');
  return s;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function pbkdf2(secret: string, salt: Uint8Array, iterations: number, bits = DEFAULT_BITS): Promise<Uint8Array> {
  const key = await subtle().importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const buf = await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    bits,
  );
  return new Uint8Array(buf);
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** Cria um verificador (salt aleatório + hash) para uma senha ou PIN. */
export async function createVerifier(secret: string, iterations = PASSWORD_ITERATIONS): Promise<PinVerifier> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await pbkdf2(secret, salt, iterations);
  return { salt: bytesToBase64(salt), hash: bytesToBase64(hash), iterations };
}

/** Confere um segredo contra um verificador (o tamanho do hash define os bits derivados). */
export async function verifySecret(secret: string, verifier: PinVerifier): Promise<boolean> {
  if (!secret || !verifier?.salt || !verifier.hash || !verifier.iterations) return false;
  const expected = base64ToBytes(verifier.hash);
  const derived = await pbkdf2(secret, base64ToBytes(verifier.salt), verifier.iterations, expected.length * 8);
  return constantTimeEqual(derived, expected);
}
