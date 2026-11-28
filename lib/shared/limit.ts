import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export function rateLimitKey(request: Request): string {
  const address = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  return isIP(address) ? createHash('sha256').update(address).digest('hex') : 'unknown';
}

/** Only a configured proxy that strips and overwrites XFF may supply an IP. */
export function requestRateLimitKey(request: Request): string {
  return process.env.TRUST_PROXY_HEADERS === 'true' ? rateLimitKey(request) : 'unknown';
}

export function identifierRateLimitKey(identifier: string): string {
  return createHash('sha256').update(identifier.trim().toLowerCase()).digest('hex');
}

export function createLimiter(max: number, windowMs: number, maxClients = 4096) {
  const hitsByClient = new Map<string, number[]>();
  let nextSweep = 0;
  const capacity = Math.max(1, maxClients);
  return (client: string, now = Date.now()) => {
    if (now >= nextSweep) {
      for (const [key, hits] of hitsByClient) {
        const active = hits.filter(time => now - time < windowMs);
        if (active.length) hitsByClient.set(key, active);
        else hitsByClient.delete(key);
      }
      nextSweep = now + windowMs;
    }
    const hits = (hitsByClient.get(client) || []).filter(time => now - time < windowMs);
    if (hits.length >= max) {
      hitsByClient.delete(client);
      hitsByClient.set(client, hits);
      return false;
    }
    hits.push(now);
    hitsByClient.delete(client);
    hitsByClient.set(client, hits);
    if (hitsByClient.size > capacity) {
      const oldest = hitsByClient.keys().next().value;
      if (oldest !== undefined) hitsByClient.delete(oldest);
    }
    return true;
  };
}

type RateLimitEnvironment = { NODE_ENV?: string; APP_ENV?: string; RATE_LIMIT_ENABLED?: string };

function mayDisableRateLimit(environment: RateLimitEnvironment): boolean {
  return environment.RATE_LIMIT_ENABLED === 'false'
    && (environment.NODE_ENV === 'test'
      || (environment.NODE_ENV === 'development' && environment.APP_ENV === 'local'));
}

/**
 * The opt-out exists only for an explicitly identified local development
 * runtime or automated tests. In every other runtime (including production
 * misconfiguration), the limiter remains
 * active. Authentication, authorization, OTP replay checks and validation are
 * independent controls and are never affected by this switch.
 */
export function createConfiguredLimiter(
  max: number,
  windowMs: number,
  maxClients = 4096,
  getEnvironment: () => RateLimitEnvironment = () => process.env,
) {
  const limit = createLimiter(max, windowMs, maxClients);
  return (client: string, now = Date.now()) => mayDisableRateLimit(getEnvironment()) || limit(client, now);
}

export const allowSubmission = createConfiguredLimiter(30, 60_000);
export const allowLogin = createConfiguredLimiter(5, 60_000);
export const allowAccountLookup = createConfiguredLimiter(20, 60_000);
export const allowCustomerAuth = createConfiguredLimiter(10, 60_000);
export const allowCustomerLoginIdentifier = createConfiguredLimiter(10, 60_000);
export const allowAdminLoginIdentifier = createConfiguredLimiter(5, 60_000);
export const allowClaim = createConfiguredLimiter(20, 60_000);
export const allowPrivacyRequests = createConfiguredLimiter(10, 60_000);
