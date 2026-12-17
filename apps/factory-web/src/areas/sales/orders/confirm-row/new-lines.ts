import { Dec } from '@nexus/factory-domain/tax/decimal'
import { piecesByKey, priceKeyOf } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { productWordsKey } from '@nexus/factory-domain/sales/other-products/rules'
import { INT_MAX, isMinorUnits, toMinorUnits } from '@nexus/factory-domain/core/money'
import type { AgreedRef, AgreedSheet } from '../../../../lib/agreed-grid/schema'
import { isApiError } from '../../../../lib/api/errors'
import { formatDayTime } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { shipToWords } from '../../../../lib/lines-grid/draft/model'
import { materialChoiceOf } from '../../../../lib/order-lines/model'
import type { Order } from '../api'
import { newProductsOf, priceOf, targetOf, typedOver, wholeOf, type LineAsk, type LineFacts, type LinesEntry, type LineTarget } from './model'
import type { NewLine, NewLineBody, NewLinesBody } from './new-lines-api'
import type { ConfirmLineView } from './view/ConfirmLines'
import { confirmWhyOf, type LineNow, type LineWhy, type SentLines } from './why'

/**
 * Session 2 PR 4 (O1, D3, D6, D7; design 4w) — new lines a customer asked for after Confirm, as their window asks them, pure. One line shows
 * every field; of many, a line that says everything shows what it is and its price (a refusal opens it).
 */

/** Its name in the window and for the other lines: the product it names, else the customer's words. */
export const nameOfNewLine = (ask: Pick<NewLine, 'style' | 'description' | 'garmentType'>, f: Translate): string => (ask.style ? ask.style.name.trim() || ask.style.code : ask.description?.trim() || ask.garmentType) || f('cn.nameless')

/** The lines of `ids` that still wait for an answer, in the order they were asked. */
export const waitingOf = (asks: readonly NewLine[], ids: readonly string[]): NewLine[] => asks.filter((ask) => ask.status === 'ASKED' && ids.includes(ask.id))

export function newLinesAsked(asks: readonly NewLine[]): LineAsk[] {
  return asks.map((ask): LineAsk => ({
    id: ask.id,
    seq: null,
    words: ask.style ? null : ask.description?.trim() || ask.garmentType,
    kind: ask.productKind ?? null,
    style: ask.style,
    colourwayId: ask.colourway?.id ?? null,
    colourText: ask.colourway ? null : ask.colourText,
    close: ask.close,
    madeToMeasure: ask.madeToMeasure,
    size: ask.size,
    pieces: ask.pieces,
    run: [],
    people: null,
    sizesMayFollow: false,
    ready: asks.length > 1 && ask.style !== null && ask.colourway !== null && (ask.size !== null || ask.madeToMeasure) && ask.pieces !== null,
    mayChange: true,
  }))
}

/** What the window says of each line beside its fields. `alone`: the window's own title names it. */
export function newLinesSaid(asks: readonly NewLine[], lines: readonly LineAsk[], customer: string, f: Translate, locale: Locale): ConfirmLineView[] {
  const alone = asks.length === 1
  return asks.map((ask, index) => {
    const name = nameOfNewLine(ask, f)
    const line = lines[index]!
    const whole = [name, ask.colourway?.name, ask.size, ask.pieces === null ? null : f('cn.pieces', { count: ask.pieces })].filter(Boolean).join(' · ')
    const words = [ask.style ? null : ask.description?.trim(), ask.colourway ? null : ask.colourText?.trim()].filter(Boolean).join(', ')
    const who = f(ask.askedBy ? 'cn.askedBy' : 'cn.asked', { who: ask.askedBy ?? '', customer, when: formatDayTime(ask.createdAt, { locale }) })
    return {
      ask: line,
      title: alone ? null : line.ready ? whole : name,
      name: `“${name}”`,
      asked: words ? `${who} · “${words}”` : who,
      files: ask.files.map((file) => (file.locked ? null : file.originalName)),
      goesTo: ask.shipTo ? shipToWords(ask.shipTo) : null,
      note: ask.note,
      choices: (ask.choices ?? []).flatMap((choice) => (choice.picked ? [`${choice.topic}: ${choice.picked}`] : [])).join(' · ') || null,
      priceNow: null,
      sizeHint: ask.madeAs ? f('cn.madeAs', ask.madeAs) : null,
    }
  })
}

/** The body of the Confirm and which line stands at each place of it: what stays as asked is not sent. */
export function newLinesBodyOf(asks: readonly NewLine[], lines: readonly LineAsk[], entries: LinesEntry, facts: LineFacts, seesPrices: boolean): { readonly body: NewLinesBody; readonly sent: SentLines } {
  const open = lines.filter((line) => entries.lines[line.id]?.open)
  const products = newProductsOf(open, entries, facts)
  const body = lines.map((line): NewLineBody => {
    const entry = entries.lines[line.id]!
    const unitPrice = seesPrices ? priceOf(entry.unitPrice) : null
    const target: LineTarget = entry.open ? targetOf(line, entry, products, facts) : {}
    const { styleId, colourwayId, ...made } = target
    const other = styleId !== undefined && styleId !== line.style?.id
    return {
      askId: line.id,
      version: asks.find((ask) => ask.id === line.id)!.version,
      ...made,
      ...(other ? { styleId } : {}),
      ...(colourwayId !== undefined && (other || colourwayId !== line.colourwayId) ? { colourwayId } : {}),
      ...(entry.open ? typedOver(line, entries, facts) : {}),
      ...(unitPrice ? { unitPrice } : {}),
    }
  })
  return { body: { asks: body, ...(products.length > 0 ? { newProducts: products.map((product) => product.body) } : {}) }, sent: { lines: lines.map((line) => line.id), newProducts: products.map((product) => product.lineIds[0]!) } }
}

/** Why it was refused, at the line; of a line somebody answered meanwhile (it leaves the window), over the lines, by its name. */
export function newLinesWhyOf(error: unknown, sent: SentLines, asks: readonly NewLine[], lines: readonly LineNow[], f: Translate): LineWhy[] {
  return confirmWhyOf(error, sent, lines).map((found) => {
    const ask = 'key' in found.why && found.why.key === 'cr.why.answered' ? asks.find((entry) => entry.id === found.lineId) : undefined
    return ask ? { lineId: null, why: { key: 'cn.answered', params: { line: nameOfNewLine(ask, f) } } } : found
  })
}

/** What went wrong, when no line can be named: a key of `cn`. */
export function newLinesProblemOf(error: unknown): string {
  if (!isApiError(error)) return 'cn.failed'
  return error.kind === 'conflict' ? 'cn.changed' : error.kind === 'forbidden' ? 'cn.forbidden' : error.kind === 'not_found' ? 'cn.gone' : error.kind === 'invalid' ? 'cn.invalid' : 'cn.failed'
}

/**
 * The order's total with these lines (cents, before the tax), when it is known here: every line with a typed price and its pieces, on an
 * order priced before the tax. Null: the prices come from the agreed price or the list, and the order says its total after the Confirm.
 */
export function newTotalOf(order: Pick<Order, 'netAmount' | 'priceBasis' | 'currency'>, lines: readonly LineAsk[], entries: LinesEntry): number | null {
  if (order.netAmount === undefined || order.priceBasis !== 'NET') return null
  let total = order.netAmount
  for (const line of lines) {
    const entry = entries.lines[line.id]
    const [price, pieces] = [priceOf(entry?.unitPrice ?? ''), wholeOf(entry?.pieces ?? '')]
    if (price === null || pieces === null) return null
    const net = new Dec(price).times(pieces)
    if (net.times(1000).greaterThan(INT_MAX)) return null // more than an amount holds: the server says it
    total += toMinorUnits(net, order.currency)
  }
  return isMinorUnits(total) ? total : null
}

// ---- D6: the typed price kept as the agreed one --------------------------------------------------------------------------------------------
/**
 * Whether the price typed on a line may become the customer's agreed price, and whether the tick starts on (no agreed price yet). An agreed
 * price is one product's in one material, so a new product has none, nor a material that is only words. `sheet`: null without the right to
 * write agreed prices.
 */
export function keepOf(ask: NewLine, line: LineAsk, entries: LinesEntry, sheet: AgreedSheet | null | undefined): { readonly startsOn: boolean } | null {
  const entry = entries.lines[line.id]
  const material = productWordsKey(materialChoiceOf(ask.choices)?.picked ?? '')
  if (!sheet || !entry || entry.make === 'NEW' || material === '' || priceOf(entry.unitPrice) === null) return null
  const choice = sheet.choices.find((found) => found.styleId === entry.styleId && found.materialValueId !== null && productWordsKey(found.material ?? '') === material)
  if (!choice) return null
  const row = sheet.rows.find((found) => found.styleId === choice.styleId && found.materialValueId === choice.materialValueId)
  return { startsOn: !row?.cells.some((cell) => cell.price !== null) }
}

/** Where the price of a line that is in the order now is kept: the customer's step for all the pieces of its product and material. */
export function keepCellOf(order: Pick<Order, 'lines'>, lineId: string, sheet: AgreedSheet): { readonly ref: AgreedRef; readonly stepId: string; readonly version: number | null } | null {
  const line = order.lines.find((found) => found.id === lineId)
  const materialValueId = line?.material?.valueId
  if (!line || !materialValueId) return null
  const pieces = piecesByKey(order.lines.filter((found) => found.kind !== 'FEE' && !found.takenOut).map((found) => ({ styleId: found.styleId, materialValueId: found.material?.valueId ?? null, pieces: found.quantity }))).get(priceKeyOf(line.styleId, materialValueId)) ?? line.quantity
  const steps = [...sheet.steps].sort((a, b) => a.from - b.from)
  const step = steps.filter((found) => found.from <= pieces).at(-1) ?? steps[0]
  if (!step) return null
  const cell = sheet.rows.find((row) => row.styleId === line.styleId && row.materialValueId === materialValueId)?.cells.find((found) => found.stepId === step.id)
  return { ref: { styleId: line.styleId, materialValueId }, stepId: step.id, version: cell?.version ?? null }
}
