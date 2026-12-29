import { inWords, type BothWords } from '../../core/errors'
import type { ShipmentStatus } from '../shipments'
import { unpackedInItalian } from './refusals'
import { sizeShown } from '../../product/sizes/shown'

/**
 * Scan into the carton (B-W2b-384; LOG-007, LOG-003, LOG-010; design floor.pack "Scan into the carton", warehouse.shipments
 * "Cartons", "Carton 2 of 3"), pure. Packers scan every garment every shift (Rule 1): each scan puts one garment of the
 * shipment into the open carton, counted per size against the shipment's lines; a wrong style, colour or size or an extra
 * piece is refused in words, by a code the screens word themselves.
 *
 * The model the API keeps (W1's lines stay true, factory-db …_packing_w2b_guards checks the rest):
 *   - a shipment line lies in one parcel (W1): a cell's garments in carton 2 are one line of the cell in carton 2; the
 *     garments not in a carton yet are the cell's loose line (no parcel);
 *   - a line's carton contents (ParcelLine) are in the line's own carton and count the garments scanned into it; a line
 *     whose garments are all scanned has contents equal to its quantity (what the move to PACKED needs);
 *   - a scanned serial lies in its line and its line's carton (GarmentSerial.shipmentLineId + parcelId), with when and who.
 * A scan COUNTs a garment of the cell's line already in the carton, or MOVEs one garment of another line of the cell (the
 * loose line first) into the carton (W1's split or join of a line); a serial of a garment counted there without it
 * (ATTACH) only takes the carton. Taking a garment out is the reverse: it goes back to the cell's loose line, its
 * serial out of the shipment.
 *
 * The card of a BASKET puts all its garments in with one scan (basketTake): as many as the shipment still needs of its cell. Which
 * basket lies in which carton is kept (factory-db ParcelBasket), so a card scanned twice counts once.
 *
 * A carton is OPEN until Close carton numbers it ("n of N", its marks); a closed carton takes no more scans; taking a
 * garment out of it opens it again.
 */

/** Why a scan, a garment taken out or a carton closed is refused (the issue path `refusal/<CODE>`). */
export const CARTON_REFUSALS = [
  'UNKNOWN_CODE',
  'WRONG_BATCH',
  'WRONG_STYLE',
  'WRONG_COLOUR',
  'WRONG_SIZE',
  'EXTRA_PIECE',
  'SERIAL_NEEDED',
  'SIZE_NEEDED',
  'NOT_RELEASED',
  /** The garments are beyond their release and no reason on the shipment passed them (modules/shipping/cells passStoredUnreleased). */
  'BEYOND_RELEASE',
  'NOT_FOR_ORDER',
  'OTHER_SHIPMENT',
  'ALREADY_PACKED',
  'NOT_IN_CARTON',
  'ON_HOLD',
  /** Goods of the scan on a quality hold (modules/quality/holds: a hold on the shipment, carton, work order or serial). */
  'QUALITY_HOLD',
  'NOT_DRAFT',
  'CARTON_CLOSED',
  'CARTON_LABELLED',
  'TOO_MANY_CARTONS',
  'EMPTY_CARTON',
  'NOT_SCANNED',
  'PACKAGING_NEEDED',
  'PACKAGING_NOT_PARCEL',
  'PACKAGING_OFF',
  /** The card of a basket: it lies in this carton already, or all its garments lie in other cartons. */
  'BASKET_IN_CARTON',
  'BASKET_ELSEWHERE',
  /** The barcode of a hang tag on the floor: it names the product, not this garment. */
  'CARD_NEEDED',
] as const
export type CartonRefusalCode = (typeof CARTON_REFUSALS)[number]

export interface CartonRefusal {
  readonly code: CartonRefusalCode
  readonly message: string
  readonly words?: BothWords
}

/** The issue path of a refusal (floor-sync reads `refusal/<CODE>` as the module's own refusal: B-W2b-F31). */
export const refusalPath = (code: CartonRefusalCode): string => `refusal/${code}`

/** A line of the shipment as the bench sees it. */
export interface CartonLine {
  readonly id: string
  /** The work order cell (WorkOrderSize). */
  readonly cellId: string
  readonly workOrderId: string
  readonly styleId: string
  readonly styleCode: string
  readonly colourwayId: string
  readonly colourwayCode: string
  readonly size: string
  readonly quantity: number
  readonly parcelId: string | null
  /** Garments of the line scanned into its carton (its carton contents; 0: none). */
  readonly scanned: number
  readonly serialIds: readonly string[]
  /** Of its serials, those lying in its carton. */
  readonly serialsInCarton: number
  readonly serialTracked: boolean
}

/** A parcel of the shipment as the bench sees it. */
export interface CartonParcel {
  readonly id: string
  readonly seq: number
  /** Closed: numbered "n of N" by Close carton. */
  readonly closed: boolean
  /** A carrier label was bought for it. */
  readonly labelled: boolean
}

/** What was scanned, as its record says. */
export type ScannedPiece =
  | {
      readonly kind: 'SERIAL'
      readonly serialId: string
      readonly serial: string
      readonly cellId: string
      readonly styleId: string
      readonly styleCode: string
      readonly colourwayId: string
      readonly colourwayCode: string
      readonly size: string
      readonly status: string
      /** Made for an order line (a sample made for none never ships on an order's shipment). */
      readonly forOrder: boolean
      /** The shipment line it is packed into, if any, and whether that line is of this shipment. */
      readonly shipmentLineId: string | null
      readonly onThisShipment: boolean
      readonly parcelId: string | null
      /** The basket it was made in, if any, and its work order: a carton lists its baskets. */
      readonly bundleId: string | null
      readonly workOrderId: string
    }
  | { readonly kind: 'SKU'; readonly code: string; readonly styleId: string; readonly styleCode: string; readonly colourwayId: string; readonly colourwayCode: string; readonly size: string }
  | { readonly kind: 'BATCH'; readonly code: string; readonly workOrderId: string; readonly cellId: string | null }
  | {
      /** The card of a basket: every garment in it is of one cell. */
      readonly kind: 'BASKET'
      readonly bundleId: string
      readonly code: string
      readonly workOrderId: string
      readonly cellId: string
      readonly styleId: string
      readonly styleCode: string
      readonly colourwayId: string
      readonly colourwayCode: string
      readonly size: string
      readonly quantity: number
    }

/** Garments of a line not scanned into a carton. */
const unscanned = (line: CartonLine): number => line.quantity - line.scanned

type Described = Pick<CartonLine, 'styleCode' | 'colourwayCode' | 'size'>
const describe = (line: Described): string => `${line.styleCode} ${line.colourwayCode} size ${sizeShown(line.size)}`
const describeInItalian = (line: Described): string => `${line.styleCode} ${line.colourwayCode} taglia ${sizeShown(line.size)}`

const refuse = (code: CartonRefusalCode, en: string, it: string): { readonly ok: false; readonly refusal: CartonRefusal } => ({ ok: false, refusal: { code, ...inWords(en, it) } })

/** The words of a refusal that names nothing but the carton or the shipment. */
export function cartonRefusal(code: 'CARD_NEEDED' | 'ON_HOLD' | 'NOT_DRAFT' | 'CARTON_CLOSED' | 'CARTON_LABELLED' | 'TOO_MANY_CARTONS' | 'EMPTY_CARTON' | 'PACKAGING_NEEDED' | 'PACKAGING_NOT_PARCEL' | 'PACKAGING_OFF', facts: { readonly seq?: number; readonly status?: string; readonly reason?: string; readonly reasonIt?: string; readonly max?: number } = {}): CartonRefusal {
  switch (code) {
    case 'ON_HOLD':
      return { code, ...inWords(`This shipment is on hold (${facts.reason ?? 'a hold'}): nothing goes into its cartons, and it is not packed, until the hold is released.`, `Questa spedizione è ferma (${facts.reasonIt ?? 'c’è un fermo'}): niente entra nelle scatole e non si imballa finché il fermo resta.`) }
    case 'NOT_DRAFT':
      return { code, ...inWords(`The shipment is ${facts.status ?? 'not a draft'}: its cartons change only while it is a DRAFT (unpack it first).`, 'Questa spedizione non è più da imballare: per cambiare le scatole prima disimballala.') }
    case 'CARTON_CLOSED':
      return { code, ...inWords(`Carton ${facts.seq ?? ''} is closed: scan into an open carton, or take a garment out of it to open it again.`, `La scatola ${facts.seq ?? ''} è chiusa: scansiona in una scatola aperta, o togli un capo per riaprirla.`) }
    case 'CARTON_LABELLED':
      return { code, ...inWords(`Carton ${facts.seq ?? ''} has a carrier label: its contents stay until the label is voided.`, `La scatola ${facts.seq ?? ''} ha un’etichetta del corriere: il contenuto resta così finché l’etichetta non è annullata.`) }
    case 'TOO_MANY_CARTONS':
      return { code, ...inWords(`A shipment has at most ${facts.max ?? 99} cartons.`, `Una spedizione ha al massimo ${facts.max ?? 99} scatole.`) }
    case 'EMPTY_CARTON':
      return { code, ...inWords(`Carton ${facts.seq ?? ''} is empty: scan its garments first.`, `La scatola ${facts.seq ?? ''} è vuota: prima scansiona i suoi capi.`) }
    case 'CARD_NEEDED':
      return { code, ...inWords('This barcode names the product, not this garment: scan the card of its basket, or the label with its own number.', 'Questo codice a barre dice il prodotto, non questo capo: scansiona il cartellino del suo cesto, o l’etichetta con il suo numero.') }
    case 'PACKAGING_NEEDED':
      return { code, ...inWords('Choose what the carton is packed in: no default packaging fits these garments.', 'Scegli l’imballo della scatola: nessun imballo predefinito va bene per questi capi.') }
    case 'PACKAGING_NOT_PARCEL':
      return { code, ...inWords('A carton is packed in a carton, a box or a pallet of the shipment’s company, not in a polybag or a hanger.', 'Una scatola usa una scatola, una cassa o un pallet della società della spedizione, non una busta o una gruccia.') }
    case 'PACKAGING_OFF':
      return { code, ...inWords('That packaging is switched off: choose one in use.', 'Quell’imballo è spento: scegline uno in uso.') }
  }
}

/** Why the shipment refuses a garment of this cell before any line is chosen (a serial's state, a sample). */
function serialRefusal(piece: Extract<ScannedPiece, { kind: 'SERIAL' }>, cartonSeqOf: (parcelId: string) => number | null): CartonRefusal | null {
  if (piece.shipmentLineId !== null && !piece.onThisShipment) return { code: 'OTHER_SHIPMENT', ...inWords(`Serial ${piece.serial} is packed in another shipment.`, `La matricola ${piece.serial} è imballata in un’altra spedizione.`) }
  if (piece.shipmentLineId !== null && piece.parcelId !== null) return { code: 'ALREADY_PACKED', ...inWords(`Serial ${piece.serial} is in carton ${cartonSeqOf(piece.parcelId) ?? ''} already.`, `La matricola ${piece.serial} è già nella scatola ${cartonSeqOf(piece.parcelId) ?? ''}.`) }
  if (!piece.forOrder) return { code: 'NOT_FOR_ORDER', ...inWords(`Serial ${piece.serial} is a sample made for no order line: samples do not ship on an order's shipment.`, `La matricola ${piece.serial} è un campione senza riga d’ordine: un campione non parte con la spedizione di un ordine.`) }
  if (piece.status !== 'RELEASED') return { code: 'NOT_RELEASED', ...inWords(`Serial ${piece.serial} is ${piece.status}: only garments quality released are packed (QHS-073).`, unpackedInItalian(`La matricola ${piece.serial}`, piece.status)) }
  return null
}

/** The refusal of a garment of a style, colour and size this shipment does not carry (the most precise words). */
function notOnShipment(lines: readonly CartonLine[], garment: { readonly styleId: string; readonly styleCode: string; readonly colourwayId: string; readonly colourwayCode: string; readonly size: string }): CartonRefusal {
  if (!lines.some((line) => line.styleId === garment.styleId)) return { code: 'WRONG_STYLE', ...inWords(`Style ${garment.styleCode} is not on this shipment.`, `L’articolo ${garment.styleCode} non è in questa spedizione.`) }
  if (!lines.some((line) => line.styleId === garment.styleId && line.colourwayId === garment.colourwayId)) {
    return { code: 'WRONG_COLOUR', ...inWords(`${garment.styleCode} in ${garment.colourwayCode} is not on this shipment.`, `${garment.styleCode} in ${garment.colourwayCode} non è in questa spedizione.`) }
  }
  return { code: 'WRONG_SIZE', ...inWords(`${describe(garment)} is not on this shipment.`, `${describeInItalian(garment)} non è in questa spedizione.`) }
}

/** The cells of the shipment a scanned piece can be, or the refusal. */
export function cellsOfPiece(piece: ScannedPiece, lines: readonly CartonLine[], cartonSeqOf: (parcelId: string) => number | null): { readonly ok: true; readonly cellIds: readonly string[] } | { readonly ok: false; readonly refusal: CartonRefusal } {
  switch (piece.kind) {
    case 'SERIAL': {
      const refusal = serialRefusal(piece, cartonSeqOf)
      if (refusal) return { ok: false, refusal }
      if (!lines.some((line) => line.cellId === piece.cellId)) return { ok: false, refusal: notOnShipment(lines, piece) }
      return { ok: true, cellIds: [piece.cellId] }
    }
    case 'BASKET':
      if (!lines.some((line) => line.cellId === piece.cellId)) return { ok: false, refusal: notOnShipment(lines, piece) }
      return { ok: true, cellIds: [piece.cellId] }
    case 'SKU': {
      const matching = lines.filter((line) => line.styleId === piece.styleId && line.colourwayId === piece.colourwayId && line.size === piece.size)
      if (matching.length === 0) return { ok: false, refusal: notOnShipment(lines, piece) }
      if (matching.some((line) => line.serialTracked)) return refuse('SERIAL_NEEDED', `${piece.styleCode} is traced by serial: scan the garment's serial label.`, `${piece.styleCode} si segue per matricola: scansiona l’etichetta con la matricola del capo.`)
      return { ok: true, cellIds: [...new Set(matching.map((line) => line.cellId))] }
    }
    case 'BATCH': {
      const ofBatch = lines.filter((line) => line.workOrderId === piece.workOrderId)
      if (ofBatch.length === 0) return refuse('WRONG_BATCH', `Batch ${piece.code} is not on this shipment.`, `Il lotto ${piece.code} non è in questa spedizione.`)
      if (ofBatch.some((line) => line.serialTracked)) return refuse('SERIAL_NEEDED', `${ofBatch[0]!.styleCode} is traced by serial: scan the garment's serial label.`, `${ofBatch[0]!.styleCode} si segue per matricola: scansiona l’etichetta con la matricola del capo.`)
      if (piece.cellId !== null) {
        if (!ofBatch.some((line) => line.cellId === piece.cellId)) return refuse('WRONG_SIZE', `That colour and size is not of batch ${piece.code} on this shipment.`, `Questo colore e questa taglia non sono del lotto ${piece.code} in questa spedizione.`)
        return { ok: true, cellIds: [piece.cellId] }
      }
      const cells = [...new Set(ofBatch.map((line) => line.cellId))]
      const open = cells.filter((cellId) => ofBatch.filter((line) => line.cellId === cellId).reduce((left, line) => left + unscanned(line), 0) > 0)
      if (open.length > 1) {
        const choices = open.map((cellId) => ofBatch.find((line) => line.cellId === cellId)!).map((line) => `${line.colourwayCode} ${sizeShown(line.size)}`)
        return refuse('SIZE_NEEDED', `Batch ${piece.code} has ${choices.join(', ')} left on this shipment: choose the colour and size.`, `Del lotto ${piece.code} restano ${choices.join(', ')} in questa spedizione: scegli colore e taglia.`)
      }
      return { ok: true, cellIds: open.length === 1 ? open : cells }
    }
  }
}

/** Where a scanned garment goes: counted on the cell's line in the carton, or moved there from another line of the cell. */
export type Take =
  | { readonly kind: 'COUNT'; readonly lineId: string }
  /** A serial into its line's carton for a garment counted there without one (its contents stay). */
  | { readonly kind: 'ATTACH'; readonly lineId: string }
  /**
   * One garment of `fromLineId` into the carton: onto the cell's line there (`intoLineId`), or as a new line (null).
   * `whole`: the source is that one garment and nothing of it is counted: the line itself moves into the carton.
   */
  | { readonly kind: 'MOVE'; readonly fromLineId: string; readonly intoLineId: string | null; readonly whole: boolean }

/**
 * Where one garment of one of these cells goes in the carton (`serialLineId`: the line of this shipment the scanned serial
 * is already on, if any): a count on a cell's line in the carton first, else a move from another line of the same cell
 * (the loose line first). A line in a closed or labelled carton gives nothing. Refused EXTRA_PIECE when every garment of
 * the cells is scanned into a carton already (or, for a serial, every garment left has its serial already).
 */
export function takeInto(
  lines: readonly CartonLine[],
  cellIds: readonly string[],
  parcels: readonly CartonParcel[],
  cartonId: string,
  scan: { readonly serial: boolean; readonly serialLineId: string | null },
): { readonly ok: true; readonly take: Take } | { readonly ok: false; readonly refusal: CartonRefusal } {
  const parcelOf = (id: string | null) => (id === null ? null : (parcels.find((parcel) => parcel.id === id) ?? null))
  const movable = (line: CartonLine) => {
    const parcel = parcelOf(line.parcelId)
    return parcel === null || (!parcel.closed && !parcel.labelled)
  }
  const move = (from: CartonLine, target: CartonLine | undefined): Take => ({ kind: 'MOVE', fromLineId: from.id, intoLineId: target?.id ?? null, whole: target === undefined && from.quantity === 1 && from.scanned === 0 })
  const ofCell = (cellId: string) => lines.filter((line) => line.cellId === cellId)
  // A cell has one line in a carton (W1 joins a cell's garments in a parcel into one line).
  const targetOf = (cellId: string) => ofCell(cellId).find((line) => line.parcelId === cartonId)
  /** Garments counted in the line's carton without their serial there yet. */
  const counted = (line: CartonLine) => line.scanned - line.serialsInCarton
  const takes: Take[] = []
  if (scan.serialLineId !== null) {
    const own = lines.find((line) => line.id === scan.serialLineId)
    if (own && own.parcelId === cartonId && counted(own) > 0) takes.push({ kind: 'ATTACH', lineId: own.id })
    else if (own && unscanned(own) > 0) {
      if (own.parcelId === cartonId) takes.push({ kind: 'COUNT', lineId: own.id })
      else if (movable(own)) takes.push(move(own, targetOf(own.cellId)))
    }
  } else {
    for (const cellId of cellIds) {
      const target = targetOf(cellId)
      if (scan.serial && target && counted(target) > 0 && target.quantity - target.serialIds.length > 0) takes.push({ kind: 'ATTACH', lineId: target.id })
    }
    for (const cellId of cellIds) {
      const target = targetOf(cellId)
      if (target && unscanned(target) > 0 && (!scan.serial || target.quantity - target.serialIds.length > 0)) takes.push({ kind: 'COUNT', lineId: target.id })
    }
    for (const cellId of cellIds) {
      const target = targetOf(cellId)
      const from = ofCell(cellId)
        .filter((line) => line.id !== target?.id && unscanned(line) > 0 && movable(line) && (!scan.serial || line.quantity - 1 >= line.serialIds.length))
        .sort((a, b) => Number(a.parcelId !== null) - Number(b.parcelId !== null))[0]
      if (from) takes.push(move(from, target))
    }
  }
  const take = takes[0]
  if (take) return { ok: true, take }
  const cell = lines.filter((line) => cellIds.includes(line.cellId))
  const total = cell.reduce((sum, line) => sum + line.quantity, 0)
  return refuse('EXTRA_PIECE', `All ${total} of ${describe(cell[0]!)} on this shipment are in cartons already: this one is an extra piece.`, `Tutti i ${total} capi di ${describeInItalian(cell[0]!)} di questa spedizione sono già nelle scatole: questo è in più.`)
}

/** What one scan of a basket's card puts into the carton, or why nothing goes in. */
export interface BasketFacts {
  /** The basket as the floor names it. */
  readonly code: string
  readonly quantity: number
  /** Its garments quality released (a check of the whole lot released them all). */
  readonly released: number
  /** Of its garments, those in this carton and in other cartons that are still going. */
  readonly here: number
  readonly elsewhere: number
  /** Garments of its cell the shipment still has in no carton. */
  readonly wanted: number
}

/** All garments of the basket that are free, but never more than the shipment still needs of them. */
export function basketTake(basket: BasketFacts): { readonly ok: true; readonly quantity: number } | { readonly ok: false; readonly refusal: CartonRefusal } {
  if (basket.here > 0) return refuse('BASKET_IN_CARTON', `Basket ${basket.code} is in this carton already.`, `Il cesto ${basket.code} è già in questa scatola.`)
  if (basket.released === 0) return refuse('NOT_RELEASED', `Basket ${basket.code} is not released: only garments quality released are packed (QHS-073).`, `Il cesto ${basket.code} non è rilasciato: si imballano solo i capi rilasciati dalla qualità.`)
  const free = Math.min(basket.quantity, basket.released) - basket.elsewhere
  if (free <= 0) return refuse('BASKET_ELSEWHERE', `Basket ${basket.code} lies in another carton already.`, `Il cesto ${basket.code} è già in un’altra scatola.`)
  if (basket.wanted <= 0) return refuse('EXTRA_PIECE', `Every garment like the one in basket ${basket.code} is in a carton of this shipment already: this one is an extra piece.`, `Tutti i capi come quelli del cesto ${basket.code} sono già nelle scatole di questa spedizione: questo è in più.`)
  return { ok: true, quantity: Math.min(free, basket.wanted) }
}

/** Taking one garment out of a carton: its line there, and the cell's loose line it joins (null: it becomes one). */
export interface TakeOut {
  readonly lineId: string
  readonly intoLineId: string | null
  /** The line is that one garment: it moves out whole (no loose line to join). */
  readonly whole: boolean
}

/** Where a garment of one of these cells taken out of the carton goes (`serialLineId`: the scanned serial's line, if any). */
export function takeOutOf(
  lines: readonly CartonLine[],
  cellIds: readonly string[],
  cartonId: string,
  scan: { readonly serialLineId: string | null; readonly serialParcelId: string | null },
  label: string,
): { readonly ok: true; readonly out: TakeOut } | { readonly ok: false; readonly refusal: CartonRefusal } {
  const inCarton = lines.find((line) => cellIds.includes(line.cellId) && line.parcelId === cartonId && line.scanned > 0 && (scan.serialLineId === null || line.id === scan.serialLineId))
  if (!inCarton || (scan.serialLineId !== null && scan.serialParcelId !== cartonId)) return refuse('NOT_IN_CARTON', `${label} is not in this carton.`, `${label} non è in questa scatola.`)
  const loose = lines.find((line) => line.cellId === inCarton.cellId && line.parcelId === null)
  return { ok: true, out: { lineId: inCarton.id, intoLineId: loose?.id ?? null, whole: loose === undefined && inCarton.quantity === 1 } }
}

// ---- the size grid, the cartons' numbers and what packing still needs ----------------------------------------------

export interface GridSize {
  readonly size: string
  readonly cellIds: readonly string[]
  /** Garments of this colour and size on the shipment. */
  readonly ordered: number
  /** Of them, scanned into a carton. */
  readonly packed: number
}

export interface GridRow {
  readonly styleId: string
  readonly colourwayId: string
  readonly serialTracked: boolean
  readonly sizes: readonly GridSize[]
}

/** The size grid, ordered against packed, per style and colour (rows and sizes in the lines' order). */
export function sizeGrid(lines: readonly CartonLine[]): GridRow[] {
  const rows: { styleId: string; colourwayId: string; serialTracked: boolean; sizes: { size: string; cellIds: string[]; ordered: number; packed: number }[] }[] = []
  for (const line of lines) {
    let row = rows.find((entry) => entry.styleId === line.styleId && entry.colourwayId === line.colourwayId)
    if (!row) rows.push((row = { styleId: line.styleId, colourwayId: line.colourwayId, serialTracked: line.serialTracked, sizes: [] }))
    let size = row.sizes.find((entry) => entry.size === line.size)
    if (!size) row.sizes.push((size = { size: line.size, cellIds: [], ordered: 0, packed: 0 }))
    if (!size.cellIds.includes(line.cellId)) size.cellIds.push(line.cellId)
    size.ordered += line.quantity
    size.packed += line.scanned
  }
  return rows
}

/** A parcel's printed number and marks. */
export interface NumberedParcel {
  readonly id: string
  readonly seq: number
  readonly cartonNumber: number | null
  readonly cartonCount: number | null
  readonly marksPrinted: boolean
  /** The count its printed label says; null (or left out): it says none, so more boxes leave the label true. */
  readonly labelCount?: number | null
}

/**
 * The closed cartons whose "n of N" no longer matches their place and the shipment's carton count (a carton added or
 * removed since): their new numbers, and whether the label on them stays true (else it is to be printed again).
 */
export function renumbered(parcels: readonly NumberedParcel[]): { readonly id: string; readonly cartonNumber: number; readonly cartonCount: number; readonly labelStays: boolean }[] {
  const count = parcels.length
  return parcels.filter((parcel) => parcel.cartonNumber !== null && (parcel.cartonNumber !== parcel.seq || parcel.cartonCount !== count)).map((parcel) => ({ id: parcel.id, cartonNumber: parcel.seq, cartonCount: count, labelStays: labelStays(parcel, count) }))
}

/** A label printed for this place, when the shipment has `count` boxes: true as long as it says this count, or none. */
export const labelStays = (parcel: NumberedParcel, count: number): boolean => parcel.cartonNumber === parcel.seq && (parcel.labelCount == null || parcel.labelCount === count)

/** The carton's marks say what it is now: closed, its number its place, the count they say (if any) the shipment's, printed since. */
export const marksCurrent = (parcel: NumberedParcel, count: number): boolean => parcel.cartonNumber !== null && parcel.marksPrinted && parcel.cartonCount === count && labelStays(parcel, count)

/**
 * A box closed while pieces of the shipment still wait for another box: its label says "Box 1" and no count, because nobody knows it yet.
 * The label of the last box says it ("Box 3 of 3"), and nothing is printed twice.
 */
export const countKnown = (lines: readonly CartonLine[], parcels: readonly (NumberedParcel & { readonly hasContents: boolean })[], status: ShipmentStatus): boolean =>
  status !== 'DRAFT' || (lines.every((line) => unscanned(line) === 0) && parcels.every((parcel) => !parcel.hasContents || parcel.cartonNumber !== null))

/**
 * The box's printed label says what the box is now. A box without a number (the office's, in a DRAFT) is labelled with its place and
 * the count of that moment: whatever changes them, or anything else its label shows, clears its mark (modules/shipping/cartons/store).
 */
export const labelCurrent = (parcel: NumberedParcel, count: number): boolean => (parcel.cartonNumber === null ? parcel.marksPrinted : marksCurrent(parcel, count))

/**
 * Whether a box's label prints now. A closed (numbered) box always. A box the office packed was never closed at the bench, so it has no
 * number: it prints under its place and the shipment's count once the shipment is packed; in a DRAFT the office prints it as long as
 * the bench has scanned nothing into it (then the bench closes it first).
 */
export const labelPrintable = (
  parcel: { readonly cartonNumber: number | null; /** Garments placed in it. */ readonly garments: number; /** Of them, scanned at the bench. */ readonly scanned: number },
  asked: { readonly status: ShipmentStatus; readonly office: boolean },
): boolean => parcel.cartonNumber !== null || (parcel.garments > 0 && (asked.status !== 'DRAFT' || (asked.office && parcel.scanned === 0)))

/** What the bench still has to do before the shipment is packed, as codes the screens word (empty: nothing); no numbered box's label once the goods left. */
export const BENCH_PROBLEMS = ['NOT_SCANNED', 'SERIALS_NOT_IN_CARTONS', 'CARTON_OPEN', 'MARKS_NOT_PRINTED'] as const
export type BenchProblem = (typeof BENCH_PROBLEMS)[number]

export function benchProblems(lines: readonly CartonLine[], parcels: readonly (NumberedParcel & { readonly hasContents: boolean })[], status: ShipmentStatus): BenchProblem[] {
  const problems: BenchProblem[] = []
  if (lines.some((line) => unscanned(line) > 0)) problems.push('NOT_SCANNED')
  // The move to PACKED wants each serial of a line with carton contents in its carton.
  if (lines.some((line) => line.scanned > 0 && line.serialIds.length > line.serialsInCarton)) problems.push('SERIALS_NOT_IN_CARTONS')
  if (parcels.some((parcel) => parcel.hasContents && parcel.cartonNumber === null)) problems.push('CARTON_OPEN')
  if ((status === 'DRAFT' || status === 'PACKED') && parcels.some((parcel) => parcel.cartonNumber !== null && !marksCurrent(parcel, parcels.length))) problems.push('MARKS_NOT_PRINTED')
  return problems
}

/** The carton a scan goes into when none is named: the last open one without a label, or none (a new one is made). */
export function openCarton(parcels: readonly CartonParcel[]): CartonParcel | null {
  return [...parcels].sort((a, b) => b.seq - a.seq).find((parcel) => !parcel.closed && !parcel.labelled) ?? null
}

/**
 * owr-ov-d (BLOCKS D27): "Pack anyway, the customer needs no marks" — the cartons' "n of N" no longer each a different n of the
 * shipment's N (a carton added or removed since they were numbered; the …_order_shipments_guards packing check counts the same):
 * a WARNING passed with a reason. What the cartons hold (each line, each serial in its carton) stays a stop.
 */
export const PACK_MARKS_NOT_CURRENT = 'PACK_MARKS_NOT_CURRENT'

export function marksCheck(parcels: readonly { readonly cartonNumber: number | null; readonly cartonCount: number | null }[]): { readonly code: string; readonly words: string; readonly said: { readonly en: string; readonly it: string }; readonly overridable: true } | null {
  const numbered = parcels.filter((parcel) => parcel.cartonNumber !== null)
  const numbers = new Set(numbered.map((parcel) => parcel.cartonNumber)).size
  const miscounted = parcels.filter((parcel) => parcel.cartonCount !== null && parcel.cartonCount !== parcels.length).length
  if (numbers === numbered.length && miscounted === 0) return null
  return {
    code: PACK_MARKS_NOT_CURRENT,
    words: `The carton marks are not current: their "n of N" no longer matches the shipment's ${parcels.length} carton(s). Reprint the marks, or pack anyway when the customer needs no marks.`,
    said: { en: `The carton marks are not current: their "n of N" no longer matches the shipment's ${parcels.length} carton(s). Reprint the marks, or pack anyway when the customer needs no marks.`, it: `I segni sui cartoni non sono più giusti: il loro «n di N» non corrisponde più ai ${parcels.length} cartoni della spedizione. Ristampali, oppure imballa comunque se al cliente non servono.` },
    overridable: true,
  }
}
