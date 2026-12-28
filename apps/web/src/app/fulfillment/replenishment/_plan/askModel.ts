/** What-if › "Ask an admin", pure: why the button waits, and the sentence beside it. */
import { WhenWords } from './planWords'

export interface AskState { /** When this scenario was sent, as it stands now; null: not yet. */ askedAt: string | null; /** Who gets it. */ who: string[] }

/** "Anna", "Anna and Marco", "Anna, Marco and 2 more". */
export const names = (who: readonly string[]): string => (who.length <= 2 ? who.join(' and ') : who.length === 3 ? `${who[0]}, ${who[1]} and ${who[2]}` : `${who[0]}, ${who[1]} and ${who.length - 2} more`)

export function askHeld(scenario: { name: string } | null, state: AskState | null, sending: boolean): string | null {
  if (!scenario) return 'There is no scenario to send'
  if (sending) return 'Sending…'
  if (!state) return 'Reading who may order…'
  if (!state.who.length) return 'Nobody else in this business may make orders'
  return state.askedAt ? 'Sent already: they have it in their bell' : null
}

export function askWords(scenario: { name: string } | null, state: AskState | null, now?: Date): string {
  if (!scenario || !state?.who.length) return ''
  return state.askedAt ? `${WhenWords(state.askedAt, now)} you sent "${scenario.name}" to ${names(state.who)}.` : `"Ask an admin" sends "${scenario.name}" to ${names(state.who)}, into their bell.`
}
