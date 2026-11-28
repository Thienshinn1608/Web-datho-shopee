import { ReferralError } from './types.ts';

/** Explicit opt-in, one bounded batch; scheduling is an operator decision. */
export function referralWorkerOptions(env: Readonly<Record<string, string | undefined>> = process.env) {
  const flag = env.REFERRAL_SETTLEMENT_WORKER_ENABLED ?? 'false';
  if (flag !== 'true' && flag !== 'false') throw new ReferralError('Invalid referral settlement worker flag.', 500);
  const raw = env.REFERRAL_SETTLEMENT_BATCH_SIZE ?? '100';
  if (!/^\d{1,3}$/.test(raw)) throw new ReferralError('Invalid referral settlement batch size.', 500);
  const batchSize = Number(raw);
  if (batchSize < 1 || batchSize > 200) throw new ReferralError('Invalid referral settlement batch size.', 500);
  return { enabled: flag === 'true', batchSize };
}
