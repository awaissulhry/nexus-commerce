import type { BusinessDate } from '../core/time'
import { pieceKey, type LineAnswer, type LineOffer, type PackageAddressFrom, type PackageCourier, type PackagePayer, type PackagePlace, type PackageSide, type PackageState, type RefusalCode, type WhenNotReady } from './rules'

/**
 * The picture of a package after an act: its header and its lines, everything but money (the transport price stands beside it, a price
 * column). An act is taken back by putting the picture before it back; "old and new side by side" is one picture beside another. Days are
 * YYYY-MM-DD. It is the factory's: a portal reader gets words made from it, never the picture.
 */
export interface PictureHeader {
  readonly state: PackageState
  readonly to: { readonly from: PackageAddressFrom; readonly name: string; readonly lines: string; readonly postcode: string | null; readonly city: string; readonly country: string | null; readonly phone: string | null }
  readonly courier: PackageCourier
  readonly courierName: string | null
  readonly labelFileId: string | null
  readonly payer: PackagePayer
  /** The office said with this answer who pays, where no rule and no terms do. */
  readonly payerSaid?: boolean
  readonly wantedOn: BusinessDate | null
  readonly leavesOn: BusinessDate | null
  readonly whenNotReady: WhenNotReady
  readonly word: string | null
  readonly answerWord: string | null
  readonly refusalCode: RefusalCode | null
  readonly refusalWords: string | null
}

export interface PictureLine {
  readonly id: string
  readonly place: PackagePlace
  readonly warehouseShipmentId: string | null
  /** Only these pieces of that box (absent in an older picture: the whole box). */
  readonly boxPieces?: boolean
  readonly salesOrderLineId: string
  readonly size: string
  readonly quantity: number
  readonly answer: LineAnswer | null
  readonly keeps: number | null
  readonly instead: { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number } | null
  readonly waitUntil: BusinessDate | null
  readonly readyOn: BusinessDate | null
  readonly answeredBy: PackageSide | null
  readonly offers: readonly LineOffer[]
}

export interface PackagePicture {
  readonly header: PictureHeader
  readonly lines: readonly PictureLine[]
}

/** The words of an older picture fit this shape: the reader checks only that it is one. */
export const isPicture = (value: unknown): value is PackagePicture => {
  if (value === null || typeof value !== 'object') return false
  const picture = value as { header?: unknown; lines?: unknown }
  return typeof picture.header === 'object' && picture.header !== null && Array.isArray(picture.lines)
}

/** The same picture without the factory's answers: how the customer asked it. */
export const askedLines = (lines: readonly PictureLine[]): PictureLine[] => lines.map((line) => ({ ...line, answer: null, keeps: null, instead: null, waitUntil: null, readyOn: null, answeredBy: null, offers: [] }))

/** What a customer's change of its own package changes, for the office's card ("only what is new"). */
export interface AskDifference {
  readonly added: readonly PictureLine[]
  readonly gone: readonly PictureLine[]
  readonly fields: readonly ('ADDRESS' | 'COURIER' | 'DAY' | 'WHEN_NOT_READY' | 'WORD')[]
}

export function differenceOf(before: PackagePicture, after: PackagePicture): AskDifference {
  const key = (line: PictureLine): string => `${line.warehouseShipmentId ?? ''}|${line.boxPieces ? 'some' : ''}|${pieceKey(line)}|${line.quantity}`
  const had = new Set(before.lines.map(key))
  const has = new Set(after.lines.map(key))
  const a = before.header
  const b = after.header
  const place = (to: PictureHeader['to']): string => [to.name, to.lines, to.postcode, to.city, to.country, to.phone].map((part) => part ?? '').join('|')
  return {
    added: after.lines.filter((line) => !had.has(key(line))),
    gone: before.lines.filter((line) => !has.has(key(line))),
    fields: [
      ...(place(a.to) !== place(b.to) ? (['ADDRESS'] as const) : []),
      ...(a.courier !== b.courier || a.courierName !== b.courierName ? (['COURIER'] as const) : []),
      ...(a.wantedOn !== b.wantedOn ? (['DAY'] as const) : []),
      ...(a.whenNotReady !== b.whenNotReady ? (['WHEN_NOT_READY'] as const) : []),
      ...((a.word ?? '') !== (b.word ?? '') ? (['WORD'] as const) : []),
    ],
  }
}
