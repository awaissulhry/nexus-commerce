import { activationProblems } from '@nexus/factory-domain/compliance/labels/render'
import type { LabelStyle } from '@nexus/factory-domain/compliance/labels/rules'
import type { Issue } from '@nexus/factory-domain/core/errors'
import { factsOf, findStyle, labelStyleOf, TEMPLATE_SELECT, todayOf, type Reader } from './store'
import { usualNumberOf } from './usual-number'

/**
 * Why this label can never print for the garments of this product, or null: it is too narrow for what they carry on it, above all the bars of their
 * number (a serial number for each, or the company's batch number). Asked before the work starts: a work order freezes its label, and a label may be
 * active from before, made for many products, or its product numbered by batch when it was made. `tracking`: as the product will be numbered.
 */
export async function labelRoomOf(db: Reader, styleId: string, labelTemplateId: string | null, tracking?: LabelStyle['tracking']): Promise<NonNullable<Issue['words']> | null> {
  if (labelTemplateId === null) return null
  const row = await db.labelTemplate.findUnique({ where: { id: labelTemplateId }, select: TEMPLATE_SELECT })
  const found = await findStyle(db, styleId)
  if (!row || !found) return null
  const style = tracking === undefined ? found : { ...found, garmentTracking: tracking }
  const narrow = activationProblems(factsOf(row), labelStyleOf(style, await usualNumberOf(db, style, row.companyId)), todayOf()).some((problem) => problem.path === 'widthMm')
  if (!narrow) return null
  const label = `${row.code} v${row.revision}`
  return style.garmentTracking === 'SERIAL'
    ? { en: `The label ${label} is too narrow: the serial number of each garment has no room on it. Take a wider label.`, it: `L’etichetta ${label} è troppo stretta: il numero di serie di ogni capo non ci sta. Prendi un’etichetta più larga.` }
    : { en: `The label ${label} is too narrow: the batch number, or another mark, has no room on it. Take a wider label.`, it: `L’etichetta ${label} è troppo stretta: il numero di lotto, o un altro segno, non ci sta. Prendi un’etichetta più larga.` }
}
