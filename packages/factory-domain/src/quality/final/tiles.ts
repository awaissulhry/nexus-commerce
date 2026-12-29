import { said } from '../../core/errors'
import { inBoth, type CheckResult } from '../../core/overrides'
import { standingTicks, stepMet, type ChecklistOutcome, type ChecklistStep, type StepTickFact } from '../../production/checklists/rules'
import { effectiveMoves, type MoveFact } from '../../production/baskets/place'
import { checkedOperationOf, scannedOperations, type ScanOperation } from '../../production/scans/rules'
import { CHECKLIST_ITEMS, CHECKLIST_WORDS_IT, checklistOf, CHECK_ITEMS, NOTE_MAX, PACK_POINTS_NOT_TICKED, PACKING_ITEMS, SOFT_CHECKLIST_CODES, type ChecklistAnswer, type ChecklistCode } from './rules'

/**
 * The final check on the basket's own page: the tiles that ask the points of the checklist, and the answers the ticks give (pure).
 *
 *   a tile      one word on the phone with the points behind it. The person sees the points before they tick, and the tick carries
 *               the codes of the points that stood on the screen (OperationChecklistResult.points). A tick without its points (made
 *               before, or by an older phone) says only its own word: it answers no point of the check.
 *   where       CHECK_TILES at the quality step (the nine points a garment shows before it is packed), PACKING_TILES at packing (the
 *               hang tag, the user information and the bag: there they are put on). A tile whose code the routing's own steps have
 *               already is that step, with the points; the others come after the routing's steps.
 *   who, when   the signed check says what ONE person looked at: a point counts for the person who ticked it, and only since the
 *               basket last came to the step (a basket sent back is looked at again).
 *   the answers a point ticked is `ok`, or not on this garment; a soft point that is not quite good is named with a note (a fault the
 *               check is passed over: ./rules.ts CHECKLIST_NOT_OK); a point nobody answered stays open, and the check is not signed.
 */

export type TileWords = { readonly en: string; readonly it: string; readonly ur: string }
export interface PointTile {
  readonly code: string
  readonly words: TileWords
  readonly points: readonly ChecklistCode[]
}

/** The points that somebody reads on the garment's label: without a label there is none of them. */
export const LABEL_POINTS: readonly ChecklistCode[] = Object.freeze(CHECKLIST_ITEMS.filter((item) => item.group === 'LABELS').map((item) => item.code))
/** What is not on this garment, whatever was ticked: a record never says that something is good that is not there. */
export interface NotThere {
  readonly codes: readonly string[]
  readonly note: string
}
/** The garment is checked before its label is printed: the words of the record. Its points are asked once the label is on it. */
export const labelToComeNote = 'Etichetta non ancora stampata · Label still to print'
/** The garment went out without a label: the words of the record, with the reason that was typed for it. */
export const noLabelNote = (reason: string | null): string => `Nessuna etichetta · No label${reason?.trim() ? `: ${reason.trim()}` : ''}`.slice(0, NOTE_MAX)

const codesOf = (group: string): ChecklistCode[] => CHECKLIST_ITEMS.filter((item) => item.group === group).map((item) => item.code)

export const CHECK_TILES: readonly PointTile[] = Object.freeze([
  { code: 'ZIPS', words: { en: 'Zips', it: 'Cerniere', ur: 'زپ' }, points: codesOf('GARMENT') },
  { code: 'LABELS', words: { en: 'Labels', it: 'Etichette', ur: 'لیبل' }, points: codesOf('LABELS') },
  { code: 'ARMOUR', words: { en: 'Armour', it: 'Protezioni', ur: 'آرمر' }, points: codesOf('ARMOUR') },
])

export const PACKING_TILES: readonly PointTile[] = Object.freeze([
  { code: 'HANGTAGS', words: { en: 'Hang tag', it: 'Cartellino', ur: 'ہینگ ٹیگ' }, points: ['HANGTAGS'] },
  { code: 'USER_INFORMATION', words: { en: 'Paper for the user', it: 'Foglio per chi la usa', ur: 'صارف کا پرچہ' }, points: ['USER_INFORMATION'] },
  { code: 'PACKAGING', words: { en: 'Bag', it: 'Busta', ur: 'تھیلا' }, points: ['PACKAGING'] },
])

/**
 * "Not good: what is wrong?" — the words one tap sends a basket back with. The move's note keeps the English word; every screen shows it in
 * its reader's language (`faultOfNote`), and a note somebody wrote in their own words stays as written.
 */
export const FAULT_WORDS: readonly { readonly code: string; readonly words: TileWords }[] = Object.freeze([
  { code: 'STITCH', words: { en: 'Stitching', it: 'Cuciture', ur: 'سلائی' } },
  { code: 'SIZE', words: { en: 'Measures', it: 'Misure', ur: 'ناپ' } },
  { code: 'LOGO', words: { en: 'Logos', it: 'Loghi', ur: 'لوگو' } },
  { code: 'COLOUR', words: { en: 'Colour', it: 'Colore', ur: 'رنگ' } },
  { code: 'ZIPS', words: { en: 'Zips', it: 'Cerniere', ur: 'زپ' } },
  { code: 'DAMAGED', words: { en: 'Damaged', it: 'Rovinato', ur: 'خراب' } },
])
/** A move's note in the reader's language: the fixed word it is or starts with ("Zips: the left one"), else the note as it was written. */
export function faultOfNote(note: string, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const fault = FAULT_WORDS.find(({ words }) => note === words.en || note.startsWith(`${words.en}: `))
  return fault ? fault.words[lang] + note.slice(fault.words.en.length) : note
}

/** A step's words for its reader: a tile's own fixed word in their language, whatever language it was read in; a step's written words stay as written. */
export function stepInWords(step: { readonly code: string; readonly words: string }, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const tile = [...CHECK_TILES, ...PACKING_TILES].find((entry) => step.code === entry.code || step.code === `${entry.code}_POINTS`)
  return tile && Object.values(tile.words).includes(step.words) ? tile.words[lang] : step.words
}

/** A step of the checklist with the points of the final check its tick answers (none: a plain step); `tile`: not one of the routing's own. */
export type TileStep<Step extends ChecklistStep = ChecklistStep> = Step & { readonly points?: readonly ChecklistCode[]; readonly tile?: true }

/**
 * The routing's steps with the tiles of the final check among them. A step proved by a photo keeps its own code (its camera is
 * another act), so its tile stands beside it. `words` picks the reader's language.
 */
export function withTiles<Step extends ChecklistStep>(steps: readonly Step[], tiles: readonly PointTile[], language: string | null | undefined): (TileStep<Step> | TileStep)[] {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const at = new Map(tiles.map((tile) => [tile.code, tile]))
  const plain = new Set(steps.filter((step) => step.photo !== true).map((step) => step.code))
  const taken = new Set(steps.map((step) => step.code))
  return [
    ...steps.map((step) => (step.photo !== true && at.has(step.code) ? { ...step, points: at.get(step.code)!.points } : step)),
    ...tiles.filter((tile) => !plain.has(tile.code)).map((tile) => ({ code: taken.has(tile.code) ? `${tile.code}_POINTS` : tile.code, words: tile.words[lang], required: true, points: tile.points, tile: true as const })),
  ]
}

/** A tick as the tiles read it (a row of OperationChecklistResult). */
export interface TileTick {
  readonly stepCode: string
  readonly outcome: ChecklistOutcome
  readonly points: readonly string[]
  readonly workerId: string | null
  readonly serverTime: Date
}

/** A step as its place on the basket's own route (production/baskets/route basketRoute). */
type RouteStep = Pick<ScanOperation, 'id' | 'seq'>

/**
 * Since when what was looked at a step counts: the last time the basket was somewhere before it (null: never by hand). Every move that
 * counts says so, whatever its kind — sent back, taken at an earlier department ("Take it here"), or gone on from there — and one sent
 * back to this very step to be looked at again. Put back to it by mistake (a release taken back at once) changes nothing of the garment:
 * what was looked at there still counts.
 */
export function sentBackAt(moves: readonly MoveFact[], route: readonly RouteStep[], stepId: string): Date | null {
  const seq = new Map(route.map((step) => [step.id, step.seq]))
  const here = seq.get(stepId) ?? Number.POSITIVE_INFINITY
  const before = (id: string | null) => id !== null && (seq.get(id) ?? Number.POSITIVE_INFINITY) < here
  const back = effectiveMoves(moves).filter((move) => before(move.toOperationId) || before(move.fromOperationId) || (move.kind === 'BACK' && move.toOperationId === stepId && move.reason !== 'MISTAKE'))
  return back.at(-1)?.serverTime ?? null
}

/** The ticks made since the basket last came to the step. */
export const freshTicks = <Tick extends { readonly serverTime: Date }>(ticks: readonly Tick[], since: Date | null): Tick[] => ticks.filter((tick) => since === null || tick.serverTime.getTime() > since.getTime())

/**
 * How a tick writes a point: its code (good), or the code with this in front (there is no such thing on this garment: a textile suit
 * has no leather to declare). OperationChecklistResult.points holds these.
 */
export const NOT_ON_IT = 'NA_'
export const notOnIt = (code: string): string => `${NOT_ON_IT}${code}`
const codeOfMark = (mark: string): string => (mark.startsWith(NOT_ON_IT) ? mark.slice(NOT_ON_IT.length) : mark)

/** Points answered: good (true), or not on this garment (null). */
export type PointAnswers = ReadonlyMap<string, true | null>

/**
 * The points a person's ticks answer at a step: of each tile's standing tick, when it is DONE and theirs (`workerId`; a tick that names
 * no worker is of a site that records stations: whoever signs answers for it). `workerId` null: of whoever ticked — packing, where the
 * points are no signed check.
 */
export function pointsTicked(tiles: readonly TileStep[], ticks: readonly TileTick[], workerId: string | null): PointAnswers {
  const standing = standingTicks(ticks)
  return new Map(
    tiles.flatMap((tile) => {
      const tick = tile.points ? standing.get(tile.code) : undefined
      if (!tick || (workerId !== null && tick.workerId !== null && tick.workerId !== workerId)) return []
      // "Does not apply" on a tile that is one point: there is no such thing on this garment. On a tile of several it says nothing of any.
      if (tick.outcome !== 'DONE') return tick.outcome === 'NOT_APPLICABLE' && tile.points!.length === 1 ? [[tile.points![0] as string, null] as const] : []
      return tick.points.filter((mark) => (tile.points as readonly string[]).includes(codeOfMark(mark))).map((mark) => [codeOfMark(mark), mark.startsWith(NOT_ON_IT) ? null : true] as const)
    }),
  )
}

/**
 * A garment that is checked before its label is on it: the label's points are "not on this garment" by themselves, never "good", whatever was
 * ticked. They are asked when the label is there (production/serials/owed: "The label is on and good").
 */
export const labelStillToCome = (answered: PointAnswers): PointAnswers => new Map([...answered, ...LABEL_POINTS.map((code) => [code, null] as const)])
/** The signed check of such a garment: nobody looked at any point of its label. */
export const labelNotLookedAt = (checklist: readonly { readonly code: string; readonly ok: boolean | null }[]): boolean => LABEL_POINTS.every((code) => checklist.some((answer) => answer.code === code && answer.ok === null))

/** The tile is done: every one of its points is among the points answered. */
export const tileDone = (tile: TileStep, answered: PointAnswers): boolean => (tile.points ?? []).length > 0 && tile.points!.every((point) => answered.has(point))

/** The step is done: a tile by its points, another step by the tick that stands (a photo step by its photo). */
export const stepDone = (step: TileStep, standing: ReadonlyMap<string, StepTickFact>, answered: PointAnswers): boolean => (step.points ? tileDone(step, answered) : stepMet(step, standing.get(step.code)))

/** A tick on a tile answers at least one of its points, each once, and nothing else: what stood on the screen. Null: it may be written. */
export function tilePointsProblem(tile: TileStep, marks: readonly string[]): string | null {
  if (!tile.points) return marks.length === 0 ? null : `${tile.words}: this step asks no points of the final check.`
  if (marks.length === 0) return `${tile.words}: open the word, look at its points, then tick it.`
  const codes = marks.map(codeOfMark)
  return codes.every((code, index) => (tile.points as readonly string[]).includes(code) && codes.indexOf(code) === index) ? null : `${tile.words}: these are not its points.`
}

/** A point that is not quite good: the check is passed over it, in words (soft points only). */
export interface PointFault {
  readonly code: string
  readonly note: string
}

export type CheckAnswers =
  | { readonly ok: true; readonly answers: { code: string; ok: boolean | null; note: string | null }[]; readonly faults: readonly PointFault[] }
  | { readonly ok: false; readonly code: 'POINTS_OPEN' | 'FAULT_NOT_SOFT' | 'FAULT_WORDS'; readonly message: string; readonly fix: string; readonly open: readonly string[] }

const wordsItOf = (codes: readonly string[]): string => codes.map((code) => CHECKLIST_WORDS_IT[code as ChecklistCode] ?? code).join(', ')
const wordsOf = (codes: readonly string[]): string => codes.map((code) => CHECKLIST_ITEMS.find((item) => item.code === code)?.words ?? code).join(', ')

/**
 * The answers of a signed check at the quality step: every one of its nine points either answered by the person who signs (good, or
 * not on this garment), or named as a fault with their words. Nothing is filled in: an open point stops the check, by its name. What is
 * `notThere` (the points of a label that the garment has not, what a garment like this has not) is written so, with why: the first reason that
 * names a point is its reason.
 */
export function checkAnswers(answered: PointAnswers, faults: readonly PointFault[], notThere: readonly NotThere[] = []): CheckAnswers {
  const absent = new Map([...notThere].reverse().flatMap((entry) => entry.codes.map((code) => [code, entry.note] as const)))
  const refused = (code: 'POINTS_OPEN' | 'FAULT_NOT_SOFT' | 'FAULT_WORDS', message: string, fix: string, open: readonly string[] = []): CheckAnswers => ({ ok: false, code, message, fix, open })
  const hard = faults.map((fault) => fault.code).filter((code) => !CHECK_ITEMS.some((item) => item.code === code) || !(SOFT_CHECKLIST_CODES as readonly string[]).includes(code))
  if (hard.length > 0) return refused('FAULT_NOT_SOFT', said(`Nobody passes a garment over this: ${wordsOf(hard)}.`, `Con questo difetto un capo non passa: ${wordsItOf(hard)}.`), said('Press Not good: the basket goes back to be put right.', 'Premi Non va bene: il cesto torna indietro per la correzione.'), hard)
  const faulty = new Map(faults.map((fault) => [fault.code, fault.note.trim()]))
  if ([...faulty.values()].some((note) => note.length < 3 || note.length > NOTE_MAX)) return refused('FAULT_WORDS', said('A point that is not quite good says what is wrong.', 'Un punto non del tutto a posto dice che cosa non va.'), said('Write a few words on the point.', 'Scrivi due parole su quel punto.'))
  const open = CHECK_ITEMS.map((item) => item.code).filter((code) => !answered.has(code) && !faulty.has(code) && !absent.has(code))
  if (open.length > 0) return refused('POINTS_OPEN', said(`Not looked at yet: ${wordsOf(open)}.`, `Non ancora guardato: ${wordsItOf(open)}.`), said('Open the words that have no tick, look at the points, then tick them.', 'Apri le parole senza spunta, guarda i punti, poi spuntali.'), open)
  const answers: ChecklistAnswer[] = CHECK_ITEMS.map((item) => (absent.has(item.code) ? { code: item.code, ok: null, note: absent.get(item.code)! } : faulty.has(item.code) ? { code: item.code, ok: false, note: faulty.get(item.code)! } : { code: item.code, ok: answered.get(item.code)!, note: null }))
  return { ok: true, answers: checklistOf(answers), faults: [...faulty].map(([code, note]) => ({ code, note })) }
}

/**
 * What of the garment nobody looked at when somebody says that the quality step is done, whoever ticked (the release asks for a signature of its own).
 * A label is asked when it is on the garment (production/serials/owed), so it stops nobody here. Null: every point is answered.
 */
export function firstLookOpen(tiles: readonly TileStep[], ticks: readonly TileTick[], notOnIt: readonly string[] = []): { readonly message: string; readonly messageIt: string; readonly fix: string } | null {
  const answers = checkAnswers(new Map([...labelStillToCome(pointsTicked(tiles, ticks, null)), ...notOnIt.map((code) => [code, null] as const)]), [])
  // Nothing is named as a fault here, so what stops it is a point nobody looked at.
  return answers.ok ? null : { message: answers.message, messageIt: `Non ancora guardato: ${wordsItOf(answers.open)}.`, fix: answers.fix }
}

/** A tile of the first look as a screen draws it: its points, and whether somebody answered them all. */
export interface LookTile {
  readonly code: string
  readonly words: string
  readonly points: ChecklistCode[]
  readonly done: boolean
}
/** The same question for a screen: the tiles whose points `firstLookOpen` asks. All of them done: it is null, and only then. */
export function firstLookTiles(tiles: readonly TileStep[], ticks: readonly TileTick[]): LookTile[] {
  const answered = labelStillToCome(pointsTicked(tiles, ticks, null))
  return tiles.flatMap((tile) => (tile.points?.some((point) => !LABEL_POINTS.includes(point)) ? [{ code: tile.code, words: tile.words, points: [...tile.points], done: tileDone(tile, answered) }] : []))
}

/** The code of a Done at the quality step entered for a person, over points nobody ticked: a warning, passed with a reason. */
export const CHECK_POINTS_NOT_TICKED = 'CHECK_POINTS_NOT_TICKED'
export const firstLookCheck = (open: { readonly message: string; readonly messageIt: string }): CheckResult => ({
  code: CHECK_POINTS_NOT_TICKED,
  ...inBoth(`${open.message} Look at the garment, or say why it goes on without.`, `${open.messageIt} Guarda il capo, oppure di’ perché va avanti senza.`),
  overridable: true,
})

/** The packing points nobody ticked, when a team leader or the office enters the Done for someone: a warning, passed with a reason. */
export const packPointsCheck = (open: readonly Pick<ChecklistStep, 'words'>[]): CheckResult => ({
  code: PACK_POINTS_NOT_TICKED,
  ...inBoth(
    `Nobody ticked: ${open.map((step) => step.words).join(', ')}. Look at the garment, or say why it is packed without.`,
    `Nessuno ha spuntato: ${open.map((step) => step.words).join(', ')}. Guarda il capo, oppure di’ perché si imballa senza.`,
  ),
  overridable: true,
})

/** The check says something about the packaging already (one signed with all twelve answers): packing asks nothing again. */
export const answersPackaging = (checklist: readonly { readonly code: string }[]): boolean => checklist.some((answer) => PACKING_ITEMS.some((item) => item.code === answer.code))

/** The check looked at the garment and left the packaging to packing (a check without any answer, made before the points were asked, left nothing). */
export const leavesPackaging = (checklist: readonly { readonly code: string }[]): boolean => !answersPackaging(checklist) && checklist.some((answer) => CHECK_ITEMS.some((item) => item.code === answer.code))

/**
 * The quality step at which a basket is passed AND released in one act, on its OWN route (the work order's steps with the basket's route
 * edits: production/baskets/route): the checked step, when it is an inspection step and the
 * garments are packed at a later one (there the packaging points are ticked). Null on any other routing: its garments are checked and
 * released on the inspection's own page.
 */
export function passStepOf<Op extends ScanOperation>(operations: readonly Op[]): Op | null {
  const checked = checkedOperationOf(operations)
  if (!checked || checked.workCentreKind !== 'INSPECTION') return null
  return scannedOperations(operations).some((operation) => operation.seq > checked.seq && operation.workCentreKind === 'PACKING') ? checked : null
}

/** A basket as its signed check is judged: does that check still speak of these garments? (API quality/final/basket-check standingChecksOf.) */
export interface CheckedBasket {
  readonly bundleId: string
  /** The quality step of its OWN route; null: none now (a step of making stands after it, or the step is skipped), and no check stands. */
  readonly passStepId: string | null
  /** That step and the ones before it: a report of one of them taken back after the check says that the garments are open again. */
  readonly upTo: readonly string[]
  /** The garments were somewhere before the quality step at this moment: a check signed before it is of what they were then. */
  readonly since: Date | null
}

/**
 * One basket, its own route and its moves, as its check is judged. EVERY reader and writer of a basket's check asks with this. `step`: an inspection of
 * a lot looks at garments that are good at the checked step of any routing (production/scans/rules checkedOperationOf), also one with no quality step.
 */
export function checkedBasketOf(bundleId: string, route: readonly ScanOperation[], moves: readonly MoveFact[], step: ScanOperation | null = passStepOf(route)): CheckedBasket {
  if (!step) return { bundleId, passStepId: null, upTo: [], since: null }
  return { bundleId, passStepId: step.id, upTo: route.filter((entry) => entry.seq <= step.seq).map((entry) => entry.id), since: sentBackAt(moves, route, step.id) }
}

/**
 * Whether a decision on a LOT (a check that names no basket) must answer the packaging too. The three points are left to packing only
 * while EVERY garment that waits is still to be packed; when one of them is packed already, nobody asks it at packing again: the lot is
 * looked at whole, as before.
 */
export function lotAsksPackaging(input: { readonly checkedBeforePacking: boolean; readonly packedNotReleased: number }): boolean {
  return !input.checkedBeforePacking || input.packedNotReleased > 0
}

/** A cell's garments as the packaging of a shipment is asked (API quality/final/packaging-open). */
export interface PackagingCell {
  /** Released less taken back. */
  readonly netReleased: number
  /** Of those, released from a check that left the packaging to packing, and nobody answered it there. */
  readonly open: number
  /** On shipments that are not cancelled, the one that leaves among them. */
  readonly onShipments: number
  /** On the one that leaves. */
  readonly here: number
}

/** How many garments of the cell leave with nobody having answered their packaging: the answered ones are counted as leaving first, and never more than go. */
export const leavesUnpacked = (cell: PackagingCell): number => Math.max(0, Math.min(cell.here, cell.open, cell.onShipments - (cell.netReleased - cell.open)))

/** The warning when they leave: passed with a reason, on the record of the shipment. */
export function packagingLeavesCheck(cells: readonly { readonly label: string; readonly garments: number }[]): CheckResult {
  const of = cells.map((cell) => `${cell.garments} × ${cell.label}`).join(', ')
  const words = `Nobody ticked the ${PACKING_ITEMS.map((item) => item.words.toLowerCase()).join(', ')} of ${of}. Look at them (Packing ticks them on the phone), or say why they leave without.`
  return { code: PACK_POINTS_NOT_TICKED, words, said: { en: words, it: `Nessuno ha spuntato il cartellino, il foglio per chi lo usa e la busta di ${of}. Guardali (l’Imballaggio li spunta sul telefono), o scrivi perché partono senza.` }, overridable: true }
}
