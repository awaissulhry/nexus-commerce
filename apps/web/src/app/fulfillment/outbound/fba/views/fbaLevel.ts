/**
 * FBA automation — THE level words and tones (fix batch V, F7): Off / Observe / Propose on every FBA view (Rules, the rule
 * window, FBA settings, the SKU window, the run log, the header pill). The tone of a word comes from the Outbound tone map
 * (`_ui/statusTone.ts`, lead ruling R4): Off = warning, Observe = info, Propose = success. Pure: Node tests import it.
 *
 * Also the server switch in plain words (lead ruling R-V4): never the env-var name the API's reason carries.
 */
import { statusTone, type StatusTone } from '../../../_ui/statusTone'

export const FBA_LEVEL_WORDS = { OFF: 'Off', OBSERVE: 'Observe', PROPOSE: 'Propose' } as const

/** "Off" / "Observe" / "Propose" (an old stored WATCH reads Observe); an unknown level as it is. */
export function fbaLevelWords(level: string | null | undefined): string {
  if (!level) return '—'
  if (level === 'WATCH') return FBA_LEVEL_WORDS.OBSERVE
  return (FBA_LEVEL_WORDS as Record<string, string>)[level] ?? level
}

/** The one tone of a level (the Outbound tone map). */
export const fbaLevelTone = (level: string | null | undefined): StatusTone => statusTone(fbaLevelWords(level))

/**
 * The server switch (the env ceiling) in plain words. The API's `env.reason` names the env variable, so it is never shown:
 * Off → "Automatic runs are off on this server"; a lower ceiling → "This server lets it go no higher than Observe".
 */
export function serverSwitchWords(ceiling: string | null | undefined): string | null {
  if (ceiling === 'OFF') return 'Automatic runs are off on this server'
  if (ceiling === 'OBSERVE' || ceiling === 'WATCH') return 'This server lets it go no higher than Observe'
  return null
}
