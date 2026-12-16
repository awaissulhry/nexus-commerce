/**
 * FBA automation — THE level words and tones on every FBA view (Rules, the rule window, FBA settings, the SKU window, the
 * run log, the header pill). FBA v3 (audit ruling 5, Owner pick FA 7): the levels are Off · Watch · Propose · Auto within
 * limits ("Observe" is now "Watch"; the API answers a stored OBSERVE as WATCH), and the level is ONE pill everywhere:
 * Off and Watch neutral, Propose info, Auto within limits success, Stopped (emergency stop) danger. Pure: Node tests import it.
 *
 * Also the server switch in plain words (lead ruling R-V4): never the env-var name the API's reason carries.
 */
import type { StatusTone } from '../../../_ui/statusTone'

/** The nightly run time when the server sends none (FB-10 and lead ruling REVIEW-QUEUE FB 1: 02:00, Europe/Rome). */
export const FBA_RUN_AT_DEFAULT = '02:00'

export const FBA_LEVEL_WORDS = { OFF: 'Off', OBSERVE: 'Watch', PROPOSE: 'Propose', AUTO: 'Auto within limits' } as const

/** The four levels as the API answers them (FB-11), lowest first. */
export const FBA_LEVELS_OUT = ['OFF', 'WATCH', 'PROPOSE', 'AUTO'] as const
export type FbaLevelOut = (typeof FBA_LEVELS_OUT)[number]

/** A level as the API answers it (a stored OBSERVE → WATCH); null when it is none of them. */
export function fbaLevelOut(level: string | null | undefined): FbaLevelOut | null {
  if (level === 'OBSERVE') return 'WATCH'
  return (FBA_LEVELS_OUT as readonly string[]).includes(level ?? '') ? (level as FbaLevelOut) : null
}

/** "Off" / "Watch" / "Propose" / "Auto within limits" (a stored OBSERVE or WATCH reads Watch); an unknown level as it is. */
export function fbaLevelWords(level: string | null | undefined): string {
  if (!level) return '—'
  if (level === 'WATCH') return FBA_LEVEL_WORDS.OBSERVE
  return (FBA_LEVEL_WORDS as Record<string, string>)[level] ?? level
}

const LEVEL_TONE: Record<FbaLevelOut, StatusTone> = { OFF: 'neutral', WATCH: 'neutral', PROPOSE: 'info', AUTO: 'success' }

/** The one tone of a level (audit ruling 5); an unknown level is neutral. The emergency stop is `danger` (its own pill). */
export const fbaLevelTone = (level: string | null | undefined): StatusTone => {
  const out = fbaLevelOut(level)
  return out ? LEVEL_TONE[out] : 'neutral'
}

/**
 * The server switch (the env ceiling) in plain words. The API's `env.reason` names the env variable, so it is never shown:
 * Off → "Automatic runs are off on this server"; a lower ceiling → "This server lets it go no higher than Watch".
 */
export function serverSwitchWords(ceiling: string | null | undefined): string | null {
  if (ceiling === 'OFF') return 'Automatic runs are off on this server'
  if (ceiling === 'OBSERVE' || ceiling === 'WATCH') return 'This server lets it go no higher than Watch'
  return null
}
