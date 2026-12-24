import { designReady } from '@nexus/factory-domain/sales/before-work/rules'
import type { PriceState } from '../price/api'
import type { BeforeWork } from './api'

/** "Before the work starts", pure: the four lines of an order that is not confirmed yet — what is open, who has it, and the one act of this reader. */

export type LineKind = 'DESIGN' | 'PRICE' | 'PIECES' | 'DAY'
/** What a line's button does; the view knows how. */
export type LineAct = 'give' | 'givePick' | 'look' | 'pass' | 'answer' | 'setPrice' | 'remindPrice' | 'remindDesign' | 'lines' | 'fill'

export interface Said {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}
export interface WorkLine {
  readonly kind: LineKind
  readonly ready: boolean
  readonly title: Said
  readonly sub: Said | null
  /** The act of this reader; the first is the line's own. */
  readonly acts: readonly { readonly act: LineAct; readonly words: Said }[]
  /** It is this reader's turn: the first such line carries the page's marked button. */
  readonly mine: boolean
  /** The customer's open question about the design ("Decide for …"). */
  readonly decide?: string | null
}

export interface LineFacts {
  readonly customer: string
  /** Who reads the page: in a small house the customer's designer is the Owner or a person of Sales. */
  readonly me: string
  readonly before: BeforeWork | null
  readonly price: PriceState | null
  readonly pieces: { readonly count: number; readonly lines: number; readonly open: readonly string[]; readonly sizes: readonly { readonly size: string; readonly count: number }[]; readonly sheets: readonly string[]; /** What the Confirm asks of the lines first. */ readonly asks?: { readonly lines: number; readonly what: readonly ('PRODUCT' | 'COLOUR' | 'PIECES')[] } }
  readonly may: { /** orders.manage */ readonly manage: boolean; readonly look: boolean; readonly pass: boolean; readonly answer: boolean; /** The designer: the design is theirs to send to the office. */ readonly draws: boolean }
  /** A moment as the page says it; a day as the page says it. */
  readonly when: (at: string) => string
  readonly day: (day: string) => string
}

const said = (key: string, params?: Said['params']): Said => (params ? { key, params } : { key })
const act = (name: LineAct, words: Said): WorkLine['acts'][number] => ({ act: name, words })

function designLine({ customer, me, before, may, when }: LineFacts): WorkLine | null {
  if (!before) return null
  const { step, designer, giveTo, since, version, approvalId, words } = before.design
  const at = since ? when(since) : ''
  const name = designer?.name ?? ''
  // The design is with the reader: the line says "you", and nobody is reminded of, or passed, what is already theirs.
  const self = designer !== null && designer.id === me
  const acts: WorkLine['acts'][number][] = []
  if (step === 'NOBODY' && may.manage) acts.push(giveTo ? act('give', said('design.give', { name: giveTo.name })) : act('givePick', said('design.givePick')))
  if (step === 'OFFICE' && may.look) acts.push(act('look', said('design.look')))
  if ((step === 'BEFORE' || step === 'BACK') && may.look) acts.push(act('look', said('design.again')))
  if (step === 'CHANGE') {
    if (designer && !self && may.pass) acts.push(act('pass', said('design.pass', { name })))
    if (may.answer) acts.push(act('answer', said('design.answer')))
  }
  // A picture that is there already can go to the customer without a designer.
  if ((step === 'NOBODY' || step === 'CHANGE') && may.look) acts.push(act('look', said('design.look')))
  if (may.draws && may.look && (step === 'NOBODY' || step === 'DESIGNER' || step === 'CHANGE' || step === 'BEFORE' || step === 'BACK')) acts.splice(0, acts.length, act('look', said('design.send')))
  if (step === 'DESIGNER' && designer && !self && may.manage) acts.push(act('remindDesign', said('price.remind')))
  // A designer who also reads every order sends it to the customer: they are the office that looks first.
  if (step === 'DESIGNER' && self && !may.draws && may.look) acts.push(act('look', said('design.look')))
  const params = { customer, name, version, when: at, words: words ?? '' }
  return {
    kind: 'DESIGN',
    ready: designReady(step),
    title: said(step !== 'DESIGNER' ? `design.${step}` : !designer ? 'design.DESIGNER_nobody' : self ? 'design.DESIGNER_you' : 'design.DESIGNER', params),
    sub: step === 'CHANGE' && words ? said('design.CHANGE_words', params) : (step === 'DESIGNER' && !since) || (step === 'OFFICE' && !designer) ? null : said(`design.${step}_sub`, params),
    acts,
    mine: ((may.draws || (step === 'DESIGNER' && self)) && acts.length > 0) || (step === 'NOBODY' && may.manage) || (step === 'OFFICE' && may.look) || ((step === 'CHANGE' || step === 'BEFORE' || step === 'BACK') && acts.length > 0),
    decide: step === 'CUSTOMER' ? approvalId : null,
  }
}

function priceLine({ customer, price, may, when }: LineFacts): WorkLine | null {
  if (!price) return null
  const { state, mine, who, at, words } = price
  const open = state === 'MISSING' || state === 'TOO_HIGH'
  const params = { customer, who: who.join(', '), when: at ? when(at) : '', words: words ?? '' }
  // Nobody typed it and nobody has to: the card says where it comes from, as the Confirm window does.
  const from = state === 'SET' && (price.from === 'LIST' || price.from === 'OFFER' || price.from === 'COLOUR') ? price.from : null
  if (from) return { kind: 'PRICE', ready: true, title: said(`price.${from}`), sub: said(`price.${from}_sub`, params), acts: mine ? [act('setPrice', said('price.change'))] : [], mine: false }
  return {
    kind: 'PRICE',
    ready: !open && state !== 'WAITS',
    title: open && !mine && who.length === 0 ? said('price.MISSING', { ...params, who: '—' }) : said(open && mine ? `price.${state}_mine` : `price.${state}`, params),
    sub: state === 'TOO_HIGH' && words ? said('design.CHANGE_words', params) : (state === 'WAITS' || state === 'YES' || state === 'TOO_HIGH') && !at ? null : said(`price.${state}_sub`, params),
    acts: mine ? [act('setPrice', said(state === 'MISSING' ? 'price.set' : state === 'TOO_HIGH' ? 'price.again' : 'price.change'))] : open && may.manage && who.length > 0 ? [act('remindPrice', said('price.remind'))] : [],
    mine: open && mine,
  }
}

const SIZES_SHOWN = 6
const FILES_SHOWN = 6
/** The files by name; of very many the first ones, and how many more. */
const filesSaid = (names: readonly string[]): string => [...names.slice(0, FILES_SHOWN), ...(names.length > FILES_SHOWN ? [`+ ${names.length - FILES_SHOWN}`] : [])].join(' · ')

function piecesLine({ pieces, may }: LineFacts): WorkLine {
  const open = pieces.open.length
  const ready = pieces.lines > 0 && open === 0
  return {
    kind: 'PIECES',
    ready,
    title: pieces.lines === 0 ? said('pieces.none') : ready ? said('pieces.ready', { count: pieces.count }) : said('pieces.open', { count: open }),
    sub: !ready && pieces.sheets.length > 0 ? said('pieces.sheet', { count: pieces.sheets.length, files: filesSaid(pieces.sheets) }) : null,
    acts: may.manage ? [ready ? act('lines', said('pieces.change')) : act('fill', said('pieces.fill'))] : [act('lines', said('price.lines'))],
    mine: !ready && may.manage,
  }
}
/** The sizes under the pieces: "50 × 1 · 52 × 1 · and 3 more sizes"; the lines that are open by name while one is. */
export function sizesSaid(pieces: LineFacts['pieces'], t: (key: string, params?: Record<string, string | number>) => string): string | null {
  if (pieces.open.length > 0) return pieces.open.join(' · ')
  if (pieces.sizes.length === 0) return null
  const more = pieces.sizes.length - SIZES_SHOWN
  return [...pieces.sizes.slice(0, SIZES_SHOWN).map((row) => t('pieces.size', { size: row.size, count: row.count })), ...(more > 0 ? [t('pieces.more', { count: more })] : [])].join(' · ')
}

/** The day the Confirm window will start with: our usual day, else the day the customer wants (the window's own order). */
function dayLine({ before, day }: LineFacts): WorkLine | null {
  if (!before) return null
  const { usual, wanted, today } = before.day
  const ahead = wanted !== null && wanted >= today
  const start = usual?.day ?? (ahead ? wanted : null)
  return {
    kind: 'DAY',
    ready: start !== null,
    title: start ? said('day.is', { day: day(start) }) : said('day.none'),
    sub: !start ? said('day.none_sub') : !usual ? said('day.wantedOnly') : wanted === null ? said('day.usual') : said(ahead ? 'day.wanted' : 'day.usualWas', { wanted: day(wanted) }),
    acts: [],
    mine: false,
  }
}

export function workLinesOf(facts: LineFacts): readonly WorkLine[] {
  return [designLine(facts), priceLine(facts), piecesLine(facts), dayLine(facts)].filter((line): line is WorkLine => line !== null)
}

/** The one line whose button is the page's marked one: the first that is this reader's turn. */
export const nextOf = (lines: readonly WorkLine[]): LineKind | null => lines.find((line) => line.mine)?.kind ?? null
export const readyCount = (lines: readonly WorkLine[]): number => lines.filter((line) => line.ready).length

/** The card's last words: what the Confirm asks first and of how many lines, or that it can be pressed now. Who does not confirm reads only what goes on after it. */
export function confirmNoteOf(pieces: LineFacts['pieces'], manage: boolean, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (!manage) return t('note.after')
  if (pieces.lines === 0) return t('note.noLine')
  const asks = pieces.asks
  if (!asks || asks.lines === 0) return `${t('note.now')} ${t('note.after')}`
  return `${t('note.asks', { count: asks.lines, what: asks.what.map((kind) => t(`note.what.${kind}`)).join(', ') })} ${t('note.after')}`
}
