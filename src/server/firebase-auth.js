// Verifies Firebase Auth ID tokens inside Workers (no Admin SDK needed), following
// https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
import { b64uDecode } from './crypto.js';

export const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SEC = 300;

let jwksCache = { keys: null, expiresAt: 0 };
export function resetJwksCache() { jwksCache = { keys: null, expiresAt: 0 }; }

async function signingKeys(fetchImpl, nowMs) {
  if (jwksCache.keys && jwksCache.expiresAt > nowMs) return jwksCache.keys;
  const res = await fetchImpl(FIREBASE_JWKS_URL);
  if (!res.ok) throw new Error(`Could not fetch Firebase signing keys (${res.status})`);
  const { keys } = await res.json();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') || '')?.[1] || 3600);
  jwksCache = { keys, expiresAt: nowMs + maxAge * 1000 };
  return keys;
}

export class TokenError extends Error {}

const decodePart = (part) => JSON.parse(new TextDecoder().decode(b64uDecode(part)));

/**
 * Returns the verified claims, or throws TokenError.
 * Checks: RS256 signature by a current Google key, aud = project, iss = securetoken/project,
 * exp in the future, iat and auth_time not in the future, non-empty sub.
 */
export async function verifyFirebaseIdToken(token, projectId, { fetch: fetchImpl, now }) {
  if (!projectId) throw new TokenError('Firebase is not configured on the server (FIREBASE_PROJECT_ID)');
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new TokenError('Malformed token');
  let header, claims;
  try { header = decodePart(parts[0]); claims = decodePart(parts[1]); } catch { throw new TokenError('Malformed token'); }
  if (header.alg !== 'RS256' || !header.kid) throw new TokenError('Unexpected token algorithm');

  const nowMs = now();
  const nowSec = Math.floor(nowMs / 1000);
  let keys = await signingKeys(fetchImpl, nowMs);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { resetJwksCache(); keys = await signingKeys(fetchImpl, nowMs); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new TokenError('Unknown signing key');

  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uDecode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new TokenError('Bad token signature');

  if (claims.aud !== projectId) throw new TokenError('Token is for another project');
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new TokenError('Unexpected token issuer');
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) throw new TokenError('Token expired');
  if (typeof claims.iat !== 'number' || claims.iat > nowSec + CLOCK_SKEW_SEC) throw new TokenError('Token issued in the future');
  if (typeof claims.auth_time === 'number' && claims.auth_time > nowSec + CLOCK_SKEW_SEC) throw new TokenError('Bad auth time');
  if (!claims.sub || typeof claims.sub !== 'string' || claims.sub.length > 128) throw new TokenError('Missing subject');
  return claims;
}
