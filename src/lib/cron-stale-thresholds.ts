// How long a monitored cron may go without a successful heartbeat before
// heartbeat-check alerts. Must exceed the job's schedule interval (vercel.json)
// with slack, or a healthy job alerts between runs.
export const STALE_AFTER_HOURS: Record<string, number> = {
  // daily at 04:15 UTC
  "mou-report-reminders": 36,
  // weekly, Mondays 03:30 UTC — 8 days = one interval + a day of slack
  "mou-weekly-digest": 8 * 24,
}

export function isHeartbeatStale(jobName: string, lastSuccessMs: number | null, nowMs: number): boolean {
  const hours = STALE_AFTER_HOURS[jobName]
  if (hours === undefined) throw new Error(`no stale threshold configured for cron job "${jobName}"`)
  return !lastSuccessMs || nowMs - lastSuccessMs > hours * 60 * 60 * 1000
}
