export interface NotificationRecord {
  message?: unknown
  at?: unknown
}

/** Error-only notification throttle: the same failure is not repeated within six hours, while a different failure is shown immediately. */
export function shouldNotifyError(previous: unknown, message: string, nowMs: number, throttleMs = 6 * 60 * 60 * 1000): boolean {
  if (previous === null || typeof previous !== 'object') return true
  const row = previous as NotificationRecord
  return !(row.message === message && typeof row.at === 'number' && nowMs - row.at < throttleMs)
}
