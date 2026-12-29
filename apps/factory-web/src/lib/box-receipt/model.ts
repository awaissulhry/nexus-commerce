import { sizeOnPaper } from '@nexus/factory-domain/product/styles/to-measure'
import { BOX_REFUSALS, type BoxRefusalCode } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { formatTime } from '../i18n/format'
import { INTL_LOCALE, type Locale } from '../i18n/locales'
import type { Translate } from '../i18n/messages'
import type { Box, BoxAct, BoxDoor, Boxes, BoxProduct } from './api'
import { pageTimeZone } from '../i18n/clock'
import { sized } from '../size'

/** The rules of the box page and the box lists without a screen. Words: `messages/<locale>/box-receipt.json`. */

export const BOX_NS = 'box-receipt'
/** The rows of a list show this many lines of contents; longer ones fold behind "Show all". */
export const LINES_SHOWN = 4

/** What went wrong with a press: the API's refusal by its code, else that it was not saved. */
export type BoxFailure = BoxRefusalCode | 'failed'

const REFUSAL = /^refusal[/.]([A-Z_]+)$/

/** The refusal an API error names (`refusal/<CODE>`), else `failed`. */
export function failureOf(issues: readonly { readonly path?: string | readonly (string | number)[] }[]): BoxFailure {
  for (const { path } of issues) {
    const code = REFUSAL.exec(typeof path === 'string' ? path : (path ?? []).join('/'))?.[1]
    if (code && (BOX_REFUSALS as readonly string[]).includes(code)) return code as BoxRefusalCode
  }
  return 'failed'
}

export const failureWords = (failure: BoxFailure, door: BoxDoor, t: Translate): string => (failure === 'failed' ? t('failed') : t(`held.${door}.${failure}`))

/** What the customer says of a box in its own words: "It is here", as of a package. The office's word is "Received". One act, one name on each side. */
const CUSTOMER_SAYS: ReadonlySet<string> = new Set(['receive', 'receiveOf', 'undoOf', 'receivedWord', 'count', 'markAll', 'markBoth', 'markOther', 'allReceived', 'bothReceived', 'page.received'])
export const boxWords = (t: Translate, door: BoxDoor): Translate => (door === 'portal' ? (key, params) => t(CUSTOMER_SAYS.has(key) ? `customer.${key}` : key, params) : t)

/** "JKT-02 Racing jacket, Black". */
export const productName = (product: Pick<BoxProduct, 'styleCode' | 'styleName' | 'colour'>): string => `${[product.styleCode, product.styleName].filter(Boolean).join(' ')}${product.colour ? `, ${product.colour}` : ''}`

/** The contents as lines, one for each order and product: "PO-78. JKT-02 Racing jacket, Black: S 5, M 5". */
export function contentLines(box: Pick<Box, 'contents'>, t: Translate, locale: Locale): string[] {
  return box.contents.flatMap((order) =>
    order.products.map((product) => `${order.order}. ${productName(product)}: ${sized(product.sizes.map((cell) => (cell.size === null ? t('pieces', { count: cell.quantity }) : `${sizeOnPaper(cell.size, locale)} ${cell.quantity}`)).join(', '))}`),
  )
}

const dayOf = (iso: string, locale: Locale, timeZone: string): string => new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'short', timeZone }).format(new Date(iso))

/** Who received it, as its reader reads it: a name, else "the factory" for the brand; null: not known. */
export function receiverOf(received: NonNullable<Box['received']>, door: BoxDoor, t: Translate): string | null {
  if (received.by.name) return received.by.name
  return door === 'portal' && received.by.factory ? t('by.factory') : null
}

/** A row's "Lia Cliente, 22 Dec 14:02". */
export function receivedLine(received: NonNullable<Box['received']>, door: BoxDoor, locale: Locale, t: Translate, timeZone: string = pageTimeZone()): string {
  const when = `${dayOf(received.at, locale, timeZone)} ${formatTime(received.at, { locale, timeZone })}`
  const who = receiverOf(received, door, t)
  return who ? `${who}, ${when}` : when
}

/** The page's "22 Dec, 14:05 by Lia Cliente". */
export function receivedSentence(received: NonNullable<Box['received']>, door: BoxDoor, locale: Locale, t: Translate, timeZone: string = pageTimeZone()): string {
  const when = `${dayOf(received.at, locale, timeZone)}, ${formatTime(received.at, { locale, timeZone })}`
  const who = receiverOf(received, door, t)
  return who ? t('receivedBy', { when, who }) : when
}

/** "Box 3 is still to come." · "Boxes 1 and 3 are still to come." · every box received (and, there, that the shipment is at our warehouse). */
export function toComeWords(boxes: Pick<Boxes, 'boxes' | 'state'>, locale: Locale, t: Translate): string {
  const open = boxes.boxes.filter((box) => box.received === null).map((box) => String(box.seq))
  if (open.length === 0) {
    const all = boxes.boxes.length === 2 ? t('bothReceived') : t('allReceived', { count: boxes.boxes.length })
    return boxes.state === 'AT_OUR_WAREHOUSE' ? `${all} ${t('arrivedAtWarehouse')}` : all
  }
  return t('toCome', { count: open.length, boxes: new Intl.ListFormat(INTL_LOCALE[locale], { type: 'conjunction' }).format(open) })
}

/** "All received" is worth a button from two boxes still to come: one has its own. Null: no button. */
export function allButton(boxes: Boxes, t: Translate): string | null {
  const open = boxes.boxes.length - boxes.received
  if (!boxes.may.receive || boxes.may.held !== null || open < 2) return null
  if (boxes.received > 0) return t('markOther', { count: open })
  return open === 2 ? t('markBoth') : t('markAll', { count: open })
}

/** What a row offers: Received, Undo, or nothing (the reader has no right, or it cannot be done now: the list says why). */
export function rowAct(boxes: Boxes, box: Box): BoxAct | null {
  if (!boxes.may.receive) return null
  if (box.received === null) return boxes.may.held === null ? { kind: 'receive', parcelId: box.parcelId } : null
  return boxes.may.undoHeld === null ? { kind: 'undo', parcelId: box.parcelId } : null
}

/**
 * Why the boxes cannot be received or taken back now; null: nothing to say. A person without the right is told so while a box is still
 * to come (a shipment that is cancelled or came back says that instead: nobody receives it).
 */
export function heldWords(boxes: Boxes, door: BoxDoor, t: Translate): string | null {
  if (!boxes.may.receive) {
    if (boxes.may.held === 'CANCELLED' || boxes.may.held === 'CAME_BACK') return t(`held.${door}.${boxes.may.held}`)
    return boxes.boxes.some((box) => box.received === null) ? t(`readOnly.${door}`) : null
  }
  const held = boxes.may.held ?? (boxes.received > 0 ? boxes.may.undoHeld : null)
  return held === null ? null : t(`held.${door}.${held}`)
}

/** One press at a time; the same press tried again keeps its key, so a lost answer never counts twice. */
export const actKey = (shipmentId: string, act: BoxAct): string => `${shipmentId}:${act.kind}:${act.kind === 'all' ? '' : act.parcelId}`

/**
 * The code in the last part of a box's address. The label's QR writes `<web origin>/box/<encodeURIComponent(code)>`, so it is decoded
 * here, ONCE. Null: badly encoded, or no code at all (the page says "Not found").
 */
export function boxCodeOfSegment(segment: string): string | null {
  if (segment.length > 240) return null
  try {
    const code = decodeURIComponent(segment)
    return /^[\x21-\x7e]{3,80}$/.test(code) && !code.includes('\\') ? code : null
  } catch {
    return null
  }
}

/**
 * The box page's address inside this web, or null: exactly `/box/<code>`, and after it nothing but the label's own `?p=<tenant>~<company>`
 * — it says that the person came by the QR on the box, so after the sign-in it still counts as a scan.
 */
export function boxPath(value: string | null | undefined): string | null {
  const found = /^\/box\/([^/?#]+)(\?p=[A-Za-z0-9._-]{1,64}~[A-Za-z0-9._-]{1,32})?$/.exec(value ?? '')
  const code = boxCodeOfSegment(found?.[1] ?? '')
  return code === null ? null : `/box/${encodeURIComponent(code)}${found?.[2] ?? ''}`
}
