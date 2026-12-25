/**
 * What the log of an engine says about places it asked for and that were not set; null when they were. Its own file, without
 * imports: the hourly plan and the autopilot said "applied" for a write that gave way to a person's change, or was refused.
 */
export function placesNotSet(answer: unknown): string | null {
  const { mode, deniedAt, reason } = (answer ?? {}) as { mode?: string; deniedAt?: string; reason?: string }
  if (mode !== 'blocked') return null
  return deniedAt === 'persons_change' ? 'waits: a person has just changed a place of this campaign; looked at again on the next run' : `not set: ${reason ?? 'refused'}`
}
