import { said, inWords, type Issue } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import type { LineShipTo } from '../portal-ordering/grid'
import { refusalOf, lineFieldVerdict, MAX_NOTE, type AskedCell, type ChangeAsk, type Cutoffs, type RuleLine, type RuleOrder, type Words } from './rules'

/**
 * s2-lines-tabs (session 2 PR 3 of 2026-12-17; plan item 8, reviews 8 and 17) — what a change asks of a LINE AS A WHOLE, and a change added
 * to one that waits, pure.
 *
 *   line fields   the customer's note as it should read, its material in words, and where the line goes: one of its delivery addresses, an
 *                 address for this line only, or the order's again. Stored as ONE row of the line with no size and its pieces as they are
 *                 (OrderChangeRequestLine); what is not asked stays null
 *   added         a customer keeps one change waiting per order. A change asked while one waits is ADDED to it: one new request holds
 *                 everything asked (the newer answer wins per size, colour, field, date and address; the words of both stay) and the older
 *                 one is withdrawn in the same write. A value asked back to what the order says is asked no more
 *   before        while a request waits, what it changes FROM is read from the order as it is now: an office change of the line never leaves
 *                 an old "before" on the ask
 */

export const LINE_FIELDS = ['NOTE', 'MATERIAL', 'ADDRESS'] as const
export type LineField = (typeof LINE_FIELDS)[number]

export const LINE_ASK_LIMITS = Object.freeze({ note: 1000, material: 200 })

/** Where a line goes as asked: its own address (picked: its id; typed for this line: no id), or the order's again. */
export type LineAddressAsk = { readonly copy: LineShipTo; readonly addressId: string | null } | 'AS_ORDER'

export interface LineFieldAsk {
  readonly lineId: string
  /** The note as it should read; null or empty: no note any more. undefined: not asked. */
  readonly note?: string | null | undefined
  /** The material in the customer's words (or an option's name). undefined: not asked. */
  readonly materialText?: string | undefined
  readonly shipTo?: LineAddressAsk | undefined
}

/** What the line says now. */
export interface LineFieldsNow {
  readonly note: string | null
  readonly materialText: string | null
  readonly shipTo: LineShipTo | null
}
export const NO_LINE_FIELDS: LineFieldsNow = Object.freeze({ note: null, materialText: null, shipTo: null })

const words = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** Two addresses say the same place (parts left out are empty). */
export function sameAddress(left: LineShipTo | null, right: LineShipTo | null): boolean {
  if (left === null || right === null) return left === right
  const parts = new Set([...Object.keys(left), ...Object.keys(right)] as (keyof LineShipTo)[])
  return [...parts].every((part) => (left[part] ?? '') === (right[part] ?? ''))
}

/** The parts of a line's ask that differ from what the line says now; null: nothing of it does. */
export function lineFieldsLeft(ask: LineFieldAsk, now: LineFieldsNow): LineFieldAsk | null {
  const note = ask.note !== undefined && words(ask.note) !== words(now.note) ? { note: words(ask.note) } : {}
  const material = ask.materialText !== undefined && words(ask.materialText) !== null && words(ask.materialText) !== words(now.materialText) ? { materialText: ask.materialText.trim() } : {}
  const asked = ask.shipTo
  const address = asked !== undefined && !sameAddress(asked === 'AS_ORDER' ? null : asked.copy, now.shipTo) ? { shipTo: asked } : {}
  const left = { ...note, ...material, ...address }
  return Object.keys(left).length === 0 ? null : { lineId: ask.lineId, ...left }
}

/** The problems of the line fields asked, in words, by path (body/lineFields/<i>/…). `waiting`: what waits already (asked back = fine). */
export function lineFieldProblems(
  asks: readonly LineFieldAsk[],
  facts: { readonly order: RuleOrder; readonly cutoffs: Cutoffs; readonly today: BusinessDate; readonly now: ReadonlyMap<string, LineFieldsNow>; readonly waiting: ReadonlyMap<string, LineFieldAsk> },
): Issue[] {
  const issues: Issue[] = []
  const lines = new Map(facts.order.lines.map((line) => [line.id, line]))
  const seen = new Set<string>()
  asks.forEach((ask, index) => {
    const at = `body/lineFields/${index}`
    const line = lines.get(ask.lineId)
    if (!line) {
      issues.push({ path: `${at}/lineId`, ...inWords('Not a line of this order.', 'Questa riga non è di questo ordine.') })
      return
    }
    if (seen.has(ask.lineId)) issues.push({ path: `${at}/lineId`, ...inWords(`Line ${line.seq} is named twice.`, `La riga ${line.seq} c’è due volte.`) })
    seen.add(ask.lineId)
    if (ask.note === undefined && ask.materialText === undefined && ask.shipTo === undefined) {
      issues.push({ path: at, ...inWords(`Say what should change on line ${line.seq}: its note, its material or where it goes.`, `Scrivete che cosa cambia nella riga ${line.seq}: la nota, il materiale o dove va.`) })
      return
    }
    const asked: [LineField, string, boolean][] = [
      ['NOTE', 'note', ask.note !== undefined],
      ['MATERIAL', 'materialText', ask.materialText !== undefined],
      ['ADDRESS', 'shipTo', ask.shipTo !== undefined],
    ]
    const waiting = facts.waiting.get(line.id)
    const now = facts.now.get(line.id) ?? NO_LINE_FIELDS
    for (const [field, key, named] of asked) {
      if (!named) continue
      const found = lineFieldVerdict(field, line, facts.order, facts.cutoffs, facts.today)
      if (!found.possible) issues.push(refusalOf(`${at}/${key}`, found))
      else if (lineFieldsLeft({ lineId: line.id, ...(field === 'NOTE' ? { note: ask.note } : field === 'MATERIAL' ? { materialText: ask.materialText } : { shipTo: ask.shipTo }) }, now) === null && !fieldAsked(waiting, field)) {
        issues.push({ path: `${at}/${key}`, message: ALREADY_WORDS[field](line.seq) })
      }
    }
    if (typeof ask.note === 'string' && ask.note.trim().length > LINE_ASK_LIMITS.note) issues.push({ path: `${at}/note`, ...inWords(`At most ${LINE_ASK_LIMITS.note} characters.`, `Al massimo ${LINE_ASK_LIMITS.note} caratteri.`) })
    if (typeof ask.materialText === 'string' && (words(ask.materialText) === null || ask.materialText.trim().length > LINE_ASK_LIMITS.material)) issues.push({ path: `${at}/materialText`, ...inWords(`The material in 1 to ${LINE_ASK_LIMITS.material} characters.`, `Il materiale, da 1 a ${LINE_ASK_LIMITS.material} caratteri.`) })
  })
  return issues
}

const fieldAsked = (ask: LineFieldAsk | undefined, field: LineField): boolean => ask !== undefined && (field === 'NOTE' ? ask.note !== undefined : field === 'MATERIAL' ? ask.materialText !== undefined : ask.shipTo !== undefined)

const ALREADY_WORDS: Readonly<Record<LineField, (seq: number) => string>> = Object.freeze({
  NOTE: (seq: number) => said(`Line ${seq} already has this note.`, `La riga ${seq} ha già questa nota.`),
  MATERIAL: (seq: number) => said(`Line ${seq} already has this material.`, `La riga ${seq} ha già questo materiale.`),
  ADDRESS: (seq: number) => said(`Line ${seq} already goes there.`, `La riga ${seq} va già lì.`),
})

/** The row of a line's fields, as stored: no size, its pieces as they are. */
export const lineFieldCell = (ask: LineFieldAsk, line: Pick<RuleLine, 'sizes'>): AskedCell => {
  const pieces = line.sizes.reduce((total, size) => total + size.quantity, 0)
  return {
    orderLineId: ask.lineId,
    size: null,
    quantityBefore: pieces,
    quantity: pieces,
    ...(ask.note !== undefined ? { note: words(ask.note) ?? '' } : {}),
    ...(ask.materialText !== undefined ? { materialText: ask.materialText.trim() } : {}),
    ...(ask.shipTo === undefined ? {} : ask.shipTo === 'AS_ORDER' ? { shipToAsOrder: true } : { shipTo: ask.shipTo.copy, shipToAddressId: ask.shipTo.addressId }),
  }
}

/** The line fields a stored cell asks; null: a cell of a size or a whole-line cancel. */
export function lineFieldsOf(cell: AskedCell): LineFieldAsk | null {
  if (cell.size !== null) return null
  const ask: LineFieldAsk = {
    lineId: cell.orderLineId,
    ...((cell.note ?? null) !== null ? { note: words(cell.note) } : {}),
    ...((cell.materialText ?? null) !== null ? { materialText: cell.materialText! } : {}),
    ...(cell.shipToAsOrder === true ? { shipTo: 'AS_ORDER' as const } : (cell.shipTo ?? null) !== null ? { shipTo: { copy: cell.shipTo!, addressId: cell.shipToAddressId ?? null } } : {}),
  }
  return ask.note === undefined && ask.materialText === undefined && ask.shipTo === undefined ? null : ask
}

/** Every line field a request's cells ask, in their order. */
export const lineFieldAsksOf = (cells: readonly AskedCell[]): LineFieldAsk[] =>
  cells.flatMap((cell) => {
    const ask = lineFieldsOf(cell)
    return ask ? [ask] : []
  })

// ---- before: read from the order while a request waits (review 17) --------------------------------------------------------------------------

/**
 * The cells of a waiting CHANGE or CANCEL against the order as it is now (`sizes`: each line's pieces per size; a line it does not know keeps
 * what was stored). A cell that asks other pieces keeps what it asks; one that asks only a colour, or something of the line as a whole, has
 * the pieces as they are now — and a line asked in another colour takes every size it has now, so a size the office added since is never lost.
 */
export function cellsAsNow(cells: readonly AskedCell[], sizes: ReadonlyMap<string, ReadonlyMap<string, number>>): AskedCell[] {
  const out: AskedCell[] = []
  for (const cell of cells) {
    const line = sizes.get(cell.orderLineId)
    if (!line) {
      out.push(cell)
      continue
    }
    const before = cell.size === null ? [...line.values()].reduce((total, quantity) => total + quantity, 0) : (line.get(cell.size) ?? 0)
    const asksPieces = cell.quantity !== cell.quantityBefore
    if (!asksPieces && cell.size !== null && before === 0) continue
    out.push({ ...cell, quantityBefore: before, quantity: asksPieces ? cell.quantity : before })
  }
  for (const [lineId, colourwayId] of new Map(cells.flatMap((cell) => (cell.colourwayId ? [[cell.orderLineId, cell.colourwayId] as const] : [])))) {
    const named = new Set(cells.filter((cell) => cell.orderLineId === lineId).map((cell) => cell.size))
    for (const [size, quantity] of sizes.get(lineId) ?? []) if (!named.has(size) && quantity > 0) out.push({ orderLineId: lineId, size, quantityBefore: quantity, quantity, colourwayId })
  }
  return out
}

// ---- a change added to one that waits -----------------------------------------------------------------------------------------------------

/** A stored change as the ask it was (its cells, colours, line fields, date, address and words). */
export function changeOfCells(cells: readonly AskedCell[], header: { readonly requestedDate: BusinessDate | null; readonly shipToAddressId: string | null; readonly shipToTyped?: LineShipTo | null; readonly note: string | null }): ChangeAsk {
  const colours = new Map<string, string>()
  for (const cell of cells) if (cell.colourwayId) colours.set(cell.orderLineId, cell.colourwayId)
  return {
    cells: cells.flatMap((cell) => (cell.size !== null && cell.quantity !== cell.quantityBefore ? [{ lineId: cell.orderLineId, size: cell.size, quantity: cell.quantity }] : [])),
    colourways: [...colours].map(([lineId, colourwayId]) => ({ lineId, colourwayId })),
    lines: lineFieldAsksOf(cells),
    requestedDate: header.requestedDate,
    shipToAddressId: header.shipToAddressId,
    shipToTyped: header.shipToTyped ?? null,
    note: header.note,
  }
}

/** Everything asked by the waiting change and the one added to it, without what asks nothing any more (the order already says it). */
export function mergedChange(waiting: ChangeAsk, added: ChangeAsk, now: { readonly order: RuleOrder; readonly requestedDate: BusinessDate | null; readonly lines: ReadonlyMap<string, LineFieldsNow> }): ChangeAsk {
  const quantityNow = (lineId: string, size: string): number => now.order.lines.find((line) => line.id === lineId)?.sizes.find((entry) => entry.size === size)?.quantity ?? 0
  const cells = new Map<string, { lineId: string; size: string; quantity: number }>()
  for (const cell of [...waiting.cells, ...added.cells]) cells.set(`${cell.lineId}|${cell.size}`, { lineId: cell.lineId, size: cell.size, quantity: cell.quantity })
  const colours = new Map<string, string | null>()
  for (const colour of [...(waiting.colourways ?? []), ...(added.colourways ?? [])]) colours.set(colour.lineId, colour.colourwayId)
  const lines = new Map<string, LineFieldAsk>()
  for (const ask of [...(waiting.lines ?? []), ...(added.lines ?? [])]) {
    const known = lines.get(ask.lineId)
    lines.set(ask.lineId, { lineId: ask.lineId, ...fieldsNamed(known), ...fieldsNamed(ask) })
  }
  const requestedDate = added.requestedDate ?? waiting.requestedDate ?? null
  return {
    cells: [...cells.values()].filter((cell) => cell.quantity !== quantityNow(cell.lineId, cell.size)),
    colourways: [...colours].flatMap(([lineId, colourwayId]) => (colourwayId === null ? [] : [{ lineId, colourwayId }])),
    lines: [...lines.values()].flatMap((ask) => {
      const left = lineFieldsLeft(ask, now.lines.get(ask.lineId) ?? NO_LINE_FIELDS)
      return left ? [left] : []
    }),
    requestedDate: requestedDate === now.requestedDate ? null : requestedDate,
    // The newer address of the whole order is the one: a typed one takes the place of a picked one, and the other way round.
    ...((added.shipToTyped ?? null) !== null ? { shipToAddressId: null, shipToTyped: added.shipToTyped } : (added.shipToAddressId ?? null) !== null ? { shipToAddressId: added.shipToAddressId, shipToTyped: null } : { shipToAddressId: waiting.shipToAddressId ?? null, shipToTyped: waiting.shipToTyped ?? null }),
    note: joinedNote(waiting.note, added.note),
  }
}

/** Only the fields an ask names (an undefined one never wipes an earlier one). */
const fieldsNamed = (ask: LineFieldAsk | undefined) => ({
  ...(ask?.note !== undefined ? { note: ask.note } : {}),
  ...(ask?.materialText !== undefined ? { materialText: ask.materialText } : {}),
  ...(ask?.shipTo !== undefined ? { shipTo: ask.shipTo } : {}),
})

/** The customer's words of both asks, the earlier first (the same words once). */
export function joinedNote(first: string | null | undefined, then: string | null | undefined): string | null {
  const [before, after] = [words(first), words(then)]
  if (before === null || after === null || before === after) return after ?? before
  return `${before}\n${after}`
}

/** Both asks' words fit one request. */
export const joinedNoteProblem = (note: string | null | undefined): Issue | null => (typeof note === 'string' && note.length > MAX_NOTE ? { path: 'body/note', ...inWords(`Together with your words that wait already: at most ${MAX_NOTE} characters.`, `Insieme a ciò che avete già scritto e che aspetta: al massimo ${MAX_NOTE} caratteri.`) } : null)

/** Nothing is asked any more (the withdrawn ask alone would be left). */
export const isEmptyChange = (ask: ChangeAsk): boolean => ask.cells.length === 0 && (ask.colourways ?? []).length === 0 && (ask.lines ?? []).length === 0 && (ask.requestedDate ?? null) === null && (ask.shipToTyped ?? null) === null && (ask.shipToAddressId ?? null) === null

/** Before Send, while a change waits. */
export const ADDED_WORDS: Words = Object.freeze({ it: 'Si aggiunge alla vostra richiesta che attende già la nostra risposta.', en: 'Added to your request that already waits for our answer.' })
/** The older request, once another took everything it asked. */
export const ADDED_TO_WORDS: Words = Object.freeze({ it: 'Aggiunta alla vostra richiesta successiva', en: 'Added to your next request' })

// ---- an office change of a line with an open ask -------------------------------------------------------------------------------------------

/** The override kit's code of it ("Save anyway", review 17). */
export const LINE_HAS_OPEN_ASK = 'LINE_HAS_OPEN_ASK'

/** "Line 2: the customer asked a change that waits for your answer. …" (several lines: each named). */
export function lineHasOpenAskWords(seqs: readonly number[]): Words {
  const list = [...seqs].sort((a, b) => a - b).join(', ')
  return seqs.length === 1
    ? { en: `Line ${list}: the customer asked a change of it that waits for your answer. Saved anyway, the request stays open and is read against the new line.`, it: `Riga ${list}: il cliente ha chiesto una modifica che attende una risposta. Salvando comunque, la richiesta resta aperta e si legge sulla riga nuova.` }
    : { en: `Lines ${list}: the customer asked changes of them that wait for your answer. Saved anyway, the requests stay open and are read against the new lines.`, it: `Righe ${list}: il cliente ha chiesto modifiche che attendono una risposta. Salvando comunque, le richieste restano aperte e si leggono sulle righe nuove.` }
}
