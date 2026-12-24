const STALE_PENDING_MS = 10 * 60 * 1000;

/** Rekod gagal, atau PENDING yang tersangkut lebih 10 minit (Worker terhenti). */
export function unsentArchiveFilter(now = new Date()) {
  const cutoff = new Date(now.getTime() - STALE_PENDING_MS).toISOString();
  return `state.eq.FAILED,and(state.eq.PENDING,updated_at.lt.${cutoff})`;
}
