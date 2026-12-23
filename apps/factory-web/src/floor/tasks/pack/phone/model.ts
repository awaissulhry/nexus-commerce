import type { QueueItem } from '../../../queue/model'
import type { TaskProblem } from '../../shared/task-api'
import type { Bench, BenchPackaging } from '../carton/api'
import { basketNameOf } from '../../../basket/model'
import { basketRefOf } from '../../../../lib/production/basket-name'
import type { Box, Boxes, BoxPage, BoxRow, JobStatus, Package, PackageLine, PackagePiece, Person, TypedSize } from './api'

/**
 * Packing on the phone, as rules without fetching or React (the container asks, these decide, the tests hold them):
 *
 *   the rows     one for each kind of piece: how many lie in a box, which baskets to look for, what is still kept on the phone
 *   the foot     what the big button says and whether it can be pressed
 *   the weight   what the server takes of the number typed, which box size is picked, whether the box carries it
 *   a wrong one  the words and what to do, by the server's code
 */

export interface PieceRow {
  readonly cellId: string
  readonly name: string
  readonly colour: string
  readonly size: string | null
  readonly quantity: number
  readonly packed: number
  /** Scanned with no network: kept on the phone, on its way. */
  readonly saved: number
  readonly picture: Box['contents'][number]['picture']
  /** Baskets in a box (with its number), then baskets still to find. */
  readonly inside: readonly { readonly code: string; readonly box: number }[]
  readonly find: readonly string[]
  /** What goes in with a press on the list, without a scan: a basket whose card nobody can read here, or a piece that has no card (`cellId`). */
  readonly put: readonly { readonly code: string; readonly quantity: number; readonly cellId: string | null }[]
  /** Each garment has a label of its own: only its scan says which one lies in the box. */
  readonly ownLabel: boolean
  readonly done: boolean
}

export const CARTON_SCAN = 'shipping.carton.scan'

/** The scans of this shipment that still wait on the phone, the oldest first. */
export const keptScans = (items: readonly QueueItem[], shipmentId: string): QueueItem[] => items.filter((item) => item.kind === CARTON_SCAN && item.payload.shipmentId === shipmentId && item.recordedAt === null && item.refusal === null)

/** Kept scans of this shipment the office refused when they arrived: the page says why, as for a scan of now. */
export const refusedScans = (items: readonly QueueItem[], shipmentId: string): QueueItem[] => items.filter((item) => item.kind === CARTON_SCAN && item.payload.shipmentId === shipmentId && item.state === 'refused')

const upper = (code: unknown): string => String(code ?? '').trim().toUpperCase()
/** What a person may type for a basket: its card's code, its name ("B-0001J2"), its number alone. */
const names = (code: string): readonly string[] => [upper(code), upper(basketNameOf(code)), upper(basketRefOf(code))]

export function pieceRows(box: Pick<Box, 'contents' | 'baskets' | 'noCard'>, kept: readonly QueueItem[] = [], grid: Bench['grid'] = []): PieceRow[] {
  const codes = kept.map((item) => upper(item.payload.code))
  return box.contents.map((piece) => {
    const ownLabel = grid.some((row) => row.serialTracked && row.sizes.some((size) => size.cellIds.includes(piece.cellId)))
    const own = box.baskets.filter((basket) => basket.cellId === piece.cellId)
    const waiting = own.filter((basket) => basket.box === null)
    const saved = Math.min(
      piece.quantity - piece.packed,
      waiting.filter((basket) => names(basket.code).some((name) => codes.includes(name))).reduce((sum, basket) => sum + basket.quantity, 0),
    )
    const open = piece.quantity - piece.packed - saved
    const isKept = (code: string) => names(code).some((name) => codes.includes(name))
    const put =
      ownLabel || open <= 0
        ? []
        : [
            ...waiting.filter((basket) => !isKept(basket.code)).map((basket) => ({ code: basket.code, quantity: Math.min(open, basket.quantity), cellId: null })),
            ...box.noCard.filter((entry) => entry.cellId === piece.cellId).map((entry) => ({ code: entry.code, quantity: 1, cellId: entry.cellId })),
          ]
    return {
      cellId: piece.cellId,
      name: piece.name,
      colour: piece.colour,
      size: piece.size,
      quantity: piece.quantity,
      packed: piece.packed,
      saved,
      picture: piece.picture,
      inside: own.flatMap((basket) => (basket.box === null ? [] : [{ code: basket.code, box: basket.box }])),
      find: waiting.map((basket) => basket.code),
      put,
      ownLabel,
      done: piece.packed + saved >= piece.quantity,
    }
  })
}

/** The box on the screen: the one the packer picked while it is open, else the one the server names. Every scan and every "Take out" names it. */
export const openBoxOf = (bench: Pick<Bench, 'cartons' | 'openCartonId'>, picked: string | null = null) =>
  bench.cartons.find((carton) => carton.id === picked && !carton.closed) ?? bench.cartons.find((carton) => carton.id === bench.openCartonId) ?? null
/** The boxes that are open, when there is more than one (box 1 opened again while box 2 is begun): the packer says which one the pieces go into. */
export const openBoxes = (bench: Pick<Bench, 'cartons'>) => {
  const open = bench.cartons.filter((carton) => !carton.closed && !carton.labelled).sort((a, b) => a.seq - b.seq)
  return open.length > 1 ? open : []
}
/** The press "Close and print" did what it was for, whatever its answer: its box is closed, or is no box any more. */
export const pressIsOver = (boxId: string | null, bench: Pick<Bench, 'cartons'>): boolean => boxId !== null && !bench.cartons.some((carton) => carton.id === boxId && !carton.closed)
/** The box a press was for, once it is closed; null: it is open, or it is no box any more. */
export const closedBoxOf = (boxId: string, bench: Pick<Bench, 'cartons'>) => bench.cartons.find((carton) => carton.id === boxId && carton.closed) ?? null
/** The box was closed with another weight than the one typed last: an earlier press went through, and its answer was lost. */
export const otherWeight = (carton: { readonly grossWeightKg: string | null }, typedKg: string | null): boolean => typedKg !== null && carton.grossWeightKg !== null && Number(carton.grossWeightKg) !== Number(typedKg)
/** The boxes that are closed, the newest first. */
export const closedBoxes = (bench: Pick<Bench, 'cartons'>) => [...bench.cartons].filter((carton) => carton.closed && carton.garments > 0).sort((a, b) => b.seq - a.seq)

export interface Progress {
  readonly pieces: number
  readonly packed: number
  readonly waits: number
  /** One bar for each piece, or a share of ten for many. */
  readonly bars: readonly ('in' | 'out' | 'waits')[]
}

const MOST_BARS = 12
export function progressOf(row: Pick<BoxRow, 'pieces' | 'packed' | 'waits'>, saved = 0): Progress {
  const waits = row.waits?.quantity ?? 0
  const packed = Math.min(row.pieces, row.packed + saved)
  const total = row.pieces + waits
  const bars = Math.min(MOST_BARS, Math.max(1, total))
  const inside = total === 0 ? 0 : packed === row.pieces && waits === 0 ? bars : Math.floor((packed / total) * bars)
  const waiting = total === 0 || waits === 0 ? 0 : Math.max(1, Math.round((waits / total) * bars))
  return { pieces: row.pieces, packed, waits, bars: Array.from({ length: bars }, (_, index) => (index < inside ? 'in' : index >= bars - waiting ? 'waits' : 'out')) }
}

export type Stage = 'taken' | 'hold' | 'pack' | 'full' | 'waiting' | 'packed' | 'gone'

/** The first boxes that wait to be packed, for a first page; null: none waits. */
export function firstBoxes(boxes: Boxes | null): Boxes | null {
  return boxes !== null && boxes.waiting > 0 ? { ...boxes, toPack: boxes.toPack.slice(0, 3) } : null
}

/** What the weight window says of the box it closes: its pieces with the scans still kept for it, and whether the whole order lies in this one box. */
export function boxNow(page: BoxPage, openBox: Pick<BoxPage['bench']['cartons'][number], 'id' | 'garments'> | null, kept: readonly QueueItem[]): { readonly pieces: number; readonly all: boolean } {
  if (!openBox) return { pieces: 0, all: false }
  const mine = kept.filter((item) => item.payload.parcelId === undefined || item.payload.parcelId === openBox.id)
  const pieces = openBox.garments + pieceRows(page.box, mine).reduce((sum, row) => sum + row.saved, 0)
  return { pieces, all: pieces >= page.box.pieces }
}

/**
 * Where the packer is with this box. `full`: every piece is in, the open box asks its weight. `waiting`: what is here is in, a piece that
 * is not ready joins later: the box stays open. A shipment marked packed (or closed whole) shows its labels.
 */
export function stageOf(page: BoxPage, saved = 0): Stage {
  const { box, bench } = page
  if (box.status !== 'DRAFT' && box.status !== 'PACKED') return 'gone'
  if (box.status === 'PACKED') return 'packed'
  if (box.packer && !box.packer.mine) return 'taken'
  if (box.hold) return 'hold'
  const open = openBoxOf(bench)
  if (box.packed + saved < box.pieces) return 'pack'
  if (open && open.garments > 0) return box.waits ? 'waiting' : 'full'
  return box.waits ? 'waiting' : 'packed'
}

// ---- the weight --------------------------------------------------------------------------------------------------------------------

/** The weight the server takes ("6.2"), or null while nothing true is typed. */
export const weightKg = (value: number | null): string | null => (value !== null && Number.isFinite(value) && value > 0 ? String(Math.round(value * 100) / 100) : null)

const volume = (type: BenchPackaging): number => [type.innerLengthCm, type.innerWidthCm, type.innerHeightCm].reduce((all, side) => all * (side === null ? 1000 : Number.parseFloat(side)), 1)

export interface SizeChoice {
  readonly shown: readonly BenchPackaging[]
  readonly more: readonly BenchPackaging[]
  readonly pickedId: string | null
}

/** Three box sizes from small to large around the one that fits, the rest behind "Other". Pallets come last. */
export function boxSizes(types: readonly BenchPackaging[], suggestedId: string | null, pickedId: string | null): SizeChoice {
  const sorted = [...types].filter((type) => type.kind === 'CARTON' || type.kind === 'BOX' || type.kind === 'PALLET').sort((a, b) => Number(a.kind === 'PALLET') - Number(b.kind === 'PALLET') || volume(a) - volume(b))
  const picked = pickedId ?? suggestedId ?? (sorted.length === 1 ? sorted[0]!.id : null)
  const at = Math.max(0, sorted.findIndex((type) => type.id === picked))
  const from = Math.max(0, Math.min(at - 1, sorted.length - 3))
  const shown = sorted.slice(from, from + 3)
  return { shown, more: sorted.filter((type) => !shown.includes(type)), pickedId: sorted.some((type) => type.id === picked) ? picked : null }
}

// ---- a box that is none of the types --------------------------------------------------------------------------------------------------

export const SIDES = ['lengthCm', 'widthCm', 'heightCm'] as const
export type Side = (typeof SIDES)[number]
export type Sides = Readonly<Record<Side, number | null>>
export const NO_SIDES: Sides = { lengthCm: null, widthCm: null, heightCm: null }

/** The size typed: all three sides (`size`), none (`empty`), or some of them (neither: it is not whole yet). */
export function typedSize(sides: Sides): { readonly size: TypedSize | null; readonly empty: boolean } {
  const values = SIDES.map((side) => sides[side])
  if (values.every((value) => value === null)) return { size: null, empty: true }
  const [lengthCm, widthCm, heightCm] = values.map((value) => (value !== null && Number.isFinite(value) && value > 0 ? String(Math.round(value * 10) / 10) : null))
  return { size: lengthCm && widthCm && heightCm ? { lengthCm, widthCm, heightCm } : null, empty: false }
}

/** "40 × 30 × 20": digits only, the same in every language. */
export const sizeText = (size: TypedSize, comma = false): string => SIDES.map((side) => String(Number(size[side])).replace('.', comma ? ',' : '.')).join(' × ')

/**
 * What "Close and print" says about the box: one of the types, a size typed for an earlier box, or its own size. A company with no box types
 * may leave the size out: the box closes with its weight alone.
 */
export type BoxPick = { readonly kind: 'type'; readonly id: string } | { readonly kind: 'before'; readonly at: number } | { readonly kind: 'own' }
export function pickOf(picked: BoxPick | null, types: SizeChoice, before: readonly TypedSize[]): BoxPick | null {
  if (picked) return picked
  if (types.pickedId) return { kind: 'type', id: types.pickedId }
  if (types.shown.length > 0) return null
  return before.length > 0 ? { kind: 'before', at: 0 } : { kind: 'own' }
}

export function tooHeavy(kg: string | null, type: BenchPackaging | undefined): string | null {
  const most = type?.maxWeightKg ? Number.parseFloat(type.maxWeightKg) : null
  return kg !== null && most !== null && Number.parseFloat(kg) > most ? String(most) : null
}

// ---- a scan that does not go in ----------------------------------------------------------------------------------------------------

/** The codes with words of their own on the phone; any other reads as "Not for this box. Put it back." */
export const WRONG_CODES = ['BASKET_IN_CARTON', 'BASKET_ELSEWHERE', 'NOT_RELEASED', 'BEYOND_RELEASE', 'UNKNOWN_CODE', 'EXTRA_PIECE', 'SERIAL_NEEDED', 'SIZE_NEEDED', 'QUALITY_HOLD', 'ON_HOLD', 'OTHER_SHIPMENT', 'ALREADY_PACKED', 'NOT_DRAFT', 'CARTON_LABELLED', 'CARD_NEEDED', 'CARTON_CLOSED'] as const
export type WrongCode = (typeof WRONG_CODES)[number] | 'other' | 'offline' | 'unavailable'

/** Not wrong at all: the piece is in, the packer goes on. */
export const HARMLESS: readonly WrongCode[] = ['BASKET_IN_CARTON', 'ALREADY_PACKED']

export const wrongOfCode = (code: string): WrongCode => ((WRONG_CODES as readonly string[]).includes(code) ? (code as WrongCode) : 'other')
export function wrongOf(problem: TaskProblem): WrongCode {
  if (problem.kind === 'refused') return wrongOfCode(problem.code)
  if (problem.kind === 'offline') return 'offline'
  return problem.kind === 'conflict' || problem.kind === 'notFound' || problem.kind === 'invalid' ? 'other' : 'unavailable'
}

// ---- the package -------------------------------------------------------------------------------------------------------------------

export interface PackageRow {
  readonly line: PackageLine
  /** `other`: something can go instead of it now; `waits`: agreed until a day; `asked`: a proposal is on its way. */
  readonly kind: 'waits' | 'other'
}

/** The lines of the package the page says something about: what waits, and what could be another piece. */
export const packageRows = (pack: Package | null): PackageRow[] =>
  (pack?.lines ?? []).flatMap((line): PackageRow[] => (line.waits > 0 ? [{ line, kind: 'waits' }] : line.other ? [{ line, kind: 'other' }] : []))

/** The line of the package a kind of piece of the box belongs to. */
export const lineOfPiece = (pack: Package | null, piece: Pick<PieceRow, 'name' | 'colour' | 'size'>): PackageLine | null =>
  pack?.lines.find((line) => line.other !== null && [line.piece, ...line.sends.map((send) => send.piece)].some((own) => own.name === piece.name && own.colour === piece.colour && own.size === piece.size)) ?? null

export const pieceRef = (piece: PackagePiece) => ({ salesOrderLineId: piece.salesOrderLineId, size: piece.sizeKey })

// ---- small things ------------------------------------------------------------------------------------------------------------------

/** "Quinn", or the office when nobody (or nobody by name) can do it. */
export const nameOf = (person: Person | null): string | null => person?.name ?? null
export const samePerson = (a: Person | null, b: Person | null): boolean => a !== null && b !== null && a.name === b.name && a.others === 0 && b.others === 0

/** `slow`: it waits at the printer (off, or nobody serves it); `sent`: the printer has it and says no more; `old`: the box, its address or its
 * label changed since; `madePdf`: no printer says anything of a PDF: only who stands at the box knows. */
export type LabelState = 'printing' | 'slow' | 'sent' | 'printed' | 'madePdf' | 'old' | 'failed'
/** A label comes out in a few seconds; after this the page says what to look at. */
export const LABEL_COMES_MS = 20_000
export function labelState(input: { readonly current: boolean; readonly job: JobStatus | 'PDF' | null; readonly problem: boolean; /** How long the job is on its way. */ readonly ms?: number; /** A label of it was printed at some time. */ readonly before?: boolean }): LabelState {
  if (input.problem || input.job === 'FAILED') return 'failed'
  if (input.job === 'QUEUED' || input.job === 'SENT') return (input.ms ?? 0) < LABEL_COMES_MS ? 'printing' : input.job === 'QUEUED' ? 'slow' : 'sent'
  if (input.job === 'PRINTED') return 'printed'
  // A good label without a print job was made as a PDF.
  return input.job === 'PDF' || input.current ? 'madePdf' : input.before ? 'old' : 'failed'
}

/**
 * An older label of the box may still come out: how the person knows it. By its turn only when the good one is on its way or printed at the same
 * printer (`first`); when the good one did not print, or nobody printed it yet, the only one that comes out is the old one.
 */
export const oldLabelSays = (label: LabelState, first: boolean): 'done.twoPdf' | 'done.two' | 'done.oldComes' => (label === 'madePdf' ? 'done.twoPdf' : first && label !== 'failed' && label !== 'old' ? 'done.two' : 'done.oldComes')

/** Why a label did not print, by the server's code: the words are the phone's. */
export const LABEL_PROBLEMS = ['validation_failed', 'invalid_state', 'forbidden', 'conflict'] as const
export const labelProblemOf = (code: string | null): (typeof LABEL_PROBLEMS)[number] | 'other' => ((LABEL_PROBLEMS as readonly (string | null)[]).includes(code) ? (code as (typeof LABEL_PROBLEMS)[number]) : 'other')

export type DayWord = 'today' | 'late' | 'day' | 'none'
export const dayWord = (day: string | null, today: string): DayWord => (day === null ? 'none' : day === today ? 'today' : day < today ? 'late' : 'day')

/** The next box after this one: the first in the list that somebody can pack now. */
export const nextBox = (boxes: readonly BoxRow[], after: string): BoxRow | null => boxes.find((row) => row.shipmentId !== after && row.hold === null && (row.packer === null || row.packer.mine) && row.packed < row.pieces) ?? null
