/**
 * Messages — whether a model may be asked now, as the server says it with each chat (`composer.ai`): null = yes, else the
 * reason for the grey button. An answer without it (an older server) is a "no", never a press into nothing. Pure.
 */
import type { ComposerState } from '@nexus/shared/messages'

const NOT_SAID = 'Nexus does not know yet whether the AI works. Read the page again.'
export function aiHeld(composer: Pick<ComposerState, 'ai'> | null, what: 'draft' | 'translate'): string | null {
  const ai = composer?.ai
  return ai ? ai[what] : NOT_SAID
}
