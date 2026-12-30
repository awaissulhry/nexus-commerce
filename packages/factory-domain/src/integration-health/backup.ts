/**
 * The note that the server's backup script leaves for the app (infra/factory/server/backup.sh), pure: what it means at a moment. Times and numbers alone.
 */
export interface BackupNote {
  /** Since when a copy is expected each night. */
  readonly setUpAt: Date
  /** When the last copy was made; null: none yet. */
  readonly finishedAt: Date | null
  /** How big the whole repository of copies is. */
  readonly bytes: number | null
  /** The places outside this repository a copy should go to, and how many it reached last time. */
  readonly copies: number
  readonly copiesDone: number
  /** When it last reached every one of them. */
  readonly copiedAt: Date | null
  /** The weekly look into the stored data, and whether it found damage (until a look is good again). */
  readonly checkedAt: Date | null
  readonly damaged: boolean
}

export const BACKUP_STATES = ['ok', 'here_only', 'copy_late', 'late', 'damaged'] as const
/**
 * `damaged` the stored copies did not pass their check; `late` no copy was made for BACKUP_LATE_MS; `copy_late` made, but it did not reach every other place for so long; `here_only` made, and no other place is set
 * up: it lies on the machine it should save; `ok` made, and everywhere.
 */
export type BackupState = (typeof BACKUP_STATES)[number]

/** A night and a half: a missed night is told the same day, a machine that woke later is forgiven. */
export const BACKUP_LATE_MS = 36 * 3_600_000

export function backupStateOf(note: BackupNote, now: Date): BackupState {
  const old = (at: Date | null): boolean => now.getTime() - (at ?? note.setUpAt).getTime() > BACKUP_LATE_MS
  if (note.damaged) return 'damaged'
  if (old(note.finishedAt)) return 'late'
  if (note.copies === 0) return 'here_only'
  return old(note.copiedAt) ? 'copy_late' : 'ok'
}

/** Whether the Owner must hear of it. A copy on this machine alone is said on the page, never rung: nothing failed. */
export const backupIll = (state: BackupState): boolean => state === 'late' || state === 'copy_late' || state === 'damaged'
