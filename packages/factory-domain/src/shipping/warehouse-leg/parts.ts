import type { DdtReason } from '../../documents/model'
import type { ShipmentStatus } from '../shipments'
import { labelFileFits, type LabelFileFacts } from './rules'

/**
 * Some pieces of a shipment that lies in one of our warehouses go out on their own: one suit to one rider, the others stay there. Such a
 * sending-out is a PART (factory-db ShipmentWarehousePart with its lines): which pieces, to whom, with what courier, and its own delivery
 * note, a sale that starts at the warehouse. The shipment itself stays whole: every count of what was shipped, its stock, its cost and its
 * serial numbers read the shipment as before, so no piece counts twice. What is still there is the shipment less its parts that stand.
 *
 *   sending   while the shipment is SHIPPED, arrived at the warehouse and was not sent on; never while the delivery note of the whole is
 *             issued, never of a shipment a customer's package takes whole; the last piece closes the leg (it was sent on)
 *   arrived   somebody says that it came; and says that it did not, when that was a mistake.
 *   back      taken back with a reason: its note is annulled, its pieces are there again, a closed leg opens; never once an issued invoice
 *             bills it, it arrived or the shipment did. A part is never deleted.
 *   package   a customer's package asks for some pieces of the box: they leave with that package's address and courier, exactly those.
 *
 * Once a part left, the rest goes the same way: "Send on" and a note for the whole would name pieces that are gone.
 * Refusals are 409 `refusal/<CODE>`. Pure.
 */

/** The record a part's delivery note names as its source (shipping/ddt/sources). */
export const PART_SOURCE = 'ShipmentWarehousePart'

export const PART_REFUSALS = [
  'NO_LEG',
  'NOT_THERE',
  'ALL_GONE',
  'WHOLE_NOTE',
  'IN_PACKAGE',
  'NOTHING_CHOSEN',
  'NOT_ON_IT',
  'TOO_MANY',
  'WHICH_NUMBERS',
  'NO_ADDRESS',
  'WHO_TAKES',
  'NOT_A_LABEL',
  'NOTE_RIGHT',
  'TAKEN_BACK',
  'OVER',
  'ASK_BACK',
  'CAME',
  'CAME_ALREADY',
  // a customer's package that asks for some pieces of it
  'PIECES_ASKED',
  'PACKAGE_MOVED',
  // what the shipment itself says once a part left
  'PARTS_LEFT',
  'WHOLE_ASKED',
  'ANSWER_FIRST',
] as const
export type PartRefusalCode = (typeof PART_REFUSALS)[number]

export const PART_WORDS: Readonly<Record<PartRefusalCode, { readonly en: string; readonly it: string }>> = Object.freeze({
  NO_LEG: { en: 'This shipment does not go through our warehouse.', it: 'Questa spedizione non passa dal nostro magazzino.' },
  NOT_THERE: { en: 'It is not in our warehouse yet: say it arrived first.', it: "Non è ancora nel nostro magazzino: segnala prima l'arrivo." },
  ALL_GONE: { en: 'Nothing of it is in our warehouse any more.', it: 'Nel nostro magazzino non ne è rimasto nulla.' },
  WHOLE_NOTE: { en: 'The delivery note for the whole box is issued: annul it, or send the whole box on.', it: "Il documento di trasporto dell'intera scatola è già emesso: annullalo, oppure inoltra tutta la scatola." },
  IN_PACKAGE: { en: 'The customer asked for this whole box in a package: answer the package first.', it: 'Il cliente ha chiesto tutta la scatola in un pacco: rispondi prima al pacco.' },
  PIECES_ASKED: { en: 'The customer asked for some of these pieces in a package: send them with that package, or choose others.', it: 'Il cliente ha chiesto alcuni di questi capi in un pacco: spediscili con quel pacco, oppure scegline altri.' },
  PACKAGE_MOVED: { en: 'The package asks for exactly its pieces, all together. It may have changed: read the page again.', it: 'Il pacco chiede esattamente i suoi capi, tutti insieme. Forse è cambiato: rileggi la pagina.' },
  NOTHING_CHOSEN: { en: 'Choose the pieces that go.', it: 'Scegli i capi che partono.' },
  NOT_ON_IT: { en: 'One of these pieces is not on this shipment.', it: 'Uno di questi capi non è in questa spedizione.' },
  TOO_MANY: { en: 'So many of them are not there any more: read the page again.', it: 'Non ce ne sono più così tanti: rileggi la pagina.' },
  WHICH_NUMBERS: { en: 'Say which garments go, by their numbers.', it: 'Indica quali capi partono, con il loro numero.' },
  NO_ADDRESS: { en: 'Where does it go? Give the name, the street, the postal code, the town and the country.', it: 'Dove va? Indica il nome, la via, il CAP, la città e il paese.' },
  WHO_TAKES: { en: 'The customer fetches it: say who takes it.', it: 'Il cliente la ritira: di’ chi la prende.' },
  NOT_A_LABEL: { en: 'Not a label of this shipment: add it to the shipment as a PDF or a picture.', it: "Non è un'etichetta di questa spedizione: aggiungila alla spedizione come PDF o immagine." },
  NOTE_RIGHT: { en: 'It travels with a delivery note, and you may not make or annul one: ask who may.', it: 'Viaggia con un documento di trasporto e tu non puoi emetterlo o annullarlo: chiedi a chi può.' },
  TAKEN_BACK: { en: 'It was taken back already.', it: 'È già stata ripresa.' },
  OVER: { en: 'The shipment arrived: what left our warehouse stays as it is.', it: 'La spedizione è arrivata: ciò che è uscito dal nostro magazzino resta così.' },
  ASK_BACK: { en: 'The shipment is marked arrived. Ask somebody who may take a delivery back.', it: 'La spedizione risulta arrivata. Chiedi a chi può annullare una consegna.' },
  CAME: { en: 'It arrived already: say first that it did not.', it: 'È già arrivata: di’ prima che non è arrivata.' },
  CAME_ALREADY: { en: 'Somebody said so already: read the page again.', it: 'Qualcuno l’ha già detto: rileggi la pagina.' },
  WHOLE_ASKED: { en: 'A package of the customer waits for some pieces of it: send those first, then the rest.', it: 'Un pacco del cliente aspetta alcuni di questi capi: spedisci prima quelli, poi il resto.' },
  ANSWER_FIRST: { en: 'The customer asks for some pieces of it in a package: answer that package first.', it: 'Il cliente chiede alcuni di questi capi in un pacco: rispondi prima a quel pacco.' },
  PARTS_LEFT: { en: 'Some pieces of it left our warehouse already: send the rest the same way, piece by piece or all together.', it: 'Alcuni capi sono già usciti dal nostro magazzino: invia il resto allo stesso modo, un capo alla volta o tutti insieme.' },
})

/** Why the whole box waits for packages that ask for pieces of it (their states): one nobody answered first, else one whose pieces still go. */
export const wholeHeld = (packages: readonly { readonly state: string }[]): 'ANSWER_FIRST' | 'WHOLE_ASKED' | null =>
  packages.length === 0 ? null : packages.some((pack) => pack.state !== 'CONFIRMED') ? 'ANSWER_FIRST' : 'WHOLE_ASKED'

/** The code of the delivery the app writes when the last piece that left our warehouse on its own arrived. */
export const ALL_PIECES_ARRIVED_CODE = 'ALL_PIECES_ARRIVED'
/** Every piece left it, and each that stands arrived: then the shipment arrived too. */
export const allCame = (leg: { readonly forwardedAt: Date | null } | null, parts: readonly { readonly arrivedAt: Date | null }[]): boolean => leg?.forwardedAt != null && parts.length > 0 && parts.every((part) => part.arrivedAt !== null)

export const partRefusalPath = (code: PartRefusalCode): string => `refusal/${code}`

/** One line of the shipment as it lies in the warehouse. */
export interface PartLine {
  readonly shipmentLineId: string
  /** The garments of the line, and how many of them left with parts that stand. */
  readonly quantity: number
  readonly sent: number
  /** The line's garments with a number of their own, and those that left. */
  readonly serials: readonly string[]
  readonly sentSerials: readonly string[]
}

export interface PartAsk {
  readonly shipmentLineId: string
  readonly quantity: number
  readonly serials?: readonly string[] | undefined
}

export const lineLeft = (line: Pick<PartLine, 'quantity' | 'sent'>): number => Math.max(0, line.quantity - line.sent)
export const piecesLeft = (lines: readonly Pick<PartLine, 'quantity' | 'sent'>[]): number => lines.reduce((sum, line) => sum + lineLeft(line), 0)
/** The numbers of a line that are still there. */
export const serialsLeft = (line: Pick<PartLine, 'serials' | 'sentSerials'>): string[] => line.serials.filter((serial) => !line.sentSerials.includes(serial)).sort()

export interface PartState {
  readonly shipmentStatus: ShipmentStatus
  /** Null: straight to the customer. */
  readonly leg: { readonly arrived: boolean; readonly forwarded: boolean } | null
  /** The reason of the shipment's newest live delivery note (null: none). */
  readonly liveNote: DdtReason | null
  /** A customer's package that still stands takes this box whole. */
  readonly inPackage: boolean
  readonly left: number
}

/** Why nothing may go out of it on its own now (null: something may). */
export function partHeld(state: PartState): PartRefusalCode | null {
  if (state.leg === null) return 'NO_LEG'
  if (state.leg.forwarded || state.left === 0) return 'ALL_GONE'
  if (state.shipmentStatus !== 'SHIPPED' || !state.leg.arrived) return 'NOT_THERE'
  if (state.liveNote === 'SALE') return 'WHOLE_NOTE'
  return state.inPackage ? 'IN_PACKAGE' : null
}

/** Why these pieces can not go (null: they can), and what goes: each line once, its numbers filled in when there is no choice. */
export function partPieces(lines: readonly PartLine[], asks: readonly PartAsk[]): { readonly refusal: PartRefusalCode; readonly shipmentLineId?: string } | { readonly refusal: null; readonly pieces: readonly { readonly shipmentLineId: string; readonly quantity: number; readonly serials: string[] }[] } {
  const wanted = asks.filter((ask) => ask.quantity > 0)
  if (wanted.length === 0) return { refusal: 'NOTHING_CHOSEN' }
  const pieces: { shipmentLineId: string; quantity: number; serials: string[] }[] = []
  for (const ask of wanted) {
    const line = lines.find((entry) => entry.shipmentLineId === ask.shipmentLineId)
    const at = { shipmentLineId: ask.shipmentLineId }
    if (!line || pieces.some((piece) => piece.shipmentLineId === ask.shipmentLineId)) return { refusal: 'NOT_ON_IT', ...at }
    if (!Number.isSafeInteger(ask.quantity) || ask.quantity > lineLeft(line)) return { refusal: 'TOO_MANY', ...at }
    const free = serialsLeft(line)
    const named = [...new Set(ask.serials ?? [])]
    if (line.serials.length === 0) {
      if (named.length > 0) return { refusal: 'WHICH_NUMBERS', ...at }
      pieces.push({ ...at, quantity: ask.quantity, serials: [] })
      continue
    }
    const serials = named.length > 0 ? named : ask.quantity === free.length ? free : null
    if (serials === null || serials.length !== ask.quantity || serials.some((serial) => !free.includes(serial))) return { refusal: 'WHICH_NUMBERS', ...at }
    pieces.push({ ...at, quantity: ask.quantity, serials: serials.sort() })
  }
  return { refusal: null, pieces }
}

/** Is this file a label for a part of the shipment? None is needed. */
export const partLabelFits = (file: LabelFileFacts | null, target: { readonly shipmentId: string; readonly partyId: string }): boolean => labelFileFits(file, { ...target, door: 'office' })

/** Why a part can not be taken back (null: it can); an issued invoice says so in its own words when its note is annulled. */
export function partBackHeld(part: { readonly takenBack: boolean; readonly arrived: boolean }, shipmentStatus: ShipmentStatus): PartRefusalCode | null {
  if (part.takenBack) return 'TAKEN_BACK'
  if (part.arrived) return 'CAME'
  return shipmentStatus === 'SHIPPED' ? null : 'OVER'
}

/** What a customer's package asks for of one line of the box, and has not got yet. */
export interface AskedOfLine {
  /** The line's piece: the same piece on two lines of the box counts together. */
  readonly piece: string
  readonly packageId: string
  readonly quantity: number
}

/**
 * The pieces that go beside what customers' packages ask of the box (null: they may). For a package: exactly what it asks for, all
 * together. Without one, and beside it: never a piece that another package waits for.
 */
export function piecesHeld(lines: readonly (PartLine & { readonly piece: string })[], going: readonly { readonly shipmentLineId: string; readonly quantity: number }[], asked: readonly AskedOfLine[], packageId: string | null): PartRefusalCode | null {
  const add = (sums: Map<string, number>, key: string, quantity: number) => sums.set(key, (sums.get(key) ?? 0) + quantity)
  const goes = new Map<string, number>()
  for (const piece of going) add(goes, lines.find((line) => line.shipmentLineId === piece.shipmentLineId)?.piece ?? '', piece.quantity)
  if (packageId !== null) {
    const own = new Map<string, number>()
    for (const ask of asked) if (ask.packageId === packageId) add(own, ask.piece, ask.quantity)
    if (own.size === 0 || own.size !== goes.size || [...own].some(([piece, quantity]) => goes.get(piece) !== quantity)) return 'PACKAGE_MOVED'
  }
  const left = new Map<string, number>()
  for (const line of lines) add(left, line.piece, lineLeft(line))
  for (const ask of asked) if (ask.packageId !== packageId) add(left, ask.piece, -ask.quantity)
  return [...goes].some(([piece, quantity]) => quantity > (left.get(piece) ?? 0)) ? 'PIECES_ASKED' : null
}

/**
 * The weight a part probably has: its share of the boxes' weight, never under 0.1 kg, in steps of 0.1 (a person corrects it). Whole grams
 * in between: no fraction is ever added up. Null: the boxes were not weighed.
 */
export function partWeightKg(boxGrams: number | null, garments: number, pieces: number): string | null {
  if (boxGrams === null || boxGrams <= 0 || garments <= 0 || pieces <= 0) return null
  const tenths = Math.max(1, Math.ceil((boxGrams * pieces) / garments / 100))
  return `${Math.floor(tenths / 10)}.${tenths % 10}`
}

/** What the paper says of where it starts: the warehouse, never the factory. */
export const partRemark = (warehouse: { readonly name: string; readonly city: string | null }, language: 'en' | 'it'): string =>
  `${language === 'it' ? 'Partenza da' : 'It leaves from'} ${[warehouse.name, warehouse.city].filter(Boolean).join(', ')}`
