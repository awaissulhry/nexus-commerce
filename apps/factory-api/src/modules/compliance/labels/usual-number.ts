import { usualNumber } from '@nexus/factory-domain/compliance/labels/rules'
import { previewNumber, UNKNOWN_DIGIT } from '@nexus/factory-domain/numbering/format'
import type { Reader, StyleRow } from './store'

/**
 * A number as the garments of this style get it, for the room of its bars on the label: a serial number where each garment has its own; else the
 * number of a batch in the pattern of the company that makes them (numbering, kind BATCH): of the work order's company where one is asked for
 * (`makes`), else the product's own, else the label's; the longest of all where nobody is named.
 */
export async function usualNumberOf(client: Reader, style: Pick<StyleRow, 'garmentTracking' | 'companyId'> | null, companyId: string | null = null, makes: string | null = null): Promise<string> {
  if (style?.garmentTracking === 'SERIAL') return usualNumber({ tracking: 'SERIAL' })
  const of = makes ?? style?.companyId ?? companyId
  const series = await client.numberSeries.findMany({ where: { kind: 'BATCH', status: 'ACTIVE', ...(of === null ? {} : { companyId: of }) }, select: { pattern: true, nextValue: true } })
  const numbers = series.map((row) => previewNumber(row.pattern, { value: row.nextValue, year: new Date().getUTCFullYear() }).replaceAll(UNKNOWN_DIGIT, '0'))
  return numbers.sort((a, b) => b.length - a.length || (a < b ? -1 : 1))[0] ?? usualNumber(null)
}
