const WINDOW_MS = 15 * 60 * 1000;
// Per client + account: stops one device from guessing a password.
const MAX_ATTEMPTS = 5;
// Per account from any address: stops guessing spread across many IPs.
// Kept well above the per-client limit so one mistyping user never locks others out.
const MAX_ACCOUNT_ATTEMPTS = 20;
// Above this many tracked keys, expired entries are swept before adding more.
const PRUNE_THRESHOLD = 5000;

type Bucket = { count: number; resetAt: number };
const attempts = new Map<string, Bucket>();

const accountKey = (identifier: string) => `account:${identifier}`;

function prune(now: number) {
  if (attempts.size < PRUNE_THRESHOLD) return;
  for (const [key, bucket] of attempts) if (bucket.resetAt <= now) attempts.delete(key);
}

function hit(key: string, now: number) {
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    const fresh = { count: 1, resetAt: now + WINDOW_MS };
    attempts.set(key, fresh);
    return fresh;
  }
  current.count += 1;
  return current;
}

export function consumeLoginAttempt(identifier: string, account?: string, now = Date.now()) {
  prune(now);
  const client = hit(identifier, now);
  const perAccount = account ? hit(accountKey(account), now) : null;
  const blocked = [client.count > MAX_ATTEMPTS ? client : null, perAccount && perAccount.count > MAX_ACCOUNT_ATTEMPTS ? perAccount : null]
    .filter((bucket): bucket is Bucket => bucket !== null);
  return {
    allowed: blocked.length === 0,
    retryAfter: blocked.length ? Math.max(1, Math.ceil((Math.max(...blocked.map((bucket) => bucket.resetAt)) - now) / 1000)) : 0,
  };
}

export function clearLoginAttempts(identifier: string, account?: string) {
  attempts.delete(identifier);
  if (account) attempts.delete(accountKey(account));
}

export function trackedLoginAttemptKeys() {
  return attempts.size;
}
