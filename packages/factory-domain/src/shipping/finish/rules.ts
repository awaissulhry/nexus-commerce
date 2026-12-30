import { said, inWords, type Issue } from '../../core/errors'
import type { PackLine, ShipmentStatus } from '../shipments'

/**
 * The one press that ends the packing (apps/factory-api modules/shipping/finish): the pieces lie in their boxes with a weight, who brings
 * them is said, the shipment is PACKED, its delivery note has its number and the box labels print. All of it in one command, or nothing.
 * The office presses it in the window "Pack…"; the packing bench with the last box. Pure.
 *
 *   boxes      what the person says of each box: what is in it, or nothing. One box takes every piece by itself. Of several, a box
 *              that is said takes what is said, a box that has pieces already keeps them, and what is left goes into the ONE box that
 *              has nothing yet; with no such box, or with two, the press says how many pieces lie in no box
 *   serials    a garment with a number of its own is recorded by that number. When only so many are released as go, there is no choice
 *              and the app writes them by itself; else the person says which
 *   note       the delivery note is the office's (a number of the company's series, for ever). A bench without that right ends the
 *              packing all the same, and the answer says that the office makes the paper
 *   way back   until the goods leave: the note is annulled (its number stays used), a courier label is voided, the boxes are open again;
 *              a shipment this press made goes too, so the pieces are ready to send as before
 */

/** Who brings it: a courier (its number typed now or later), our own driver, or the customer fetches it. */
export const FINISH_TRANSPORTS = ['COURIER', 'OUR_DRIVER', 'THEY_COLLECT'] as const
export type FinishTransport = (typeof FINISH_TRANSPORTS)[number]

/** Why the press stops (409, the issue path `refusal/<CODE>`; the pages have their own words). */
export const FINISH_REFUSALS = ['NOT_IN_A_BOX', 'TOO_MANY', 'EMPTY_BOX', 'SERIALS_NEEDED', 'WEIGHT_NEEDED', 'PACKED_ALREADY', 'LEFT', 'PACKED_BY_OTHER', 'NOTHING_TO_TAKE_BACK', 'NOTE_RIGHT', 'LABEL_RIGHT', 'NOTHING_TO_DO', 'INVOICED', 'NOTE_NOT_READY', 'PHONE_BEGAN'] as const
export type FinishRefusalCode = (typeof FINISH_REFUSALS)[number]
export const finishRefusalPath = (code: FinishRefusalCode): string => `refusal/${code}`

/** What became of the delivery note: made now · made before · the office makes it · none travels (an invoice does, or none is needed). */
export const FINISH_NOTES = ['MADE', 'THERE', 'OFFICE', 'NOT_NEEDED'] as const
export type FinishNote = (typeof FINISH_NOTES)[number]

export const FINISH_LIMITS = Object.freeze({ boxes: 50, cells: 500, serials: 500, reasonMax: 300, courier: 100, number: 100 })

/** A kind of piece on the shipment (a work order cell), over all its lines. */
export interface FinishPiece {
  readonly cellId: string
  /** As the person knows it: "Jacket black L". */
  readonly label: string
  readonly quantity: number
}

export interface FinishBox {
  /** What the person says is in it; not said: what lies in it now, or what is left. */
  readonly said?: ReadonlyMap<string, number> | undefined
  /** What lies in it now. */
  readonly now: ReadonlyMap<string, number>
}

/** The phone counts a box piece by piece: one it has begun is finished there, or emptied there. The office can not say the rest of it. */
export const phoneBeganWords = (boxes: readonly { readonly seq: number; readonly scanned: number; readonly pieces: number }[]): { readonly en: string; readonly it: string } => ({
  en: `The phone has begun ${boxes.map((box) => `box ${box.seq}: ${box.scanned} of ${box.pieces} scanned`).join(', ')}. Finish it on the phone, or empty the box there.`,
  it: `Il telefono ha iniziato ${boxes.map((box) => `la scatola ${box.seq}: ${box.scanned} di ${box.pieces} letti`).join(', ')}. ${boxes.length === 1 ? 'Finiscila sul telefono, o svuotala lì.' : 'Finiscile sul telefono, o svuotale lì.'}`,
})

const sumOf = (contents: ReadonlyMap<string, number>): number => [...contents.values()].reduce((sum, quantity) => sum + quantity, 0)
const pieces = (count: number): string => `${count} ${count === 1 ? 'piece' : 'pieces'}`

export type BoxPlan = { readonly ok: true; readonly boxes: ReadonlyMap<string, number>[] } | { readonly ok: false; readonly problems: readonly (Issue & { readonly code: FinishRefusalCode })[] }

/** What lies in each box after the press (see the file's comment). */
export function planBoxes(all: readonly FinishPiece[], boxes: readonly FinishBox[]): BoxPlan {
  const problem = (code: FinishRefusalCode, message: string) => ({ code, path: finishRefusalPath(code), message })
  const labelOf = new Map(all.map((piece) => [piece.cellId, piece.label]))
  const left = new Map(all.map((piece) => [piece.cellId, piece.quantity]))
  const problems: (Issue & { code: FinishRefusalCode })[] = []
  const single = boxes.length === 1 && boxes[0]!.said === undefined
  const planned = boxes.map((box) => {
    const wanted = single ? new Map<string, number>() : new Map(box.said ?? box.now)
    for (const [cellId, quantity] of wanted) {
      if (quantity <= 0) wanted.delete(cellId)
      else left.set(cellId, (left.get(cellId) ?? 0) - quantity)
    }
    return wanted
  })
  for (const [cellId, quantity] of left) {
    if (quantity < 0) problems.push(problem('TOO_MANY', `The boxes hold ${pieces(-quantity)} of ${labelOf.get(cellId) ?? 'a kind'} more than the shipment.`))
  }
  if (problems.length > 0) return { ok: false, problems }
  const rest = new Map([...left].filter(([, quantity]) => quantity > 0))
  if (rest.size > 0) {
    const empty = boxes.flatMap((box, index) => (box.said === undefined && planned[index]!.size === 0 ? [index] : []))
    if (empty.length !== 1) {
      const what = [...rest].map(([cellId, quantity]) => `${quantity} × ${labelOf.get(cellId) ?? ''}`.trim()).join(', ')
      return { ok: false, problems: [problem('NOT_IN_A_BOX', `${pieces(sumOf(rest))} ${sumOf(rest) === 1 ? 'is' : 'are'} in no box yet (${what}).`)] }
    }
    planned[empty[0]!] = rest
  }
  planned.forEach((contents, index) => {
    if (contents.size === 0) problems.push(problem('EMPTY_BOX', said(`Box ${index + 1} is empty: put something in it, or take it away.`, `La scatola ${index + 1} è vuota: mettici qualcosa, oppure toglila.`)))
  })
  return problems.length > 0 ? { ok: false, problems } : { ok: true, boxes: planned }
}

/** Garments with a number of their own that still have none on this shipment, and the released ones that may go. */
export interface SerialNeed {
  readonly lineId: string
  readonly cellId: string
  readonly label: string
  readonly missing: number
  readonly free: readonly string[]
}

/** What a garment with a number of its own still needs of the lines. `free`: the released, unpacked numbers of each kind. */
export function serialNeeds(lines: readonly PackLine[], labels: ReadonlyMap<string, string>, free: ReadonlyMap<string, readonly string[]>): SerialNeed[] {
  return lines
    .filter((line) => line.serialTracked && line.serials < line.quantity)
    .map((line) => ({ lineId: line.id, cellId: line.workOrderSizeId, label: labels.get(line.workOrderSizeId) ?? '', missing: line.quantity - line.serials, free: free.get(line.workOrderSizeId) ?? [] }))
}

/**
 * Which numbers go: those the person said, each to the first line of its kind that has room; then, for a kind that lies in one box alone
 * and has exactly as many released numbers as it still needs, those. `open`: what the person still has to say.
 */
export function serialPlan(needs: readonly SerialNeed[], said: readonly string[]): { readonly take: { readonly serial: string; readonly lineId: string }[]; readonly open: SerialNeed[] } {
  const take: { serial: string; lineId: string }[] = []
  const room = new Map(needs.map((need) => [need.lineId, need.missing]))
  const used = new Set<string>()
  for (const serial of [...new Set(said)]) {
    const need = needs.find((entry) => entry.free.includes(serial) && (room.get(entry.lineId) ?? 0) > 0)
    if (!need) continue
    take.push({ serial, lineId: need.lineId })
    used.add(serial)
    room.set(need.lineId, room.get(need.lineId)! - 1)
  }
  const open: SerialNeed[] = []
  for (const need of needs) {
    const missing = room.get(need.lineId)!
    if (missing === 0) continue
    const free = need.free.filter((serial) => !used.has(serial))
    const alone = needs.filter((entry) => entry.cellId === need.cellId && room.get(entry.lineId)! > 0).length === 1
    if (alone && free.length === missing) take.push(...free.map((serial) => ({ serial, lineId: need.lineId })))
    else open.push({ ...need, missing, free })
  }
  return { take, open }
}

/** The sentence for the numbers a person still has to say. */
export const serialsNeededWords = (open: readonly SerialNeed[]): string =>
  said(`Say which numbers go: ${open.map((need) => `${need.missing} × ${need.label}`).join(', ')}. Each of these garments has a number of its own.`, `Indica quali numeri vanno: ${open.map((need) => `${need.missing} × ${need.label}`).join(', ')}. Ognuno di questi capi ha un numero suo.`)

/** Boxes without a weight: a courier's box and a delivery note both need it. */
export const weightsNeededWords = (seqs: readonly number[]): string => said(`Type the weight of box ${[...seqs].sort((a, b) => a - b).join(', ')}: the delivery note says it.`, `Scrivi il peso della scatola ${[...seqs].sort((a, b) => a - b).join(', ')}: lo dice il documento di trasporto.`)

/** What of the packing the way back undoes, and why it may not (null: it goes). */
export interface TakeBackFacts {
  readonly number: string
  readonly status: ShipmentStatus
  readonly liveNote: string | null
  /** Boxes with a label of a courier (a TEST label too). */
  readonly labelled: number
  readonly mayCancelNote: boolean
  readonly mayVoidLabels: boolean
}

export function takeBackRefusal(facts: TakeBackFacts): { readonly code: FinishRefusalCode; readonly message: string } | null {
  if (facts.status === 'DRAFT') return { code: 'NOTHING_TO_TAKE_BACK', ...inWords(`Shipment ${facts.number} is open already: nothing of it is packed.`, `La spedizione ${facts.number} è già aperta: non c’è nulla di imballato.`) }
  if (facts.status !== 'PACKED') return { code: 'LEFT', ...inWords(`Shipment ${facts.number} left already: take that back first.`, `La spedizione ${facts.number} è già partita: prima annulla la partenza.`) }
  if (facts.liveNote !== null && !facts.mayCancelNote) return { code: 'NOTE_RIGHT', ...inWords(`The delivery note ${facts.liveNote} is made: the office takes it back.`, `Il documento di trasporto ${facts.liveNote} è fatto: lo riprende l’ufficio.`) }
  if (facts.labelled > 0 && !facts.mayVoidLabels) return { code: 'LABEL_RIGHT', ...inWords('A courier label is made: the office takes it back.', 'C’è già un’etichetta del corriere: la riprende l’ufficio.') }
  return null
}

/** The reason on the annulled note and on a voided label when the person typed none. */
export const TAKEN_BACK_WORDS = 'Taken back before the goods left'
