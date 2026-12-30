/**
 * The note that the server's automatic leaves for the app at each look (infra/factory/server/auto.sh: finished builds go in by themselves), pure: what it
 * means at a moment. Codes, times and numbers alone.
 */
export const UPDATE_TROUBLES = ['DISK', 'STOPPED', 'BACK', 'HELP', 'CUT', 'SILENT'] as const
/**
 * `DISK` too little room, `STOPPED` it did not go in (nothing was changed), `BACK` it did not open and the build before it runs again, `HELP` not every
 * program runs, `CUT` an update was cut in the middle, `SILENT` for a day nobody learnt which build waits.
 */
export type UpdateTrouble = (typeof UPDATE_TROUBLES)[number]

export interface UpdateNote {
  readonly lookedAt: Date
  readonly on: boolean
  /** The build that runs, by its ten letters and digits, and since when. */
  readonly build: string | null
  readonly runsSince: Date | null
  readonly trouble: { readonly code: UpdateTrouble; readonly build: string | null; readonly since: Date; readonly free: number | null; readonly need: number | null } | null
}

/** It looks every ten minutes: a day without a look is a clock that stands still. */
export const LOOK_LATE_MS = 24 * 3_600_000

/** `ok`, `off` (a person switched it off: said on the page, never rung), or what is wrong. */
export function updateStateOf(note: UpdateNote, now: Date): 'ok' | 'off' | UpdateTrouble {
  if (!note.on) return 'off'
  if (note.trouble) return note.trouble.code
  return now.getTime() - note.lookedAt.getTime() > LOOK_LATE_MS ? 'SILENT' : 'ok'
}
