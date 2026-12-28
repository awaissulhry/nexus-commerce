/** The result of one listing after "Send to eBay" (description or order), in words. Pure, tested. */
import type { Tone } from '@/design-system/primitives'

export interface Outcome { listingId: string; itemId: string; status: string; message?: string; stamped?: boolean }

const WORDS: Record<string, { title: string; tone: Tone; text: string }> = {
  applied: { title: 'eBay has it now', tone: 'success', text: 'Nexus read the listing back and it is what you sent.' },
  unchanged: { title: 'eBay already had it', tone: 'success', text: 'Nothing was sent, because nothing is different.' },
  // It WAS sent; something here changed while it went (the server does not mark the newer work as sent).
  superseded: { title: 'eBay has what you reviewed', tone: 'warning', text: 'Something changed in Nexus while it was sent. That newer change is not on eBay yet.' },
  excluded: { title: 'Left out', tone: 'neutral', text: 'This listing is not live on eBay.' },
  'inventory-managed': { title: 'Needs a full publish', tone: 'warning', text: 'eBay does not take this change alone for this listing. Publish the product: that sends it too.' },
  'dry-run': { title: 'Not sent: test mode', tone: 'info', text: 'Sending to eBay is switched off in Nexus.' },
  'not-active': { title: 'Not sent', tone: 'warning', text: 'This listing is not live on eBay.' },
  'no-variations': { title: 'Not sent', tone: 'warning', text: 'This listing has no variants on eBay, so there is no order to change.' },
  error: { title: 'Not sent', tone: 'danger', text: 'The server did not say why. Look at the listing on eBay before you try again.' },
}

/** A refusal keeps the server's own reason. The other results have their words here: the server's are a code. */
export function outcomeWords(outcome: Outcome): { title: string; tone: Tone; text: string } {
  const words = WORDS[outcome.status] ?? { title: 'The result is not known', tone: 'warning' as const, text: 'Look at the listing on eBay.' }
  const own = outcome.message && !(outcome.status in WORDS && outcome.status !== 'error') ? outcome.message.trim() : ''
  return { ...words, title: outcome.itemId ? `Item ${outcome.itemId}: ${words.title}` : words.title, text: own || words.text }
}

/** Nothing is left to send. A result this page does not know can be tried again. */
export const outcomesDone = (outcomes: readonly Outcome[] | null): boolean => !!outcomes && outcomes.every((o) => o.status in WORDS && o.status !== 'error')
