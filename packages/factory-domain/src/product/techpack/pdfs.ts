import type { TechPackAudience } from './rules'

/**
 * owr-s4-7s step 3 (round 38 "PDFs made", design techpack.js techNextV, techSuper, techCounts): the PDFs of a style, pure.
 *
 *   label        "N.x": the revision N, then how many PDFs of that revision were made before it (1.0 the first, 1.1, 1.2 after
 *                it; a new revision starts at N.0). Counted across readers, as the design does (a Workshop PDF after 1.1 is 1.2).
 *   superseded   a newer PDF of the same reader and language of this style exists (any revision) — the design's techSuper;
 *                the scan page keeps its own verdict (scan.ts scanVerdict).
 *   draft        made while its revision was still a draft (before its release).
 *   changes      per reader with a PDF: the product's history after that reader's newest PDF, without a cost, an ask, a PDF or a
 *                status (techCounts), each line in words.
 */

export interface PdfFacts {
  readonly id: string
  readonly revisionId: string
  /** The revision's number. */
  readonly revision: number
  /** The stored version (GeneratedDocument.version: 1, 2, 3 per revision across readers). */
  readonly version: number
  readonly audience: TechPackAudience | null
  readonly language: string
  readonly createdAt: string
  /** When the revision was released; null: not (yet). */
  readonly releasedAt: string | null
}

const byTime = (a: Pick<PdfFacts, 'createdAt' | 'version' | 'id'>, b: Pick<PdfFacts, 'createdAt' | 'version' | 'id'>): number =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.version - b.version || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Each PDF's label "N.x" (see the head). */
export function pdfLabels(pdfs: readonly PdfFacts[]): Map<string, string> {
  const out = new Map<string, string>()
  const byRevision = new Map<string, PdfFacts[]>()
  for (const pdf of pdfs) byRevision.set(pdf.revisionId, [...(byRevision.get(pdf.revisionId) ?? []), pdf])
  for (const list of byRevision.values()) [...list].sort((a, b) => a.version - b.version || byTime(a, b)).forEach((pdf, index) => out.set(pdf.id, `${pdf.revision}.${index}`))
  return out
}

/** The label the next PDF of a revision takes, given the revision's PDFs already made. */
export const nextLabel = (revision: number, madeOfRevision: number): string => `${revision}.${madeOfRevision}`

/** A newer PDF of the same reader and language of the style exists. */
export function isSuperseded(pdf: PdfFacts, pdfs: readonly PdfFacts[]): boolean {
  return pdfs.some((other) => other.id !== pdf.id && other.audience === pdf.audience && other.language === pdf.language && byTime(other, pdf) > 0)
}

/** Made while its revision was a draft. */
export const isDraftPdf = (pdf: PdfFacts): boolean => pdf.releasedAt === null || pdf.createdAt < pdf.releasedAt

/** Every PDF, newest first, with its label, superseded and draft marks. */
export function pdfRows(pdfs: readonly PdfFacts[]): (PdfFacts & { readonly label: string; readonly superseded: boolean; readonly draft: boolean })[] {
  const labels = pdfLabels(pdfs)
  return [...pdfs].sort((a, b) => byTime(b, a)).map((pdf) => ({ ...pdf, label: labels.get(pdf.id)!, superseded: isSuperseded(pdf, pdfs), draft: isDraftPdf(pdf) }))
}

/** The newest PDF of each reader (any language), newest first. */
export function newestPerReader(pdfs: readonly PdfFacts[]): PdfFacts[] {
  const out = new Map<TechPackAudience, PdfFacts>()
  for (const pdf of [...pdfs].sort(byTime)) if (pdf.audience !== null) out.set(pdf.audience, pdf)
  return [...out.values()].sort((a, b) => byTime(b, a))
}

// ---- the product's history since a PDF ---------------------------------------------------------------------------------------

/** One audit row of the product's records, as the history reads it. */
export interface HistoryFacts {
  readonly action: string
  readonly recordType: string
  readonly at: string
  readonly by: string | null
  readonly after: unknown
  /** owr-s4-14b (the product's "What changed", product/history): the row's record, person, channel and fields before. */
  readonly recordId?: string
  readonly actorId?: string
  readonly audience?: string
  readonly before?: unknown
}

/**
 * Not a change of what a tech pack says (round 38 techCounts): a cost, an ask, a PDF, a status, an opened copy. owr-s5-f5 (row 8):
 * "It is checked" on Materials (product.bom.ceChecked) — no page of the tech pack says the CE certificate's check yet.
 */
const NOT_COUNTED = /^(costing\.|sales\.|portal\.|product\.techpack\.|product\.lifecycle\.|product\.styles\.(archive|reactivate|status)|product\.changes\.(ask|request)|product\.materials\.standardCost|product\.pictures\.(main|order)|product\.bom\.ceChecked$)/

export const countsAsChange = (row: Pick<HistoryFacts, 'action'>): boolean => !NOT_COUNTED.test(row.action)

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === 'number') : [])

/** The words of a pin change (pictures.ts pinChangesOf in the audit row), one per kind of change. */
function pinWords(after: Record<string, unknown> | null): string[] {
  const pins = record(after?.['pins'])
  if (!pins) return []
  const say = (key: string, one: string, many: string) => {
    const list = numbers(pins[key])
    return list.length === 0 ? [] : [list.length === 1 ? `${one} · pin ${list[0]}` : `${many} · pins ${list.join(', ')}`]
  }
  return [...say('added', 'Pin added', 'Pins added'), ...say('changed', 'Pin changed', 'Pins changed'), ...say('moved', 'Pin moved', 'Pins moved'), ...say('out', 'Pin taken out', 'Pins taken out'), ...say('back', 'Pin put back', 'Pins put back'), ...say('removed', 'Pin removed', 'Pins removed')]
}

/** The words of one change of the product, as its history says it (round 38's lines: "Logo added", "Pin moved · pin 2" …). */
export function historyWords(row: HistoryFacts): string[] {
  const after = record(row.after)
  switch (row.action) {
    case 'product.artwork.add':
      return ['Logo added']
    case 'product.artwork.change': {
      const letter = typeof after?.['letter'] === 'string' ? ` · Logo ${after['letter']}` : ''
      return [`Logo changed${letter}`]
    }
    case 'product.artwork.takeOut':
      return [`Logo taken out${typeof after?.['name'] === 'string' ? ` · ${after['name']}` : ''}`]
    case 'product.artwork.putBack':
      return [`Logo put back${typeof after?.['name'] === 'string' ? ` · ${after['name']}` : ''}`]
    case 'product.pictures.update': {
      const pins = pinWords(after)
      return pins.length > 0 ? pins : ['Picture changed']
    }
    case 'product.pictures.add':
      return ['Picture added']
    case 'product.pictures.remove':
      return ['Picture taken out']
    case 'product.leathers.set':
      return ['Materials to choose from']
    default: {
      // Every other product change in plain words: "product.bom.lines.update" → "Bom lines update".
      const words = row.action.replace(/^product\./, '').replace(/[._]/g, ' ').trim()
      return [words === '' ? 'Changed' : `${words.charAt(0).toUpperCase()}${words.slice(1)}`]
    }
  }
}

/** The lines since a moment, one per thing, newest first; never a cost (the audit rows of costs are not read). */
export function changesSince(rows: readonly HistoryFacts[], since: string): { readonly text: string; readonly at: string; readonly by: string | null }[] {
  return rows
    .filter((row) => row.at > since && countsAsChange(row))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .flatMap((row) => historyWords(row).map((text) => ({ text, at: row.at, by: row.by })))
}
