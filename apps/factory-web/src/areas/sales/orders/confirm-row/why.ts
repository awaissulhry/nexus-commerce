import { OTHER_PRODUCT_WORDS } from '@nexus/factory-domain/sales/other-products/rules'
import { isApiError, issuePath } from '../../../../lib/api/errors'

/**
 * Session 2 PR 4 (list point 11) — why a Confirm was refused, AT THE LINE it is about: our own words for what we know (the office reads
 * Italian too), the server's for the rest. One reading for both windows (a draft's or sent request's lines, new lines after Confirm).
 */
export type ConfirmWhy = { readonly key: string; readonly params?: Readonly<Record<string, string | number>> } | { readonly words: string }
export interface LineWhy {
  /** The line it is about; null: the whole Confirm. */
  readonly lineId: string | null
  readonly why: ConfirmWhy
}

/** The body as it went: the line at each place of its lists. */
export interface SentLines {
  /** `map` of a draft, `asks` of the new lines. */
  readonly lines: readonly string[]
  /** `lines` of a draft: the prices of the lines that go as they are. */
  readonly prices?: readonly string[]
  /** The first line made with each new product. */
  readonly newProducts: readonly string[]
}
/** A line as the window has it: its number and the code of its product now. */
export interface LineNow {
  readonly id: string
  readonly seq: number | null
  readonly code: string | null
}

/** What the order still lacks, by the kind its path ends with. */
const WHY_OF_KIND: Readonly<Record<string, string>> = Object.freeze({ PRODUCT: 'product', COLOUR: 'colour', SIZING: 'pieces', PIECES: 'pieces' })
/** A sentence of the server, by what it says; its names go into ours. */
interface Known {
  readonly says: RegExp
  readonly key: string
}
const endsWith = (words: string): RegExp => new RegExp(`${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
/** The stops nobody passes here. */
const CHECKS: Readonly<Record<string, Known>> = Object.freeze({
  STYLE_ARCHIVED: { says: /^(?<style>.+?) is archived:/, key: 'archived' },
  COLOURWAY_NOT_ACTIVE: { says: /^Colourway (?<colour>.+?) of (?<style>.+?) is not active:/, key: 'colourOff' },
  SIZE_NOT_OFFERED: { says: /^(?<style>.+?) has no size yet in colourway (?<colour>.+?):/, key: 'noSizes' },
})
/** The sentences said at a line, in the order they are looked for. */
const AT_LINE: readonly Known[] = [
  { says: endsWith(OTHER_PRODUCT_WORDS.NO_PRODUCT.en), key: 'product' },
  { says: endsWith(OTHER_PRODUCT_WORDS.NO_COLOUR.en), key: 'colour' },
  { says: endsWith(OTHER_PRODUCT_WORDS.OTHER_CUSTOMER.en), key: 'otherCustomer' },
  { says: / is another customer's own label: /, key: 'otherCustomer' },
  { says: endsWith(OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.en), key: 'kind' },
  { says: /: (?<style>\S+) has no size yet: /, key: 'noSizeYet' },
  { says: /: not a product this company sells\.$/, key: 'notSold' },
  { says: /^(?:Line \d+: )?Size (?<size>.+?) is not offered for (?<style>.+?) in this colourway/, key: 'size' },
  { says: /^Name the sizes (?:for|of each style) line/, key: 'pieces' },
]
/** The field a line's path ends with, when its sentence is none of these. */
const WHY_OF_FIELD: Readonly<Record<string, string>> = Object.freeze({ styleId: 'product', colourwayId: 'colour', size: 'sizeOne', pieces: 'piecesOne', unitPrice: 'price', name: 'name', kind: 'kind', productTypeId: 'kind' })
const ANSWERED = new Set(['CONFIRMED', 'REFUSED', 'WITHDRAWN'])

/**
 * The reasons of a refused Confirm, each once. None for a lost connection or an order that only changed meanwhile: the window's own sentence
 * says those; of a right, only the one of making a product or a colour (the reader goes on by picking one that is there).
 */
export function confirmWhyOf(error: unknown, sent: SentLines, lines: readonly LineNow[]): LineWhy[] {
  if (!isApiError(error)) return []
  if (error.kind === 'forbidden') return error.message === OTHER_PRODUCT_WORDS.NO_RIGHT.en ? [{ lineId: null, why: { key: 'cr.why.noRight' } }] : []
  if (error.kind !== 'invalid' && error.kind !== 'conflict') return []
  if (error.message === OTHER_PRODUCT_WORDS.NO_FREE_CODE.en) return [{ lineId: null, why: { key: 'cr.why.noCode' } }]
  const issues = error.issues.map((issue) => ({ path: issuePath(issue), message: issue.message?.trim() ?? '' })).filter((issue) => !['version', 'lastEditedBy'].includes(issue.path))
  const named = issues.some((issue) => issue.path.startsWith('stillOpen/'))
  const out = issues.flatMap(({ path, message }): LineWhy[] => {
    if (named && path === 'refusal/CONFIRM_HELD') return [] // the same in one sentence: its lines say it
    const { lineId, why } = whyOf(path, message, sent, lines)
    return why ? [{ lineId, why }] : message ? [{ lineId, why: { words: message } }] : []
  })
  return out.filter((entry, index) => out.findIndex((other) => JSON.stringify(other) === JSON.stringify(entry)) === index)
}

function whyOf(path: string, message: string, sent: SentLines, lines: readonly LineNow[]): { readonly lineId: string | null; readonly why: ConfirmWhy | null } {
  const parts = path.split('/')
  const said = (key: string | undefined, names?: Readonly<Record<string, string>>): ConfirmWhy | null => (key ? { key: `cr.why.${key}`, ...(names ? { params: { ...names } } : {}) } : null)
  const bySeq = (seq: string | undefined): string | null => lines.find((line) => line.seq !== null && line.seq === Number(seq))?.id ?? null
  if (parts[0] === 'stillOpen') return parts[1] === 'SHIP_TO' ? { lineId: null, why: said('address') } : { lineId: bySeq(parts[2]), why: said(WHY_OF_KIND[parts[3] ?? '']) }
  if (parts[0] === 'check') {
    const names = CHECKS[parts[1] ?? '']?.says.exec(message)?.groups
    return { lineId: names ? (lines.find((line) => line.code === names.style)?.id ?? null) : null, why: names ? said(CHECKS[parts[1]!]!.key, names) : null }
  }
  if (parts[0] === 'request' && parts[1] === 'lines') return { lineId: bySeq(parts[2]), why: null }
  if (path === 'body/promiseDate') return { lineId: null, why: said('promise') }
  if (parts[0] !== 'body') return { lineId: null, why: null }
  const places = parts[1] === 'map' || parts[1] === 'asks' ? sent.lines : parts[1] === 'lines' ? sent.prices : parts[1] === 'newProducts' ? sent.newProducts : undefined
  const lineId = places?.[Number(parts[2])] ?? null
  if (lineId === null) return { lineId, why: null }
  if (parts[1] === 'asks' && ANSWERED.has(parts[3] ?? '')) return { lineId, why: said('answered') }
  const known = AT_LINE.map((entry) => ({ key: entry.key, found: entry.says.exec(message) })).find((entry) => entry.found)
  return { lineId, why: known ? said(known.key, known.found!.groups) : said(WHY_OF_FIELD[parts.at(-1) ?? '']) }
}
