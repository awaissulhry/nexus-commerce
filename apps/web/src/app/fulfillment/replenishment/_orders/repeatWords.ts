/** "Every 6 weeks". Pure. */
const UNIT: Record<string, [string, string]> = { DAILY: ['day', 'days'], WEEKLY: ['week', 'weeks'], MONTHLY: ['month', 'months'], QUARTERLY: ['3 months', 'quarters'] }
export function everyWords(schedule: { cadence: string; interval: number; isActive: boolean } | null): string {
  if (!schedule?.isActive) return 'No schedule: a saved list'
  const [one, many] = UNIT[schedule.cadence] ?? ['time', 'times']
  return schedule.interval === 1 ? `Every ${one}` : `Every ${schedule.interval} ${many}`
}
