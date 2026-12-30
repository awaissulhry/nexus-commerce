import { saidAlways } from '../../core/errors'
import { z } from 'zod'
import { UOMS } from '../../product/units/units'
import { quantityOf, UNPLANNED_LIMITS } from '../unplanned/rules'
import { DOOR_KINDS } from './own'

/**
 * "WRITTEN AT THE DOOR": goods from somebody, or of a thing, nobody wrote down yet, where who receives may not add a supplier or a material.
 * The words are kept as they were said; who may add both takes the goods in from them. No stock, no price, no number of ours.
 */
export const NOTE_LIMITS = Object.freeze({ lines: UNPLANNED_LIMITS.lines, name: 200, word: 500, paper: 60, hides: UNPLANNED_LIMITS.hides, list: 200 })
export const NOTE_STATUSES = ['WAITING', 'USED', 'SENT_BACK', 'TAKEN_BACK'] as const
export type NoteStatus = (typeof NOTE_STATUSES)[number]

/** One thing as it was written: one of our materials, or a name with what it is, as far as the person knew. */
export const noteLine = z.strictObject({
  name: z.string().trim().min(1).max(NOTE_LIMITS.name),
  itemId: z.uuid().nullable().default(null),
  itemColourId: z.uuid().nullable().default(null),
  kind: z.enum(DOOR_KINDS).nullable().default(null),
  uom: z.enum(UOMS).nullable().default(null),
  quantity: z.string().trim().refine((value) => quantityOf(value) !== null, saidAlways('A quantity above 0, at most 4 decimals.', 'Una quantità sopra 0, con al massimo 4 decimali.')),
  hides: z.number().int().min(1).max(NOTE_LIMITS.hides).nullable().default(null),
})
export type NoteLine = z.infer<typeof noteLine>
/** The lines as the database keeps them; a kept note always reads. */
export const noteLinesOf = (value: unknown): NoteLine[] => z.array(noteLine).parse(value)

/** The task that keeps a note on Today, in the reader's language (the task keeps its words as made). */
export function noteTaskWords(locale: string | null | undefined, facts: { readonly supplier: string; readonly things: readonly string[]; readonly by: string }): { readonly title: string; readonly description: string } {
  const things = `${facts.things.slice(0, 3).join(', ')}${facts.things.length > 3 ? ' …' : ''}`
  if ((locale ?? '').toLowerCase().startsWith('en')) return { title: `At the door: ${things} from ${facts.supplier}`, description: `${facts.by} wrote it down. Nobody has added this supplier or this material yet. Open it, look at it, and put it in stock; or say that it is not ours.` }
  return { title: `Alla porta: ${things} da ${facts.supplier}`, description: `L’ha scritto ${facts.by}. Nessuno ha ancora aggiunto questo fornitore o questo materiale. Aprilo, guardalo e mettilo a magazzino; oppure di’ che non è nostro.` }
}
