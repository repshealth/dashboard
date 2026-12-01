import type { Ga4Call, Ga4Key } from '../traffic/ga4';

/**
 * Google Analytics Data API with a service account: signs a short JWT with the key, swaps it for
 * an access token (kept for its hour), then calls the property.
 */
const tokens = new Map<string, { token: string; until: number }>();

const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === 'string' ? new TextEncoder().encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ''; for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function accessToken(key: Ga4Key): Promise<string> {
  const hit = tokens.get(key.clientEmail);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const pem = key.privateKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: key.clientEmail, scope: 'https://www.googleapis.com/auth/analytics.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, new TextEncoder().encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const out = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !out.access_token) throw new Error(`Google didn’t accept the service account key: ${out.error_description || out.error || res.status}`);
  tokens.set(key.clientEmail, { token: out.access_token, until: Date.now() + (out.expires_in ?? 3600) * 1000 });
  return out.access_token;
}

export const ga4Call: Ga4Call = async (key, propertyId, method, body) => {
  const token = await accessToken(key);
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}${method}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string; status?: string } };
  if (!res.ok || out.error) {
    const msg = out.error?.message || `Google returned ${res.status}`;
    if (res.status === 403) throw new Error(`No access to GA4 property ${propertyId}. Add ${key.clientEmail} as a Viewer in that property (Admin › Property access management). (${msg})`);
    if (/has not been used|is disabled/i.test(msg)) throw new Error(`Turn on the “Google Analytics Data API” in the Google Cloud project, then try again. (${msg})`);
    throw new Error(msg);
  }
  return out;
};
