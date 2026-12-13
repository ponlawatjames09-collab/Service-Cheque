import crypto from 'crypto';

// Salted scrypt hash for the system admin PIN when SERVICE_BILLING_ADMIN_PIN env is unset
const FALLBACK_PIN_SALT = '5df32287c9430dae10d5eb0aeb184275';
const FALLBACK_PIN_HASH =
  '944992b1f2d24315f76ef88d1a2e29c4ad59f76aae5b66fc5650170f1f9a2ccb5c818da0e4ff586c973ec0bdc5bd8bdd2697fc40411fbff99590dcc9fd452bbb';

const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const PIN_WINDOW_MS = 5 * 60 * 1000;
const PIN_MAX_ATTEMPTS = 8;

const runtimeSigningKey = crypto.randomBytes(32);
const pinFailures = new Map<string, { count: number; resetAt: number }>();

export interface AdminAuthReqLike {
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return runtimeSigningKey;
}

export function getClientIp(req: AdminAuthReqLike): string {
  const xff = req.headers?.['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : xff;
  if (typeof first === 'string' && first.trim()) {
    return first.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function isPinRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = pinFailures.get(ip);
  if (!entry) return false;
  if (now > entry.resetAt) {
    pinFailures.delete(ip);
    return false;
  }
  return entry.count >= PIN_MAX_ATTEMPTS;
}

export function recordPinFailure(ip: string): void {
  const now = Date.now();
  const entry = pinFailures.get(ip);
  if (!entry || now > entry.resetAt) {
    pinFailures.set(ip, { count: 1, resetAt: now + PIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearPinFailures(ip: string): void {
  pinFailures.delete(ip);
}

export function verifyAdminPin(candidate: string): boolean {
  const cleaned = candidate.trim();
  if (!cleaned || cleaned.length > 64) return false;

  const envPin = process.env.SERVICE_BILLING_ADMIN_PIN?.trim();
  if (envPin) {
    const a = crypto.createHash('sha256').update(cleaned).digest();
    const b = crypto.createHash('sha256').update(envPin).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(cleaned, FALLBACK_PIN_SALT, 64);
  const expected = Buffer.from(FALLBACK_PIN_HASH, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function issueAdminToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(
    JSON.stringify({ role: 'service_billing_admin', exp: expiresAt })
  ).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sigB64}`, expiresAt };
}

export function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return false;
  }
  if (actualSig.length !== expectedSig.length) return false;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return false;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return (
      payload.role === 'service_billing_admin' &&
      typeof payload.exp === 'number' &&
      payload.exp > Date.now()
    );
  } catch {
    return false;
  }
}

export function getBearerToken(req: AdminAuthReqLike): string | null {
  const raw = req.headers?.authorization ?? req.headers?.Authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}
