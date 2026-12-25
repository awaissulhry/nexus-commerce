/**
 * How long a change can still be stopped, in one place. Pure.
 *
 *   STOP_SECONDS    a bid set by hand: 0, it goes at once. When the server holds it first, its answer says until when
 *                   (`stopUntil`), and that counts.
 *   BRAIN_SECONDS   what the Brain is told (a goal, its step in a campaign) runs after this time; until then the way back stops it.
 */
export const STOP_SECONDS: number = 0
export const BRAIN_SECONDS = 20

/** "You can take them back for 24 hours.", and before it the seconds in which nothing has gone yet. */
export function wayBackSaid({ many, until, now = Date.now() }: { many: boolean; until?: string | null; now?: number }): string {
  const left = until ? Math.round((Date.parse(until) - now) / 1000) : STOP_SECONDS, it = many ? 'them' : 'it'
  return left > 0 ? `You can stop ${it} for ${left} seconds, and take ${it} back for 24 hours.` : `You can take ${it} back for 24 hours.`
}
