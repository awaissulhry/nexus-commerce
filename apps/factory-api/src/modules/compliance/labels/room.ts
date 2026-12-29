import { activationProblems } from '@nexus/factory-domain/compliance/labels/render'
import type { LabelStyle } from '@nexus/factory-domain/compliance/labels/rules'
import type { Issue } from '@nexus/factory-domain/core/errors'
import { factsOf, findStyle, labelStyleOf, TEMPLATE_SELECT, type Reader, labelDay } from './store'
import { usualNumberOf } from './usual-number'

const WAYS = Object.freeze({
  none: { en: 'Take a wider label.', it: 'Prendi un’etichetta più larga.' },
  version: { en: 'Make a new version of the product with a wider label.', it: 'Fai una nuova versione del prodotto con un’etichetta più larga.' },
  work: { en: 'That work keeps its label: finish it first, or keep one number for each batch.', it: 'Quel lavoro tiene la sua etichetta: prima finiscilo, oppure tieni un numero per ogni lotto.' },
})

/**
 * Why this label can never print for the garments of this product, or null: it is too narrow for what they carry on it, above all the bars of their
 * number (a serial number for each, or the company's batch number). Asked before the work starts: a work order freezes its label, and a label may be
 * active from before, made for many products, or its product numbered by batch when it was made. `tracking`: as the product will be numbered;
 * `companyId`: whose work it is, for a product and a label of many companies (each has its own batch numbers); `frozen`: who keeps this
 * label for good, a released version or work that runs, so the words name the way that is left.
 */
export async function labelRoomOf(db: Reader, styleId: string, labelTemplateId: string | null, of: { readonly tracking?: LabelStyle['tracking']; readonly companyId?: string | null; readonly frozen?: 'version' | 'work' | null } = {}): Promise<NonNullable<Issue['words']> | null> {
  if (labelTemplateId === null) return null
  const row = await db.labelTemplate.findUnique({ where: { id: labelTemplateId }, select: TEMPLATE_SELECT })
  const found = await findStyle(db, styleId)
  if (!row || !found) return null
  const style = of.tracking === undefined ? found : { ...found, garmentTracking: of.tracking }
  const narrow = activationProblems(factsOf(row), labelStyleOf(style, await usualNumberOf(db, style, row.companyId, of.companyId ?? null)), await labelDay(db, row.companyId ?? of.companyId)).some((problem) => problem.path === 'widthMm')
  if (!narrow) return null
  const label = `${row.code} v${row.revision}`
  const way = WAYS[of.frozen ?? 'none']
  return style.garmentTracking === 'SERIAL'
    ? { en: `The label ${label} is too narrow: the serial number of each garment has no room on it. ${way.en}`, it: `L’etichetta ${label} è troppo stretta: il numero di serie di ogni capo non ci sta. ${way.it}` }
    : { en: `The label ${label} is too narrow: the batch number, or another mark, has no room on it. ${way.en}`, it: `L’etichetta ${label} è troppo stretta: il numero di lotto, o un altro segno, non ci sta. ${way.it}` }
}
