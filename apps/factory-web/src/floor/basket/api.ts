import { basketNameOf } from '../../lib/production/basket-name'
import { printGarmentLabels } from '../../lib/garment-labels-pdf'
import { LEADER_MOMENTS, MAY_BE_LATE_WHYS } from '@nexus/factory-domain/production/baskets/leader-day'
import { z } from 'zod'
import { heardSchema } from '../calls/heard'
import { TEAM_ASK_KINDS } from '@nexus/factory-domain/production/baskets/team-day'
import { browserAddress } from '../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import { putToStore, sha256Hex } from '../../record-panels/store'
import { presignedSchema } from '../../record-panels/api'
import type { SentNote } from '../me/sent-log'
import type { QueueItem } from '../queue/model'
import { onlineFirst, type KeepsActions } from '../queue/online-first'
import { ANSWER_MS } from '../tasks/shared/goes-later'
import { floorRead, floorWrite, seg, taskProblemOf, type TaskOutcome } from '../tasks/shared/task-api'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { isApiError, issuePath } from '../../lib/api/errors'
import type { ActKeys } from '../../lib/team-hand/act-keys'
import type { HandRequest } from '../../lib/team-hand/requests'

/**
 * owb-fl5 (order workflow build, S5 floor; design plan § 4.1–4.6, § 5zf B, § 5zg C) — the basket on a phone: the web's own shapes
 * of the server's basket reads and the calls the home, the basket page and the dock make. Built against the contract sketch of
 * `build/briefs/_owb-fl-common.md` § 3 "fl1" (server A builds the real contract at the same time): every field the screens read is
 * here, the rest is dropped. Fields this web added to the sketch (named in build/notes/owb-fl5.md): `picture.expiresAt` (optional),
 * `quality.steps` (the tick and photo steps of the quality check), `POST /floor/session/department` `stationId` (the second tap when
 * a department has several stations), the report answer's `moved`.
 *
 * Floor face only: the customer's CODE, never its name, no price; a worker's name never comes here.
 */

// ---- the shapes ----------------------------------------------------------------------------------------------------------------

/** A department as the base draws it (`lib/department` DepartmentAnswer; `GET /production/departments`'s row). */
export const departmentLookSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string().nullable().optional(),
  tone: z.string(),
  icon: z.string(),
  nameI18n: z.record(z.string(), z.string()).nullable().optional(),
})
export type DepartmentLook = z.infer<typeof departmentLookSchema>

/**
 * The basket's picture: the design of its own line, shared with this site (the floor never reads another file). `expiresAt`: added here.
 * owr-s5-23 step 6: `src` as the browser opens it (`browserAddress`: the local store's `/local-files?…` path through this app's `/api`;
 * R2's absolute address as it is) — once, at the parse; every basket picture of the floor (page, rows, team, help windows) reads it.
 * `of`: whose it is (the basket's own line, its order, the product). `since`: when the floor got it, when it is not the one the basket was
 * printed with. A PDF's address is the PDF's: StoreImage draws its first page.
 */
export const basketPictureSchema = z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string().nullable().optional(), contentType: z.string().optional(), of: z.enum(['LINE', 'ORDER', 'PRODUCT']).optional().catch(undefined), since: z.string().nullable().optional() })
export type BasketPicture = z.infer<typeof basketPictureSchema>

const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  picture: z.object({ kind: z.string().nullable().optional(), icon: z.string().nullable().optional(), colour: z.string().nullable().optional() }).nullable().optional(),
  /** The team read (fl4) names the picture's columns flat. */
  pictureKind: z.string().nullable().optional(),
  pictureIcon: z.string().nullable().optional(),
  pictureColour: z.string().nullable().optional(),
  /** owr-s5-6 (F3): the team's line (the team read names it): its handover note goes there; null: no line, no note. */
  lineId: z.string().nullable().optional(),
})

/** A team's picture columns, whichever way the read names them. */
export const teamPictureOf = (team: z.infer<typeof teamSchema>): { readonly kind: string | null; readonly icon: string | null; readonly colour: string | null } => ({
  kind: team.picture?.kind ?? team.pictureKind ?? null,
  icon: team.picture?.icon ?? team.pictureIcon ?? null,
  colour: team.picture?.colour ?? team.pictureColour ?? null,
})

export const STEP_STATES = ['DONE', 'HERE', 'NEXT', 'TODO', 'SKIPPED'] as const
export type StepState = (typeof STEP_STATES)[number]

const stepSchema = z.object({
  operationId: z.string(),
  seq: z.number(),
  name: z.string(),
  department: departmentLookSchema.nullable(),
  state: z.enum(STEP_STATES),
  added: z.boolean(),
})
export type BasketStep = z.infer<typeof stepSchema>

export const WORK_STATES = ['WAITING', 'WORKING', 'PAUSED'] as const
export type WorkState = (typeof WORK_STATES)[number]

/** A help call on the basket (a problem or an ask), as the floor reads it. */
// owr-s5-15 (W-19 (2)): `to` — who answers an ask: the person the worker picked in the Ask window, else by its code (absent: by the code).
// owr-s5-f2: + withCustomer (an older answer without it: false).
const callFlagSchema = z.object({ callId: z.string(), typeCode: z.string(), state: z.string(), minutes: z.number(), escalated: z.boolean(), spot: z.number().int().nullable().optional(), to: z.enum(['DESIGNER', 'TEAM_LEADER']).nullable().optional(), withCustomer: z.boolean().optional().default(false), heard: heardSchema.nullable().optional(), mine: z.boolean().optional() })
export type CallFlag = z.infer<typeof callFlagSchema>

const countWaitsSchema = z.object({ requestId: z.string(), version: z.number().int(), good: z.number().int(), scrap: z.number().int(), rework: z.number().int(), lines: z.array(z.object({ kind: z.enum(['SCRAP', 'REWORK']), reason: z.string(), quantity: z.number().int() })), mine: z.boolean() })
export type CountWaits = z.infer<typeof countWaitsSchema>

const qualityStepSchema = z.object({
  code: z.string(),
  words: z.string(),
  icon: z.string().nullable().optional(),
  required: z.boolean(),
  /** The step is proved by a photo (QC photo route), not by a tick. */
  photo: z.boolean(),
  done: z.boolean(),
  /** A tick stands on it, whoever's (the final check counts only the signer's own: `done`). Optional: an older server sends none. */
  ticked: z.boolean().optional(),
  /** The points of the final check its tick answers (none: a plain step). They stand on the screen before the tick, which carries them. */
  points: z.array(z.object({ code: z.string(), answer: z.enum(['GOOD', 'NOT_ON_IT']).nullable() })).optional(),
  /** The tile of the label, while the garment has none (check/model withoutItsLabel; never sent). */
  toCome: z.boolean().optional(),
})
export type QualityStep = z.infer<typeof qualityStepSchema>

/**
 * owb-fl-lm8 (look G6): who holds a basket now — a name only where the site names workers; `mine`: the reader's own ("Mine").
 * Optional everywhere (no default): an older server sends none, and a fixture of another screen need not name them.
 */
const workerSchema = z.object({ name: z.string(), mine: z.boolean().optional().default(false) })
export type BasketWorker = z.infer<typeof workerSchema>

/**
 * owb-fl-lm13 (look row 4; design plan.md § 5zi C; P/oplus.js custSays): one of the customer's own columns on the basket's order line,
 * as the server shapes it for the floor — a TEXT its words (the line "The customer says: …"), a YES_NO only a Yes ('yes': the chip reads
 * the column's name), a CHOICE the choice, a NUMBER its text (never money), a DATE its day 'YYYY-MM-DD'. No customer name, no price.
 */
const OWN_FACT_KINDS = ['TEXT', 'YES_NO', 'CHOICE', 'NUMBER', 'DATE'] as const
const ownFactSchema = z.object({ columnId: z.string(), name: z.string(), kind: z.enum(OWN_FACT_KINDS), value: z.string(), nameLeftOut: z.boolean().optional() })
export type BasketOwnFact = z.infer<typeof ownFactSchema>

/** Made to measure for one rider: `paper` = a paper with the measurements was printed (they never reach a floor screen). */
/** `measures`, on the basket's own page: this person may read them here now, or once they started the basket. */
export const toMeasureSchema = z.object({ paper: z.boolean(), measures: z.enum(['OPEN', 'START_FIRST']).nullable().optional().catch(null), nameLeftOut: z.boolean().optional() })
export type ToMeasure = z.infer<typeof toMeasureSchema>

const basketSchema = z.object({
  id: z.string(),
  code: z.string(),
  quantity: z.number().int(),
  /** How many reached the step it is at (absent: an older server; then the card's own number). */
  atStep: z.number().int().optional(),
  smallParts: z.boolean(),
  workOrderId: z.string(),
  workOrderNumber: z.string(),
  salesOrderId: z.string().nullable(),
  customerCode: z.string(),
  due: z.string().nullable(),
  /** owb-fl-lm8: `label` says what the basket is (the product's name and the part it carries). */
  words: z.object({ size: z.string().nullable(), toMeasure: z.boolean().optional(), colour: z.string().nullable(), label: z.string().nullable(), leather: z.string().nullable() }),
  team: teamSchema.nullable(),
  rush: z.boolean(),
  /** owb-fl-lm8 (G6): who holds it now (the facts' person chip). */
  worker: workerSchema.nullable().optional(),
  /** owb-fl-lm13 (look row 4): the line's own columns, in the order's column order. Optional (no default), as `worker`. */
  ownColumns: z.array(ownFactSchema).optional(),
  /** owr-s5-6 (F5): its order is restricted on the floor — the head's "Restricted" chip. Optional (no default), as `worker`. */
  restricted: z.boolean().optional(),
  /** A garment that came back: its repair's number, what is wrong and what to do. Optional (no default), as `worker`. */
  repair: z.object({ number: z.string(), problem: z.string().nullable(), workWanted: z.string().nullable() }).nullable().optional(),
  /** owr-s5-6 (F4): the floor's photos of this basket — the facts' "Photos n" chip when above 0. Optional (no default), as `worker`. */
  photos: z.number().int().optional(),
  /**
   * owr-s5-43 step 1 (F5; P/floor.js:14 fState → fHold): its work order is on hold — the head's ONE "On hold" chip in the place of the
   * state, and the dock P draws with its acts held (model dockOf `onHold`). Optional (no default), as `worker`: absent = not on hold.
   */
  onHold: z.boolean().optional(),
  /** Made to measure: its size is only the one the pattern starts from. */
  toMeasure: toMeasureSchema.nullable().optional(),
})

const clearerSchema = z.object({ name: z.string().nullable(), where: z.enum(['OFFICE', 'SIGNED_IN']) })
/** What the release of a checked basket waits for, and who can clear it. */
const labelWhySchema = z.object({
  size: z.string().nullable(),
  /** The textile parts without fibres. */
  parts: z.array(z.string()).optional(),
  printer: z.object({ code: z.string(), widthMm: z.number(), heightMm: z.number() }).nullable(),
  label: z.object({ widthMm: z.string(), heightMm: z.string() }).nullable(),
})
const releaseWaitSchema = z.object({ code: z.string(), paper: z.boolean(), people: z.array(clearerSchema), toldAt: z.string().nullable(), /** This reader's own role clears it. */ mine: z.boolean().optional(), /** The override code a reason passes it with (a label nobody can print here). */ pass: z.string().nullable().optional(), /** Why no label can be printed, and the facts behind it. */ label: z.string().nullable().optional(), labelWhy: labelWhySchema.nullable().optional() })
export type ReleaseWaitRead = z.infer<typeof releaseWaitSchema>

/** The final check of the basket, for who may read inspections: how it is done here, what this reader may do, the check that stands. */
const checkSchema = z.object({
  way: z.object({ way: z.enum(['TILES', 'PAGE']), why: z.string().nullable() }).nullable(),
  rights: z.object({ mayPass: z.boolean(), statementNeeded: z.boolean(), /** The garment has no label now: its points are asked when it is there. */ labelToCome: z.boolean().optional(), /** The rule asks another person for the release. */ secondName: z.boolean().optional(), /** How many garments a press here signs. */ garments: z.number().int().optional(), /** What the release would wait for if the check were signed now. */ waits: z.array(releaseWaitSchema).optional() }).nullable(),
  standing: z
    .object({
      passedAt: z.string(),
      mine: z.boolean(),
      garments: z.number().int().optional(),
      faults: z.string().nullable(),
      release: z.object({ id: z.string() }).nullable(),
      waits: z.array(releaseWaitSchema),
      secondPerson: z.object({ people: z.array(clearerSchema), toldAt: z.string().nullable() }).nullable(),
      mayRelease: z.boolean(),
    })
    .nullable(),
})
export type BasketCheck = z.infer<typeof checkSchema>
export type StandingCheck = NonNullable<BasketCheck['standing']>

/** `GET /production/baskets/:code` (floor: production.scan at the device's site). A refusal comes with no basket. */
export const basketReadSchema = z.object({
  scanned: z.boolean().optional().default(false),
  refusal: z.object({ code: z.string(), message: z.string() }).nullable().optional().default(null),
  basket: basketSchema.nullable().optional().default(null),
  picture: basketPictureSchema.nullable().optional().default(null),
  // owr-s5-16 (look W-95): `addable` the departments "Add a step" may offer (what the site can do); optional (no default), as `worker`.
  route: z.object({ own: z.boolean(), steps: z.array(stepSchema), addable: z.array(z.string()).optional() }).nullable().optional().default(null),
  place: z.object({ operationId: z.string().nullable(), how: z.enum(['SCANS', 'MOVE']), waitingFirst: z.boolean() }).nullable().optional().default(null),
  work: z.object({ state: z.enum(WORK_STATES), mine: z.boolean() }).nullable().optional().default(null),
  here: z.object({ departmentId: z.string().nullable(), sameDepartment: z.boolean(), onRoute: z.boolean(), takeHereOperationId: z.string().nullable() }).nullable().optional().default(null),
  hold: z.object({ kind: z.enum(['HOLD', 'QUALITY_HOLD', 'FIRST_PIECE']), words: z.string() }).nullable().optional().default(null),
  /**
   * owr-s5-pr2a (BLOCKS.md C12, C13, C19; the API's owr-s5-c15-fold): the passes that let this basket work on here (`given`: its code and
   * reason — the page's "Passed: ‹reason›") and `may`, the codes of what stands in its way that THIS reader may pass ("Work on this basket
   * anyway…" / "Run on, first piece pending…"; never CUSTOMER_PAUSE). Optional (no default): an older server sends none — nothing new.
   */
  passes: z.object({ given: z.array(z.object({ code: z.string(), reason: z.string(), at: z.string() })), may: z.array(z.string()) }).optional(),
  changedDesign: z.object({ words: z.string(), seen: z.boolean() }).nullable().optional().default(null),
  flags: z
    .object({
      first: z.boolean(),
      late: z.object({ days: z.number().int(), reason: z.string() }).nullable(),
      problem: callFlagSchema.nullable(),
      ask: callFlagSchema.nullable(),
      // owr-s5-14: `callId` — the ask it answers (its words stand in that ask's card). Optional: an older server sends none.
      answer: z.object({ callId: z.string().optional(), words: z.string(), at: z.string(), /** The pictures sent with it (an older server: none). */ pictures: z.array(z.object({ fileId: z.string(), src: z.string() })).optional() }).nullable(),
    })
    .nullable()
    .optional()
    .default(null),
  restricted: z.enum(['RESTRICTED', 'OTHER_TEAM']).nullable().optional().default(null),
  /**
   * owr-s5-15 (P/floor.js:53): on a RESTRICTED basket, the one-tap "Ask the team leader" — the site's ASK_ACCESS type (`typeId` null:
   * none, the lock opens the Ask window as before) and `asked`: this person's ask waits (the yellow "Asked" chip). Absent: none.
   */
  access: z.object({ typeId: z.string().nullable(), asked: z.boolean() }).nullable().optional().default(null),
  quality: z
    .object({
      // owr-s5-43 step 5 (look W-85 (2)): the QUALITY step's check (Passed, the send back); false: another step's own required steps that
      // hold its Done (the dock says Done). Optional (no default): an older server sends none — it sent this part at Quality, as before.
      atQuality: z.boolean().optional(),
      ticks: z.object({ required: z.number().int(), done: z.number().int() }),
      photos: z.object({ required: z.number().int(), done: z.number().int() }),
      steps: z.array(qualityStepSchema).optional().default([]),
    })
    .nullable()
    .optional()
    .default(null),
  /** Optional (no default): an older server, or a reader who may not read inspections. */
  check: checkSchema.nullable().optional(),
  /** Sent back with "Not good" and not at Quality again yet: what is wrong. Optional (no default): an older server sends none. */
  /** Its product is checked by a final inspection on a page of its own: it WAITS for it here, or it is NOT_CHECKED behind the quality step. SIGN: it came back to the check, and this reader may not sign it. */
  inspection: z.enum(['WAITS', 'SIGN', 'NOT_CHECKED']).nullable().optional(),
  /** Another team's, and this person helps that team today. */
  helpsTeam: z.boolean().optional(),
  sentBack: z.object({ note: z.string().nullable() }).nullable().optional(),
  /** Its new count at this step waits for the team leader's yes: it stays until then. `mine`: asked here. Optional: an older server sends none. */
  countWaits: countWaitsSchema.nullable().optional(),
  /** The team leader said no to the new count. */
  countRefused: z.boolean().optional(),
  next: z.object({ operationId: z.string().nullable(), department: departmentLookSchema.nullable() }).nullable().optional().default(null),
  notes: z.array(z.object({ at: z.string(), words: z.string(), fileIds: z.array(z.string()) })).optional().default([]),
  designPageHref: z.string().nullable().optional().default(null),
  // owr-s5-41: `takeOver` — Start on another worker's PAUSED basket takes it over (the team leader of its team). Optional (no default): an
  // older server sends none (no Start there, as before).
  // owr-a-ns5 (no-stops S5): `noPhoto` — this reader may sign "No photo possible" on a photo step here (optional: an older server, none).
  can: z
    .object({ start: z.boolean(), done: z.boolean(), moveForward: z.boolean(), moveBack: z.boolean(), route: z.boolean(), give: z.boolean(), flag: z.boolean(), late: z.boolean(), takeOver: z.boolean().optional(), noPhoto: z.boolean().optional() })
    .nullable()
    .optional()
    .default(null),
})
export type BasketRead = z.infer<typeof basketReadSchema>

export const FOR_YOU_KINDS = ['CHANGED_DESIGN', 'ANSWER', 'SOLVED', 'HANDOVER', 'PROBLEM', 'ASK'] as const
export type ForYouKind = (typeof FOR_YOU_KINDS)[number]

/** A row's picture: the team read (fl4) may name a file with no address yet (`src` null): drawn as no picture. */
const rowPictureSchema = z.preprocess((value) => (value && typeof value === 'object' && (value as { src?: unknown }).src == null ? null : value), basketPictureSchema.nullable())

/**
 * owr-s5-14 (look/S5.md W-83, W-19, W-118): a line's help call — a PROBLEM or ASK line that waits (its state and minutes: the leader
 * answers it on the line), a SOLVED or ANSWER line's (its code: the reason's words in the page's language, never the code). `by`: who
 * asked, only where the site names workers. Optional (no default): an older server sends none, and a fixture of another screen need not.
 */
const forYouCallSchema = z.object({ callId: z.string(), typeCode: z.string(), state: z.string(), minutes: z.number(), escalated: z.boolean(), /** The call names who called; absent: an older server. */ named: z.boolean().optional(), by: z.string().nullable().optional() })
export type ForYouCall = z.infer<typeof forYouCallSchema>

/** A line of "For you": a HANDOVER note names no basket. owb-fl-lm8 (look row 1): `picture` — its basket's picture, when it has one. */
// owr-s5-19 step 12 (W-82 (1)): `noteId` — a CHANGED_DESIGN line's note, the one this device's "Got it" marks (basket/home/seen.ts).
const forYouSchema = z.object({ kind: z.enum(FOR_YOU_KINDS), bundleId: z.string().nullable(), code: z.string().nullable(), words: z.string(), at: z.string(), picture: rowPictureSchema.optional(), call: forYouCallSchema.nullable().optional(), noteId: z.string().nullable().optional(), /** A handover note's: the version of the words shown. */ noteVersion: z.number().int().optional() })
export type ForYouItem = z.infer<typeof forYouSchema>

/** A row flag: a yes/no, or the call / warning object the server may send in its place (present = yes). */
const rowFlag = z.preprocess((value) => value === true || (typeof value === 'object' && value !== null), z.boolean())

const rowSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  picture: rowPictureSchema,
  /** The customer's CODE ('' for none: the team read may send null). */
  customerCode: z.string().nullable().transform((code) => code ?? ''),
  step: z.object({ operationId: z.string().nullable(), department: departmentLookSchema.nullable() }),
  state: z.enum(WORK_STATES),
  /** owb-fl-lm8 (G6): `newDesign` — the basket's design changed lately (absent from an older server: no). */
  flags: z.object({ first: rowFlag, late: rowFlag, problem: rowFlag, newDesign: rowFlag.optional() }),
  /** owb-fl-lm8 (G6): what the basket is (the product's name) and its pieces when not one garment. */
  label: z.string().nullable().optional(),
  pieces: z.number().int().nullable().optional(),
  /** owb-fl-lm8 (G6): who holds it now. */
  worker: workerSchema.nullable().optional(),
  /** owr-s5-6 (F5): its order is restricted on the floor (the row's "Restricted" chip); its work is on hold (ONE "On hold" chip in the
   *  place of the state). Optional (no default), as `worker`. */
  restricted: z.boolean().optional(),
  /** A garment that came back and is mended (the row's "Repair" chip). Optional (no default), as `worker`. */
  repair: z.boolean().optional(),
  onHold: z.boolean().optional(),
  /** S5 N25: given to the reader today (the home's "Given to you" chip). Optional (no default), as `worker`. */
  givenToYou: z.boolean().optional(),
  /** The size of its garments (the row's size chip). Optional (no default), as `worker`. */
  size: z.string().nullable().optional(),
  /** Made to measure: the chip says so in the place of the size. The team read and the board say only yes or no, the worker's home the paper too. */
  toMeasure: z.union([toMeasureSchema, z.boolean()]).nullable().optional(),
  /** Quality sent it back and it is not checked again yet. */
  sentBack: z.boolean().optional(),
  /**
   * For who checks: TO_CHECK at the quality step, not checked yet; SECOND_PERSON its check is signed and a second person releases it;
   * RELEASE its release waits for something else (a paper). Optional (no default), as `worker`.
   */
  check: z.object({ state: z.enum(['TO_CHECK', 'SECOND_PERSON', 'RELEASE']) }).nullable().optional(),
})
export type BasketRow = z.infer<typeof rowSchema>

const releasedSchema = z.object({ releaseId: z.string(), bundleId: z.string(), code: z.string(), size: z.string(), garments: z.number().int(), releasedAt: z.string(), undo: z.boolean() })
/** A basket this person released today; `undo`: they may still take it back at once. */
export type ReleasedToday = z.infer<typeof releasedSchema>

/** `GET /production/baskets/home` (floor): the session's department, For you, the baskets here, the ones that come next. */
export const basketHomeSchema = z.object({
  department: departmentLookSchema.nullable(),
  forYou: z.array(forYouSchema),
  /** S5 N25: the baskets given to the reader today that stand at no step of this department (they come first in the list). */
  given: z.array(rowSchema).optional(),
  here: z.array(rowSchema),
  comingNext: z.array(rowSchema),
  /** For who checks: the checked baskets whose release waits, and what this person released today. Optional (no default), as `given`. */
  checks: z.object({ waits: z.array(rowSchema), released: z.array(releasedSchema) }).nullable().optional(),
  /** How many baskets of another team wait in this department for hands: a number only (an older server sends none). */
  otherTeam: z.number().int().optional(),
  /** The team this person helps today (its baskets are in the lists). */
  helpsTeam: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  /** How many baskets stand here that only the people they were given to may open. Optional (no default), as `worker`. */
  onlyNamed: z.number().int().optional(),
})
export type BasketHome = z.infer<typeof basketHomeSchema>

/** `POST /floor/session/department`: the department, the station taken (one active station of its kind), or the names to choose. */
export const departmentPickedSchema = z.object({
  department: departmentLookSchema,
  station: z.object({ id: z.string(), name: z.string() }).nullable(),
  choose: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type DepartmentPicked = z.infer<typeof departmentPickedSchema>

/**
 * `POST /production/scans`'s answer as the dock reads it: `moved` = a second Done wrote a forward move (no scan, no pay). owr-s5-11:
 * `movedGroupId` = that move's group (null or absent: no move); the Undo bar takes the Done back as that move. `countAsked`: something in a
 * basket that came back is bad: the team leader has the new count, the basket stays until their yes.
 */
const reportAnswerSchema = z.object({ scan: z.object({ id: z.string(), serverTime: z.string() }).nullable().optional(), replayed: z.boolean().optional(), moved: z.boolean().optional(), movedGroupId: z.string().nullable().optional(), countAsked: z.boolean().optional() })
export type ReportAnswer = z.infer<typeof reportAnswerSchema>

/** `POST /production/baskets/move` (fl2): how many moved, how many stay and why. */
const moveAnswerSchema = z.object({ groupId: z.string(), moved: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()) })
export type MoveAnswer = z.infer<typeof moveAnswerSchema>

// ---- the calls -----------------------------------------------------------------------------------------------------------------

export const BASKET_HOME_PATH = '/production/baskets/home'

/** One basket by its scanned code (or its id). `scanned`: the code came from a scan (the server words "another department" so). */
export function fetchBasket(api: ApiClient, code: string, scanned: boolean): Promise<TaskOutcome<BasketRead>> {
  return floorRead(api, `/production/baskets/${seg(code)}`, { query: scanned ? { via: 'scan' } : {}, schema: basketReadSchema })
}

const ofPageSchema = z.object({ number: z.string(), baskets: z.array(rowSchema) })
export type PageBaskets = z.infer<typeof ofPageSchema>

/** The baskets made from a printed design page: the code on the page is its work order's number (`GET /production/baskets/of-page`). */
export function fetchPageBaskets(api: ApiClient, number: string): Promise<TaskOutcome<PageBaskets>> {
  return floorRead(api, '/production/baskets/of-page', { query: { number }, schema: ofPageSchema })
}

export function fetchBasketHome(api: ApiClient): Promise<TaskOutcome<BasketHome>> {
  return floorRead(api, BASKET_HOME_PATH, { schema: basketHomeSchema })
}

/** The phone's "where am I" (lead settle 2): the department, and with several stations the one chosen. Online only. */
export function pickDepartment(api: ApiClient, departmentId: string, stationId?: string): Promise<TaskOutcome<DepartmentPicked>> {
  return floorWrite(api, 'POST', '/floor/session/department', { body: { departmentId, ...(stationId ? { stationId } : {}) }, schema: departmentPickedSchema })
}

const passAnswerSchema = z.object({ bundleId: z.string(), passes: z.array(z.object({ code: z.string(), reason: z.string() })) })

/**
 * owr-s5-pr2a (BLOCKS.md C12, C13, C19): the team leader's (or inspector's) pass of what holds this basket at the step it stands at —
 * `POST /production/baskets/:bundleId/pass` with the reason (the floor's "Do it anyway" window), keyed by the act's client id (the same
 * one on a try again). Online only: a pass is never queued. A customer's pause is the kit's hard stop (`check/CUSTOMER_PAUSE`): said as
 * the refusal CUSTOMER_PAUSE in the floor's words, which a plain conflict could not.
 */
export async function passBasket(api: ApiClient, bundleId: string, body: { readonly clientEventId: string; readonly override: OverrideInput }): Promise<TaskOutcome<z.infer<typeof passAnswerSchema>>> {
  try {
    await api.get('/auth/csrf')
    return { ok: true, value: await api.request('POST', `/production/baskets/${seg(bundleId)}/pass`, { body, schema: passAnswerSchema, idempotencyKey: body.clientEventId }) }
  } catch (error) {
    if (isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'check/CUSTOMER_PAUSE')) return { ok: false, problem: { kind: 'refused', code: 'CUSTOMER_PAUSE', message: '', fix: null } }
    return { ok: false, problem: taskProblemOf(error) }
  }
}

/**
 * Done (and Passed, Packed): today's REPORT of the whole basket as good at the step it is at — online first, kept on the phone under
 * the same id when the network fails (floor-sync `production.scan.report`, as the Operation screen sends it). owr-s5-26 step 2 (look
 * F6 (3)): `note` — the departments it goes from → to, kept on this device for My record when it went at once (never sent).
 * owr-s5-ov-c2a (C35): `clientEventId` — the report's client id when the page made it (a refused Done is sent again under it with the
 * team leader's override); absent: a new one.
 * Video build PR-4 (2026-12-20): the report follows what the phone kept for the same basket — its quality ticks first (the office holds
 * the report while a required step is open, CHECKLIST_OPEN): online they are sent and answered before the try; not answered (no network)
 * → the report is kept behind them, in order (online-first.ts `after`).
 */
export function reportDone(api: ApiClient, queue: KeepsActions, online: boolean, body: { readonly code: string; readonly workOrderOperationId: string; readonly good: number; readonly scrap?: readonly unknown[]; readonly rework?: readonly unknown[] }, note?: SentNote, clientEventId?: string) {
  return onlineFirst(queue, {
    online,
    kind: 'production.scan.report',
    payload: body,
    after: (item) => item.payload.code === body.code,
    attempt: (clientScanId) => floorWrite(api, 'POST', '/production/scans', { body: { ...body, clientScanId }, schema: reportAnswerSchema, idempotencyKey: clientScanId }),
    ...(note ? { note } : {}),
    ...(clientEventId ? { clientEventId } : {}),
  })
}

const photoNoteAnswer = z.object({ messageId: z.string().nullable().optional() }).passthrough()

/**
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C64) — the Photo button's note (`production.floorNote.post`, photo/model.ts
 * photoNotePayload) as ONE try at the office under its client id (the note's key). `override`: a work order's thread closed in the office
 * (409 `override/THREAD_CLOSED`) passed with the reason — the same note, the same id; never queued (the queue carries no override).
 */
export function photoNoteTry(api: ApiClient, payload: Readonly<Record<string, unknown>>, clientEventId: string, override?: OverrideInput): Promise<TaskOutcome<z.infer<typeof photoNoteAnswer>>> {
  const { workOrderId, ...note } = payload
  return floorWrite(api, 'POST', `/production/floor-notes/work-orders/${seg(String(workOrderId))}`, { body: { ...note, clientEventId, ...(override ? { override } : {}) }, schema: photoNoteAnswer, idempotencyKey: clientEventId })
}

/**
 * owr-ov-c5c6-web (C64): the Photo button's note online first — the photo went up already, so the office answers at once (a closed
 * thread asks "Do it anyway…"); a network failure keeps the note on the phone under the SAME id, as before (floor-sync).
 */
export function sendPhotoNote(api: ApiClient, queue: KeepsActions, online: boolean, payload: Readonly<Record<string, unknown>>, clientEventId: string) {
  return onlineFirst(queue, { online, kind: 'production.floorNote.post', payload, clientEventId, attempt: (id) => photoNoteTry(api, payload, id) })
}

/** A move by hand as the phone sends it (the client id is the try's, online-first.ts). */
export type MoveBody = {
  readonly bundleIds: readonly string[]
  readonly toOperationId: string | null
  readonly kind: 'FORWARD' | 'BACK' | 'TAKEN_HERE'
  readonly reason?: 'REDO' | 'MISTAKE' | 'OTHER'
  readonly note?: string
}

/**
 * A move by hand (fl2's command): Take it here (TAKEN_HERE), Quality's "Not good: send back" (BACK, REDO), the Steps window (FORWARD;
 * BACK with its reason), Change all (one call per target step). Online first, kept on the phone under the same id when the network
 * fails (floor-sync `production.baskets.move`, as the dock's Done). A kept move has no group yet: the sync's answer names it
 * (`QueueItem.result.id`), and the Undo bar reads it there. owr-s5-26 step 2 (look F6 (3)): `note` — one basket's code and the
 * departments it goes from → to, kept on this device for My record when it went at once (never sent: the body is the same).
 * owr-s5-26 step 12: (or a Change all move's baskets) — kept only when EVERY basket moved: a basket that stays went nowhere, and the answer
 * does not say which one stayed, so then My record keeps its one "Moved" row, as before (`movedNoteOf`).
 * Fix round 21 Dec (FR-5, R3 #1): `after` — what the move must follow of the actions kept on the phone (as Done: online-first.ts `after`).
 * Quality's "Not good: send back" follows the basket's quality ticks (`ticksOf`): online they are sent and answered first; not answered
 * (no network) → the move is kept behind them, and the queue sends them in order. Absent: the move goes at once.
 */
export function moveBaskets(api: ApiClient, queue: KeepsActions, online: boolean, body: MoveBody, note?: SentNote, after?: (item: QueueItem) => boolean) {
  return onlineFirst(queue, {
    online,
    kind: 'production.baskets.move',
    payload: body,
    ...(after ? { after } : {}),
    attempt: (clientEventId) => floorWrite(api, 'POST', '/production/baskets/move', { body: { ...body, clientEventId }, schema: moveAnswerSchema, idempotencyKey: clientEventId }),
    ...(note ? { note: (answer: TaskOutcome<MoveAnswer>) => movedNoteOf(answer, note) } : {}),
  })
}

/** Fix round 21 Dec (FR-5, R3 #1): a basket's quality ticks kept on the phone — what its send back must follow. */
export const ticksOf =
  (code: string) =>
  (item: QueueItem): boolean =>
    item.kind === 'production.checklist.tick' && item.payload.code === code

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C42): a move sent ONLINE ONLY, under the client id the screen made —
 * the team leader's Ready to ship before the last report (never queued: the office would answer a kept one with a conflict). Refused with
 * the override kit's PACK_FIRST, "Ready to ship anyway" sends the SAME body under the SAME id again with `override` (no receipt is
 * written for a refused act, so the id is free).
 */
export function moveBasketsOnline(api: ApiClient, body: MoveBody, clientEventId: string, override?: OverrideInput): Promise<TaskOutcome<MoveAnswer>> {
  return floorWrite(api, 'POST', '/production/baskets/move', { body: { ...body, clientEventId, ...(override ? { override } : {}) }, schema: moveAnswerSchema, idempotencyKey: clientEventId })
}

/** owr-s5-26 step 12: a move's note for My record — whole when every basket moved, else nothing (the row says "Moved" only). */
export const movedNoteOf = (answer: TaskOutcome<MoveAnswer>, note: SentNote): SentNote => (answer.ok && answer.value.moved > 0 && answer.value.stay === 0 ? note : {})

const undoAnswerSchema = z.object({ undone: z.number().int(), stay: z.number().int() })
export type UndoAnswer = z.infer<typeof undoAnswerSchema>

/**
 * Undo a move (one basket or many: its group). The own move while nobody moved it since; another person's: the team leader. Online
 * first, kept on the phone when the network fails (floor-sync `production.baskets.moveUndo`, which carries the group).
 */
export function undoMove(api: ApiClient, queue: KeepsActions, online: boolean, groupId: string) {
  return onlineFirst(queue, {
    online,
    kind: 'production.baskets.moveUndo',
    payload: { groupId },
    attempt: (clientEventId) => floorWrite(api, 'POST', `/production/baskets/moves/${seg(groupId)}/undo`, { body: { clientEventId }, schema: undoAnswerSchema, idempotencyKey: clientEventId }),
  })
}

/** `POST /production/scans/:scanId/undo`'s answer as the bar reads it: the UNDO the office wrote. */
const doneUndoAnswerSchema = z.object({ scan: z.object({ id: z.string() }), replayed: z.boolean().optional() })

/**
 * owr-s5-10 step 2 — Undo a Done: the server's own take-back of a report (the scans' UNDO: the own last report on this phone, inside
 * its Undo time, while the next step has not taken the basket). Online first, kept on the phone when the network fails (floor-sync
 * `production.scan.undo` with the report's id, as the Operation screen sends it; the same client id, so one action either way).
 */
export function undoDone(api: ApiClient, queue: KeepsActions, online: boolean, scanId: string) {
  return onlineFirst(queue, {
    online,
    kind: 'production.scan.undo',
    payload: { scanId },
    attempt: (clientScanId) => floorWrite(api, 'POST', `/production/scans/${seg(scanId)}/undo`, { body: { clientScanId }, schema: doneUndoAnswerSchema, idempotencyKey: clientScanId }),
  })
}

const routeAnswerSchema = z.object({ groupId: z.string(), changed: z.number().int(), stay: z.number().int(), warnings: z.array(z.string()).optional().default([]) })
export type RouteAnswer = z.infer<typeof routeAnswerSchema>

/** For whom a route change is: baskets (one, or the ones chosen), or all baskets of an order. */
export type RouteTarget = { readonly bundleIds: readonly string[] } | { readonly salesOrderId: string }

/** Change the route (the team leader; online only): skip, put back, add a step before the last, with one reason. */
export function changeRoute(api: ApiClient, target: RouteTarget, edits: readonly { readonly kind: 'SKIP' | 'PUT_BACK' | 'ADD'; readonly operationId?: string; readonly departmentId?: string }[], reason: 'NOT_NEEDED' | 'REDO' | 'CUSTOMER' | 'OTHER'): Promise<TaskOutcome<RouteAnswer>> {
  return floorWrite(api, 'POST', '/production/baskets/route', { body: { ...target, edits, reason }, schema: routeAnswerSchema })
}

/** Back to the normal route (one basket, the chosen ones, or the order). */
export function normalRoute(api: ApiClient, target: RouteTarget): Promise<TaskOutcome<{ readonly changed: number }>> {
  return floorWrite(api, 'POST', '/production/baskets/route/normal', { body: target, schema: z.object({ changed: z.number().int() }) })
}

/** One person of the team: `key` is the worker the give names; the name only where the site names workers (worker-gate). */
// owr-s5-f3 (look18 N2): `elsewhere` — works another team's basket now (never named); absent from an older API: false.
// S5 N25: `working` / `given` — the codes of the team's baskets this person works on and was given today (never a count); `signedIn`:
// on a floor device today (null: the site names nobody). Optional (no default): an older server sends none (the team row then says
// only what `holds` says), and a fixture of another screen need not.
const teamPersonSchema = z.object({
  key: z.string(),
  name: z.string().nullable(),
  holds: z.object({ bundleId: z.string(), code: z.string() }).nullable(),
  elsewhere: z.boolean().optional(),
  working: z.array(z.string()).optional(),
  given: z.array(z.string()).optional(),
  signedIn: z.boolean().nullable().optional(),
  signedInAt: z.string().nullable().optional(),
})
export type TeamPerson = z.infer<typeof teamPersonSchema>

/** S5 N25: who a basket of the team is given to today, and the give (its Take back and its Undo name it). `by` null: the office. */
const givenToSchema = z.object({ name: z.string(), mine: z.boolean(), assignmentId: z.string(), version: z.number().int(), wholeStep: z.boolean(), at: z.string().nullable().optional(), by: z.string().nullable().optional() })
/** `due`: the promised day; `since`: when it came to the step it is at (null: it stands there since it was printed). An older server sends neither. */
const teamRowSchema = rowSchema.extend({ givenTo: givenToSchema.nullable().optional(), due: z.string().nullable().optional(), since: z.string().nullable().optional() })
export type TeamRow = z.infer<typeof teamRowSchema>

/** owb-fl-lm8 (look row 17): the order's group head — its subject, its office number, its promised day (each absent: not shown). */
const teamOrderSchema = z.object({
  salesOrderId: z.string().nullable(),
  customerCode: z.string().nullable().transform((code) => code ?? ''),
  picture: rowPictureSchema,
  baskets: z.array(teamRowSchema),
  subject: z.string().nullable().optional(),
  number: z.string().nullable().optional(),
  due: z.string().nullable().optional(),
  /** No team has this order: every team leader of the site lists it and may give its baskets (an older server: absent). */
  noTeam: z.boolean().optional(),
})
export type TeamOrder = z.infer<typeof teamOrderSchema>

const teamShareSchema = z.object({ bundleId: z.string(), /** `people[].key`. */ key: z.string().nullable(), /** They are not set up for this step: the give asks for a reason. */ unfit: z.boolean().optional() })
export type TeamShareRead = z.infer<typeof teamShareSchema>

/** The team leader's day: the moment of their shift, counts of the TEAM, proposals and lists. Never a number of one person. */
const leaderDaySchema = z.object({
  moment: z.enum(LEADER_MOMENTS),
  shift: z.object({ start: z.string(), end: z.string() }).nullable(),
  /** The site's day now (YYYY-MM-DD). */
  today: z.string(),
  here: z.number().int(),
  missing: z.number().int(),
  plan: z.object({ done: z.number().int(), open: z.number().int() }),
  shares: z.array(teamShareSchema),
  waits: z.number().int(),
  offers: z.array(z.object({ key: z.string(), away: z.boolean(), shares: z.array(teamShareSchema) })),
  /** The team's restricted baskets at their final check that nobody of Quality is named for today; absent: an older server. */
  toName: z.array(z.object({ kind: z.enum(['CHECK', 'IN_LINE', 'PACK']).default('CHECK'), bundleId: z.string(), code: z.string(), /** Nothing is cut yet: the two before are the work order's. */ uncut: z.boolean().optional(), /** Who was named is not signed in now. */ away: z.boolean().optional(), /** The quality step the give names; absent: an older server. */ operationId: z.string().optional(), people: z.array(z.object({ key: z.string(), name: z.string() })) })).default([]),
  mayBeLate: z.array(z.object({ bundleId: z.string(), why: z.enum(MAY_BE_LATE_WHYS), then: z.array(departmentLookSchema) })),
  late: z.array(z.object({ id: z.string(), bundleId: z.string(), whole: z.boolean(), code: z.string(), days: z.number().int(), reason: z.enum(['MATERIAL', 'MACHINE', 'PEOPLE', 'REDO']), state: z.string(), /** Told by this leader. */ mine: z.boolean().optional(), day: z.string().nullable(), toldAt: z.string(), answeredAt: z.string().nullable() })),
})
export type LeaderDayRead = z.infer<typeof leaderDaySchema>

const handoverNoteSchema = z.object({ id: z.string(), version: z.number().int().optional(), shiftDate: z.string(), shiftLabel: z.string(), topics: z.array(z.string()), text: z.string().nullable(), writtenAt: z.string(), voice: z.object({ fileId: z.string() }).nullable(), /** Another team's: its name. */ team: z.string().nullable(), mine: z.boolean(), /** When it was read, never by whom. */ seenAt: z.string().nullable() })
export type HandoverRead = z.infer<typeof handoverNoteSchema>

/** `GET /production/baskets/team` (floor.lead; server B's fl4): the leader's home. Numbers of the TEAM, never of one person. */
export const basketTeamSchema = z.object({
  team: teamSchema.nullable(),
  // S5 N25: + `given` (an older server: none)
  numbers: z.object({ working: z.number().int(), given: z.number().int().optional(), waiting: z.number().int(), late: z.number().int(), problem: z.number().int() }),
  forYou: z.array(forYouSchema),
  orders: z.array(teamOrderSchema),
  people: z.array(teamPersonSchema),
  /** People of the team not on the floor today: a count (a list is counted). */
  missing: z.preprocess((value) => (Array.isArray(value) ? value.length : value), z.number().int()).optional().default(0),
  /** owb-fl-lm4: `missing` is the leader's own number for today (− / + on the Team card), not the counted one. */
  missingSet: z.boolean().optional().default(false),
  /** owb-fl-lm4: the team's open "Ask the office for help" (until the office says Done), or null. */
  ask: z.object({ kind: z.enum(TEAM_ASK_KINDS), at: z.string() }).nullable().optional().default(null),
  doneToday: z.number().int(),
  /** S5 N27: the team has more baskets than one read carries (600): the tab says so in words. */
  more: z.boolean().optional(),
  /** What the leader before left for this one, and this leader's own note of the running shift. */
  handovers: z.object({ notes: z.array(handoverNoteSchema), mine: handoverNoteSchema.nullable(), /** When this leader's note of the shift before was read. */ readAt: z.string().nullable() }).optional(),
  /** The leader's day; null or absent (no team, an older server): the home as it was. */
  day: leaderDaySchema.nullable().optional(),
  /** owr-s5-6 (F3): + the note's id and its voice (an AUDIO file of the note; the Voice chip plays it). */
  handover: z
    .object({ id: z.string().optional(), writtenAt: z.string().nullable().optional(), topics: z.array(z.string()).optional().default([]), text: z.string().nullable().optional(), voice: z.object({ fileId: z.string() }).nullable().optional() })
    .nullable()
    .optional()
    .default(null),
})
export type BasketTeam = z.infer<typeof basketTeamSchema>

export function fetchTeam(api: ApiClient): Promise<TaskOutcome<BasketTeam>> {
  return floorRead(api, '/production/baskets/team', { schema: basketTeamSchema })
}

/**
 * S5 N25 — a hand act of the team leader (lib/team-hand/requests.ts: give · give a whole order · take back · Start for · Done for and
 * their Undos), sent once from this phone: the same paths, bodies and answers as the office's window.
 */
export function sendHand<T>(api: ApiClient, request: HandRequest<T>): Promise<TaskOutcome<T>> {
  return floorWrite(api, request.method, request.path, { ...(request.body ? { body: request.body } : {}), schema: request.schema, ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {}) })
}

/** No answer came back: the act may have gone or not, so it is sent again with the same key (lib/team-hand/act-keys.ts). */
export const answerLost = <T>(answer: TaskOutcome<T>): boolean => !answer.ok && (answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable')

/** S5 N25 — a give or a take back from a window: the same act after a lost answer keeps its key. */
export async function sendHandOnce<T>(api: ApiClient, keys: ActKeys, request: HandRequest<T>): Promise<TaskOutcome<T>> {
  const keyed = keys.keyed(request)
  const answer = await sendHand(api, keyed)
  keys.answered(keyed, answerLost(answer))
  return answer
}

/**
 * Do this first (floor.lead; server B's fl3): on or off; it puts the basket on top of the workers' lists. Online first, kept on the
 * phone when the network fails (floor-sync `production.baskets.flag`).
 */
export function setFirst(api: ApiClient, queue: KeepsActions, online: boolean, bundleIds: readonly string[], on: boolean) {
  const body = { bundleIds, kind: 'FIRST' as const, on }
  return onlineFirst(queue, {
    online,
    kind: 'production.baskets.flag',
    payload: body,
    attempt: (clientEventId) => floorWrite(api, 'POST', '/production/baskets/flags', { body: { ...body, clientEventId }, schema: z.unknown(), idempotencyKey: clientEventId }),
  })
}

export const LATE_DAYS = [1, 2, 3, 5] as const
export const LATE_REASONS = ['MATERIAL', 'MACHINE', 'PEOPLE', 'REDO'] as const
export type LateReason = (typeof LATE_REASONS)[number]

/**
 * Will be late (floor.lead; server B's fl3): sales reads it before the date slips. Online first, kept on the phone when the network
 * fails (floor-sync `production.baskets.late`).
 */
export function tellLate(api: ApiClient, queue: KeepsActions, online: boolean, bundleIds: readonly string[], days: (typeof LATE_DAYS)[number], reason: LateReason) {
  const body = { bundleIds, days, reason }
  return onlineFirst(queue, {
    online,
    kind: 'production.baskets.late',
    payload: body,
    attempt: (clientEventId) => floorWrite(api, 'POST', '/production/baskets/late', { body: { ...body, clientEventId }, schema: z.object({ warnings: z.array(z.object({ id: z.string() })) }), idempotencyKey: clientEventId }),
  })
}

/**
 * A tick of the quality check: today's checklist tick, kept on the phone first (floor-sync `production.checklist.tick`). `points`: the
 * points of the final check that stood on the screen, each good or (`NA_` before it) not on this garment. TAKEN_OFF: a tick by mistake,
 * off again, until the basket is passed.
 */
export function tickQuality(queue: KeepsActions, body: { readonly code: string; readonly workOrderOperationId: string; readonly stepCode: string; readonly points?: readonly string[]; readonly outcome?: 'TAKEN_OFF' }) {
  return queue.enqueue('production.checklist.tick', body)
}

const passAnswer = z.object({
  bundleId: z.string(),
  code: z.string(),
  released: z.boolean(),
  release: z.object({ id: z.string() }).nullable(),
  labels: z.object({ printed: z.number().int(), problem: z.string().nullable(), pdf: z.array(z.string()).optional() }),
})
export type PassAnswer = z.infer<typeof passAnswer>

/** The body of one press of "Passed and release" (or of a second person's "Release"): one client id for every try of it. */
export interface PassBody {
  readonly clientEventId: string
  readonly workOrderOperationId?: string
  readonly notMakerStatement?: true
}

/**
 * Passed and released in one press (`POST /production/baskets/:bundleId/pass-and-release`): the step's report, the signed check from the
 * person's own ticks, the garment labels, the release. ONLINE only, never kept on the phone: it is a signature. The API asks the person's
 * PIN (403 `stepUp`), then the same body goes again.
 */
export async function passAndRelease(api: ApiClient, bundleId: string, body: PassBody): Promise<TaskOutcome<PassAnswer>> {
  const answer = await floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/pass-and-release`, { body, schema: passAnswer, idempotencyKey: body.clientEventId, limitMs: ANSWER_MS })
  if (!answer.ok) return answer
  // The release stands, whatever becomes of the file: a label that did not come is said, and is printed again from the garment's card.
  const { labels } = answer.value
  const { release, code } = answer.value
  const came = await printGarmentLabels(api, labels.pdf, release ? { of: `release:${release.id}`, name: basketNameOf(code), count: labels.printed } : null).then(() => true, () => false)
  return came ? answer : { ok: true, value: { ...answer.value, labels: { ...labels, problem: labels.problem ?? 'pdf' } } }
}

/** The quick undo of the own release, before the next step is reported: online only (the office alone knows if it is still in time). */
export function undoRelease(api: ApiClient, bundleId: string, body: { readonly clientEventId: string; readonly releaseId: string }): Promise<TaskOutcome<unknown>> {
  return floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/release/undo`, { body, schema: z.unknown(), idempotencyKey: body.clientEventId })
}

/**
 * owr-a-ns5 (no-stops S5; BLOCKS C33): "No photo possible" — the team leader's tick of a photo step with the reason
 * (`override: { reason, codes: ['NO_PHOTO'] }`), `POST /production/checklists/tick` ONLINE, never the queue (no PIN offline). The API
 * then asks the person's own PIN (403 `stepUp` → `POST /floor/step-up` → this again, the SAME body and client id); with it, ONE
 * NOT_APPLICABLE tick with no photo meets the step (its audit row `overridden`).
 */
export function tickNoPhoto(api: ApiClient, body: { readonly code: string; readonly workOrderOperationId: string; readonly stepCode: string; readonly clientEventId: string }, override: OverrideInput): Promise<TaskOutcome<unknown>> {
  return floorWrite(api, 'POST', '/production/checklists/tick', { body: { ...body, override }, schema: z.unknown(), idempotencyKey: body.clientEventId })
}

const announced = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema })

/**
 * A quality photo (`POST /production/baskets/:bundleId/checklist/:stepCode/photo`, then `…/:fileId/complete`): announced with its
 * size and SHA-256, the bytes PUT to the store, then completed — the server sets the step's `OperationChecklistResult.fileId`.
 * Online only (a photo never queues).
 */
export async function uploadQualityPhoto(api: ApiClient, bundleId: string, stepCode: string, workOrderOperationId: string, photo: Blob): Promise<TaskOutcome<{ readonly fileId: string }>> {
  const base = `/production/baskets/${seg(bundleId)}/checklist/${seg(stepCode)}/photo`
  const bytes = await photo.arrayBuffer()
  const sha256 = await sha256Hex(bytes)
  const contentType = (photo.type || 'image/jpeg').split(';')[0]!.trim()
  const first = await floorWrite(api, 'POST', base, { body: { workOrderOperationId, originalName: `${stepCode}.jpg`, contentType, sizeBytes: bytes.byteLength, sha256 }, schema: announced })
  if (!first.ok) return first
  try {
    await putToStore(first.value.upload, bytes)
  } catch {
    return { ok: false, problem: { kind: 'unavailable' } }
  }
  // The tick the photo proves: one, once (fl1's contract: the step's operation and the device's id for the tick).
  const clientEventId = newIdempotencyKey()
  const done = await floorWrite(api, 'POST', `${base}/${seg(first.value.file.id)}/complete`, { body: { workOrderOperationId, clientEventId }, schema: z.object({ file: z.object({ id: z.string() }) }), idempotencyKey: clientEventId })
  return done.ok ? { ok: true, value: { fileId: done.value.file.id } } : done
}
