import { z } from 'zod'
// owr-s5-c15-fold: the codes a basket's passes answer.
import { PASS_CODES } from '@nexus/factory-domain/production/baskets/pass'
import { businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { STEP_STATES } from '@nexus/factory-domain/production/baskets/steps'
// owr-s5-15 (W-19 (2)): who answers an ask on the basket's call flag.
import { heardOut } from '../calls/heard-contract'
import { ASK_TO_KINDS } from '@nexus/factory-domain/production/baskets/signals'
// owr-s5-42 (full list row 6): why the department pick took its station (HAND · ONLY · TEAM_LINE).
import { STATION_TAKEN_BY } from '@nexus/factory-domain/production/baskets/station-pick'
import { OWN_COLUMN_KINDS } from '@nexus/factory-domain/sales/own-columns/rules'
import { MAX_BASKETS_PER_ACT, MOVE_KINDS, MOVE_NOTE_MAX, MOVE_REASONS, ROUTE_EDIT_KINDS, ROUTE_REASONS } from '@nexus/factory-domain/production/baskets/moves'
import { fileView, presignedView } from '../../../platform/files/contract'
import { floorFileView } from '../../../platform/files/floor-view' // owr-f1-wall2
import { checkRights, checkStanding, checkWay } from './check-state-contract'
import { basketPictureView } from './pictures-contract'

/**
 * The basket on a phone (owb- order workflow, S5 fl1; LF _owb-fl-common.md § 3 "fl1" is the contract, the web builders write
 * their zod from it; `output()` strips unknown keys, so every field the web reads is here). A basket is a Bundle.
 *
 *   GET  /production/baskets/:bundleId            one basket: the scan card's facts (scans/views bundleCard, called) plus its
 *                                                 route and place (factory-domain production/baskets: the ONE pure pair), its
 *                                                 department against the phone's, its flags, hold, notes, history, rights.
 *                                                 `:bundleId` takes the basket's id OR its ticket's code (a scan opens it)
 *   GET  /production/baskets/home                 the worker's home: For you, In this department, Coming next
 *   POST /floor/session/department                the phone's "where am I": the department pick, and the station it takes
 *                                                 (owr-s5-42: the one on the team's line where the site has several; `takenBy`)
 *   POST /production/baskets/:bundleId/checklist/:stepCode/photo               a quality step's photo announced (presigned PUT)
 *   POST /production/baskets/:bundleId/checklist/:stepCode/photo/:fileId/complete  the photo confirmed AND the step ticked
 *                                                 with it (OperationChecklistResult.fileId: the row never changes, so the
 *                                                 photo is written with its tick)
 *
 * Fields beyond the § 3 sketch (asked by the web builders, owb-fl5/fl8): `picture.expiresAt`, `quality.steps`,
 * `flags.problem.spot`, `history`, `hold.fix`, `changedDesign.at`, `basket.team.picture`, `stationId` on the department pick.
 */

/** A department as every screen draws it (the base's useDepartments / DeptChip). */
export const departmentView = output({
  id: id(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string(),
  tone: z.string(),
  icon: z.string(),
  nameI18n: z.record(z.string(), z.string()),
})

/** A picture of the product on the design sheet (its front, its back). */
export const pictureView = output({ fileId: id(), src: z.string(), expiresAt: instant().nullable() })

/** Made to measure: never the measurements themselves (body data), only whether they were printed on a paper. */
export const toMeasureView = output({ paper: z.boolean() })

const callView = output({
  callId: id(),
  typeCode: z.string(),
  state: z.enum(['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED', 'CANCELLED']),
  minutes: z.number().int(),
  escalated: z.boolean(),
  /** The place on the basket's picture, 0-8 (a 3 x 3 grid), or null. */
  spot: z.number().int().nullable(),
  /** owr-s5-15 (W-19 (2)): who answers an ask — the person the worker picked in the Ask window, else by its code; null for a problem. */
  to: z.enum(ASK_TO_KINDS).nullable(),
  /** owr-s5-f2 (P fplus.js:50 ASK_STATE.cust): the office passed the ask to the customer (HelpCall.customerAskedAt); never who did. */
  withCustomer: z.boolean(),
  /** Sent from the device that reads it: "By mistake" takes it back. */
  mine: z.boolean().optional(),
  /** On the floor, while nobody comes: who has it on a screen now (../calls/heard.ts); null: not asked, or not known. */
  heard: heardOut.nullable(),
})

/**
 * owr-s5-14 (look/S5.md W-83, W-19, W-118; P/fplus.js fCallCards, P/fsteps.js fAskCards, P/fplus.js fnewsList) — the help call of a For-you
 * line: a PROBLEM or ASK line that waits carries its state and minutes (the team leader answers it right on the line: On my way · Solved,
 * I take it · Answered — today's call steps, one path); a SOLVED or ANSWER line carries its code, so the phone says the reason's words in
 * its own language, never the code. `by`: who asked, only where the site names workers (the call then carries the worker); null
 * otherwise and on the worker's own lines. No customer name, no price.
 */
export const forYouCallView = output({
  callId: id(),
  typeCode: z.string(),
  state: z.enum(['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED', 'CANCELLED']),
  minutes: z.number().int(),
  escalated: z.boolean(),
  /** The call names who called. False: nobody is named, so its news are of the place, for whoever stands there now. */
  named: z.boolean(),
  by: z.string().nullable(),
})
export type ForYouCallView = z.infer<typeof forYouCallView>

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6): who holds a basket now — a name only where the site names workers (scanSubject
 * WORKER; the office: the people worker gate), `mine` for the reader's own basket (the card says "Mine"). Null: nobody works it now, or the site names nobody.
 */
export const basketWorkerView = output({ name: z.string(), mine: z.boolean() })

/**
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 4; design plan.md § 5zi C; P/oplus.js custSays): one of the customer's own columns
 * on the basket's order line (factory-domain baskets/own-facts): a TEXT its words (the phone's "The customer says: …" line); a
 * YES_NO only a Yes ('yes': the chip reads the column's name); a CHOICE the choice; a NUMBER its text, never money; a DATE its day.
 */
export const basketOwnFactView = output({ columnId: id(), name: z.string(), kind: z.enum(OWN_COLUMN_KINDS), value: z.string(), /** Made to one person's measures: their name stood in it, and "…" stands there now. */ nameLeftOut: z.boolean().optional() })

export const WORK_STATES = ['WAITING', 'WORKING', 'PAUSED'] as const
export const HOLD_KINDS = ['HOLD', 'QUALITY_HOLD', 'FIRST_PIECE'] as const
/** owr-s5-c15-fold: the codes a pass answers (QUALITY_HOLD, WORK_ORDER_ON_HOLD, FIRST_PIECE_PENDING). */
export const PASS_CODE_LIST = [PASS_CODES.QUALITY_HOLD, PASS_CODES.WORK_ORDER_ON_HOLD, PASS_CODES.FIRST_PIECE_PENDING] as const
export const RESTRICTIONS = ['RESTRICTED', 'OTHER_TEAM'] as const
// owr-s5-6 (F2): + HELPED_OTHER_TEAM — a worker of another team took the basket ("Help: take it", ./help-take.ts).
export const HISTORY_KINDS = ['DONE', 'MOVED_FORWARD', 'MOVED_BACK', 'TAKEN_HERE', 'MOVE_UNDONE', 'STEP_SKIPPED', 'STEP_PUT_BACK', 'STEP_ADDED', 'ROUTE_NORMAL', 'HELPED_OTHER_TEAM'] as const
export const WHO_ON_FLOOR = ['YOU', 'OFFICE', 'DEPARTMENT', 'SYSTEM'] as const

export const basketView = output({
  /** A scan opened the page (`?via=scan`): the words of "another department" say so. */
  scanned: z.boolean(),
  /** The scan card's refusal (an old ticket, a closed work order); owr-s5-43 step 1: null for a work order ON HOLD (`hold` and `basket.onHold` say it). */
  refusal: output({ code: z.string(), message: z.string() }).nullable(),
  basket: output({
    id: id(),
    code: z.string(),
    quantity: z.number().int(),
    /** How many of them reached the step it is at: what a report here may count (never one that was counted bad before). */
    atStep: z.number().int(),
    /** A small-parts line: one basket holds every piece of the cell. */
    smallParts: z.boolean(),
    workOrderId: id(),
    workOrderNumber: z.string(),
    salesOrderId: id().nullable(),
    /** owb-fl-lm8 (look row 29): its order's office number (the office window shows it); null: no order. */
    salesOrderNumber: z.string().nullable(),
    /** The customer's CODE, never its name (factory-domain production/floor-customer); '' for no customer. */
    customerCode: z.string(),
    due: businessDate().nullable(),
    /**
     * owb-fl-lm8: `label` says what the basket is — the product's name and the part it carries (factory-domain baskets/label).
     * owb-fl-lm11 (look row 4): `leather` what it is made of — its cell's colourway's name, as the order page says a line's Material
     * (baskets/label basketMaterialOf); null: it names nothing, and the phone shows the open "Not decided yet".
     */
    /** `toMeasure`: made to one person's measures; its `size` is only the size the pattern starts from. */
    words: output({ size: z.string(), toMeasure: z.boolean(), colour: z.string(), label: z.string().nullable(), leather: z.string().nullable() }),
    team: output({ id: id(), name: z.string(), picture: output({ kind: z.enum(['LETTERS', 'ICON']), icon: z.string().nullable(), colour: z.string().nullable() }) }).nullable(),
    rush: z.boolean(),
    /** owb-fl-lm8 (G6): who holds it now (basketWorkerView: a name only where the site allows it); null on a restricted basket. */
    worker: basketWorkerView.nullable(),
    /** owb-fl-lm13 (look row 4): the line's own columns, in the order's column order (basketOwnFactView); [] on a restricted basket. */
    ownColumns: z.array(basketOwnFactView),
    /**
     * `words.toMeasure`, with whether the paper with the measures was printed; null: a size of the range. `measures`: OPEN, this person may read them here
     * now (POST …/measures); START_FIRST, once they have started the basket; null: they are on the paper. `nameLeftOut`: the person's name stood in the words
     * of this page, and "…" stands there now.
     */
    toMeasure: toMeasureView.extend({ measures: z.enum(['OPEN', 'START_FIRST']).nullable(), nameLeftOut: z.boolean() }).nullable(),
    /** owr-s5-6 (F5; P/floor.js floorBasket head `restrictedW`): its order is restricted on the floor (need to know) — the head's chip. */
    restricted: z.boolean(),
    /** A garment that came back and is mended: its repair's number, what is wrong with it and what is wanted, as they were written for the repair; never the office's own note, nor what a fitting found (measures of a body: `workWanted` null, they stand on the printed sheet). null: no repair. */
    repair: output({ number: z.string(), problem: z.string().nullable(), workWanted: z.string().nullable() }).nullable(),
    /** owr-s5-6 (F4; P/floor.js `nPh`): how many photos the floor sent about it (problems' photos, the Photo button's), a number only. */
    photos: z.number().int(),
    /**
     * owr-s5-43 step 1 (F5; P/floor.js:14 fState → fHold): its work order is on hold — the head's ONE "On hold" chip in the place of the
     * state. Such a basket answers as a basket (no `refusal`; `hold` says why) with every act held (`can`): it still cannot be worked.
     */
    onHold: z.boolean(),
  }),
  picture: basketPictureView.nullable(),
  route: output({
    /** The basket has a route of its own (a route edit stands). */
    own: z.boolean(),
    /** owr-s5-16 (look W-95; design core.js openStages): the departments "Add a step" may offer (what the site can do: route-edits.ts
     *  addableDepartments); [] for a reader who may not change the route. */
    addable: z.array(id()),
    steps: z.array(output({ operationId: id(), seq: z.number(), name: z.string(), department: departmentView.nullable(), state: z.enum(STEP_STATES), added: z.boolean() })),
  }),
  place: output({
    /** The step it is at; null: Ready to ship. */
    operationId: id().nullable(),
    how: z.enum(['SCANS', 'MOVE']),
    /** Made at print, no report and no move yet: "Waiting for the first step". */
    waitingFirst: z.boolean(),
  }),
  work: output({ state: z.enum(WORK_STATES), mine: z.boolean() }),
  here: output({ departmentId: id().nullable(), sameDepartment: z.boolean(), onRoute: z.boolean(), takeHereOperationId: id().nullable() }),
  /** Pick B: a hold still refuses the scan; the page says why and offers "Ask your team leader". */
  hold: output({ kind: z.enum(HOLD_KINDS), words: z.string(), fix: z.string() }).nullable(),
  /**
   * owr-s5-c15-fold (BLOCKS.md C12, C13, C19; the Owner's override rule of 12-03): the passes that let this basket work on here (a hold
   * of it or of its work order passed for it; its run's first piece run on), each with its reason; and `may`, the codes of what stands
   * in its way now that THIS reader may pass (POST /production/baskets/:bundleId/pass; [] for anyone else, never CUSTOMER_PAUSE).
   */
  passes: output({
    given: z.array(output({ code: z.enum(PASS_CODE_LIST), reason: z.string(), at: z.string() })),
    may: z.array(z.enum(PASS_CODE_LIST)),
  }),
  /** The newest "The design changed: …" note for the floor of its work order; `seen` lives on the device (always false here). */
  changedDesign: output({ words: z.string(), at: instant(), seen: z.boolean() }).nullable(),
  flags: output({
    /** "Do this first" stands. */
    first: z.boolean(),
    late: output({ days: z.number().int(), reason: z.enum(['MATERIAL', 'MACHINE', 'PEOPLE', 'REDO']) }).nullable(),
    problem: callView.nullable(),
    /**
     * The open ask; owr-s5-14 (walk 19 "you see Designer · Logo missing · Answered"; P/floor.js floorBasket `fasksOf`): with none open,
     * the newest answered one (state SOLVED), so the worker sees it answered.
     */
    ask: callView.nullable(),
    /** "An answer for you": the newest answered ask (its resolution note). owr-s5-14: `callId` — that ask (its words stand in its card). */
    answer: output({ callId: id(), words: z.string(), at: instant(), /** The pictures that came with it (../calls/answer-pictures.ts). */ pictures: z.array(output({ fileId: id(), src: z.string() })) }).nullable(),
  }),
  restricted: z.enum(RESTRICTIONS).nullable(),
  /**
   * owr-s5-15 (design P/floor.js:53, P/core.js:388): on a RESTRICTED basket, the one-tap "Ask the team leader" — the site's ACTIVE
   * ASK_ACCESS help-call type (`typeId` null: the site has none or switched it off; the lock then opens the Ask window as before) and
   * `asked`: this person's (or this device's) ask for the basket waits (the yellow "Asked" chip). null on every other basket.
   */
  access: output({ typeId: id().nullable(), asked: z.boolean() }).nullable(),
  /**
   * The check of the step it is at. owr-s5-43 step 5 (look W-85 (2); P/floor.js:72): only at the QUALITY step (an INSPECTION step:
   * `atQuality` true — the card, Passed, the send back), or at another step whose own REQUIRED steps hold its Done (the report's
   * checklist hold: `atQuality` false — the dock says Done); null anywhere else (a published instruction's optional steps at Stitching).
   */
  quality: output({
    operationId: id(),
    atQuality: z.boolean(),
    /** The points of the final check that this garment has not (factory-domain quality/final/on-garment): nobody is asked them. */
    notOnIt: z.array(z.string()),
    ticks: output({ required: z.number().int(), done: z.number().int() }),
    photos: output({ required: z.number().int(), done: z.number().int() }),
    steps: z.array(
      output({ code: z.string(), words: z.string(), icon: z.string().nullable(), required: z.boolean(), photo: z.boolean(), done: z.boolean(),
        /** A tick stands on it, whoever's (the final check counts only the signer's own: `done`). */
        ticked: z.boolean(),
        /** The points of the final check its tick answers (none: a plain step). */
        points: z.array(output({ code: z.string(), answer: z.enum(['GOOD', 'NOT_ON_IT']).nullable() })),
      }),
    ),
  }).nullable(),
  /** The final check of the basket: how it is done at this step (`way`), what this reader may do, and the check that stands. */
  check: output({ way: checkWay.omit({ inspectionId: true }).nullable(), rights: checkRights.nullable(), standing: checkStanding.nullable() }).nullable(),
  /**
   * Its product has a final inspection on a page of its own (quality/final/waits-inspection.ts): WAITS at the quality step, that inspection writes its
   * Done; NOT_CHECKED behind it, it goes back first. SIGN: checked on its own page, it came back to the quality step, and this reader may not sign it.
   * Null: none of them.
   */
  inspection: z.enum(['WAITS', 'SIGN', 'NOT_CHECKED']).nullable(),
  /** It is another team's, and the reader helps that team today (./helped-team.ts): it opens as their own. */
  helpsTeam: z.boolean(),
  /** Quality sent it back and it is not there again yet: what is wrong (the move's note), the first thing the step's person reads. */
  sentBack: output({ note: z.string().nullable() }).nullable(),
  /**
   * It came back and something was found bad: its new count at this step waits for a yes (`POST /production/scans/floor/corrections/:requestId/
   * approve` with `version`), and it stays until then. `mine`: this reader asked it, so another person answers. Null: none.
   */
  countWaits: output({ requestId: id(), version: z.number().int(), good: z.number().int(), scrap: z.number().int(), rework: z.number().int(), lines: z.array(output({ kind: z.enum(['SCRAP', 'REWORK']), reason: z.string(), quantity: z.number().int() })), mine: z.boolean() }).nullable(),
  /** The answer to the new count was no: count again, or press Done as it stands. */
  countRefused: z.boolean(),
  next: output({ operationId: id().nullable(), department: departmentView.nullable() }),
  /** The office's notes for the floor of its work order (read only); a note carries no file on the floor. */
  notes: z.array(output({ at: instant(), words: z.string(), fileIds: z.array(id()) })),
  /** What happened to the basket, in the floor's words: "You", "Office", a department, never a name (the base's floorFaceOf). */
  history: z.array(output({ at: instant(), what: z.enum(HISTORY_KINDS), operationId: id().nullable(), toOperationId: id().nullable(), who: output({ face: z.enum(WHO_ON_FLOOR), departmentNo: z.number().int().nullable() }) })),
  designPageHref: z.string().nullable(),
  // owr-s5-41: `takeOver` — Start on another worker's PAUSED basket takes it over (the team leader of its team: the terminal's START).
  // owr-a-ns5 (no-stops S5; BLOCKS C33): `noPhoto` — this reader may sign "No photo possible" on a photo step here (production.scan.override
  // at the work order's site; the reason, then the person's own PIN: POST /production/checklists/tick with `override`, online only).
  can: output({ start: z.boolean(), done: z.boolean(), moveForward: z.boolean(), moveBack: z.boolean(), route: z.boolean(), give: z.boolean(), flag: z.boolean(), late: z.boolean(), takeOver: z.boolean(), noPhoto: z.boolean() }),
})
export type BasketView = z.infer<typeof basketView>

export const basketContract = defineContract({
  params: input({ bundleId: z.string().trim().min(1).max(80) }),
  /** `via=scan`: a scan opened the page (the web's own note; nothing changes here). */
  querystring: input({ via: z.enum(['scan', 'tap']).optional() }),
  response: { 200: basketView },
})

// ---- the worker's home ---------------------------------------------------------------------------------------------------------

export const FOR_YOU_KINDS = ['CHANGED_DESIGN', 'ANSWER', 'SOLVED', 'HANDOVER', 'PROBLEM', 'ASK'] as const

export const homeRowView = output({
  bundleId: id(),
  code: z.string(),
  picture: basketPictureView.nullable(),
  customerCode: z.string(),
  step: output({ operationId: id().nullable(), department: departmentView.nullable() }),
  state: z.enum(WORK_STATES),
  /** `newDesign`: the floor got another design of its line (`picture.since`), or a "The design changed: …" note for its work order stands (seen or not stays on the device). */
  flags: output({ first: z.boolean(), late: z.boolean(), problem: z.boolean(), newDesign: z.boolean() }),
  /** owb-fl-lm8 (G6): what the basket is — the product's name (and the part it carries); null: no name (factory-domain baskets/label). */
  label: z.string().nullable(),
  /** owb-fl-lm8 (G6): its pieces when that is not one garment (small parts, a bundle above one); null: one garment. */
  pieces: z.number().int().nullable(),
  /** owb-fl-lm8 (G6): who holds it now (see basketWorkerView). */
  worker: basketWorkerView.nullable(),
  /** owr-s5-6 (F5; P/floor.js fbRow `restrictedW`): its order is restricted on the floor (shown only to who may see it): the chip. */
  restricted: z.boolean(),
  /** A garment that came back and is mended: the row's "Repair" chip. */
  repair: z.boolean(),
  /** owr-s5-6 (F5; P/floor.js fState → fHold): its work is on hold — ONE "On hold" chip in the place of the state (it still cannot be worked). */
  onHold: z.boolean(),
  /** S5 N25 (G1): the team leader gave it to this worker today ("Given to you"). */
  givenToYou: z.boolean(),
  /** The size of its garments (made to measure: only the size its pattern starts from). */
  size: z.string(),
  /** Made to measure for one rider (./to-measure.ts); `paper`: a paper with the measurements was printed. Null: a standard size. */
  toMeasure: toMeasureView.nullable(),
  /** It came back to be worked again (Quality's "Not good", the leader's "Work again") and has not gone on since. */
  sentBack: z.boolean(),
  /**
   * For who checks (quality.inspections.view): TO_CHECK it stands at the quality step, not checked yet; SECOND_PERSON its check is signed
   * and a second person must release it; RELEASE its check is signed and its release waits for something else (a paper). Null: anything else, and for every other reader.
   */
  check: output({ state: z.enum(['TO_CHECK', 'SECOND_PERSON', 'RELEASE']) }).nullable(),
})

export const homeView = output({
  department: departmentView.nullable(),
  /**
   * A HANDOVER line names no basket (bundleId and code null). owb-fl-lm8 (look row 1): `picture` — the basket's picture (its
   * order's, stamped for this site); null: none, or no basket. owr-s5-14: `call` — the line's help call (see forYouCallView); null on
   * a CHANGED_DESIGN or HANDOVER line. A CHANGED_DESIGN line's words come without the note's "The design changed:" prefix (the title says it).
   * owr-s5-19 step 12 (look row W-82 (1); P/fplus.js:89 chgOpen): a CHANGED_DESIGN line's `noteId` — the note's own id, the one the floor's
   * "Got it" marks on the device; the phone hides the line once it was got there (nothing comes back to the server). Absent on the others.
   */
  forYou: z.array(output({ kind: z.enum(FOR_YOU_KINDS), bundleId: id().nullable(), code: z.string().nullable(), words: z.string(), at: instant(), picture: basketPictureView.nullable(), call: forYouCallView.nullable(), noteId: id().nullable().optional() })),
  /** S5 N25 (G1): every basket given to this worker today, at any department (first on the phone); a basket here is in `here` too. */
  given: z.array(homeRowView),
  here: z.array(homeRowView),
  comingNext: z.array(homeRowView),
  /**
   * For who checks: `waits` — the baskets whose signed check waits for its release, wherever they stand; `released` — the releases this
   * person made today and that stand, newest first (`undo`: the quick undo is still open). Null for every other reader.
   */
  checks: output({
    waits: z.array(homeRowView),
    released: z.array(output({ releaseId: id(), bundleId: id(), code: z.string(), size: z.string(), garments: z.number().int(), releasedAt: instant(), undo: z.boolean() })),
  }).nullable(),
  /** How many baskets of another team wait in this department for hands ("Help: take it"): a number only, never which ones. */
  otherTeam: z.number().int().nonnegative(),
  /** The team this person helps today (./helped-team.ts): its baskets stand in these lists too. */
  helpsTeam: output({ id: id(), name: z.string() }).nullable(),
  /** How many baskets stand in this department that only the people they were given to may open: a number only, never which ones. */
  onlyNamed: z.number().int().nonnegative(),
})
export type HomeView = z.infer<typeof homeView>

export const homeContract = defineContract({ response: { 200: homeView } })

// ---- the department pick ---------------------------------------------------------------------------------------------------------

export const sessionDepartmentContract = defineContract({
  body: input({
    departmentId: id(),
    /** The second tap when `choose` listed several stations of the department at the site. */
    stationId: id().optional(),
  }),
  response: {
    200: output({
      department: departmentView,
      station: output({ id: id(), name: z.string() }).nullable(),
      /** owr-s5-42 (full list row 6): why the station was taken — HAND (the second tap), ONLY (the department's one station at the site),
       *  TEAM_LINE (the one on the line the worker works on now); null: none taken (`choose` lists the names, or the department has none). */
      takenBy: z.enum(STATION_TAKEN_BY).nullable(),
      /** Several stations and the team's line cannot tell which: their names, once (the window's "Which one?"); [] otherwise. */
      choose: z.array(output({ id: id(), name: z.string() })),
    }),
  },
})

// ---- the quality step's photo ------------------------------------------------------------------------------------------------------

const photoParams = input({ bundleId: id(), stepCode: z.string().trim().min(1).max(64).regex(/^\S+$/, 'A step code has no spaces.') })

export const photoAnnounceContract = defineContract({
  params: photoParams,
  body: input({
    workOrderOperationId: id(),
    originalName: z.string().trim().min(1).max(200),
    /** A picture only (the database refuses anything else as a step's photo). */
    contentType: z.string().trim().regex(/^image\//i, 'A step photo is a picture.'),
    sizeBytes: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Expected the SHA-256 in lower-case hex.'),
  }),
  // The answer of the files platform's announce (as floornotes'), with the photo step's reminder ("Keep faces out of the picture").
  response: { 201: output({ file: fileView, upload: presignedView, reminder: output({ code: z.string(), it: z.string(), en: z.string() }) }) },
})

export const photoCompleteContract = defineContract({
  params: input({ bundleId: id(), stepCode: photoParams.shape.stepCode, fileId: id() }),
  body: input({
    workOrderOperationId: id(),
    /** The device's id for the tick (A1 §3.8): one tick, once. */
    clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
    occurredAt: instant().optional(),
  }),
  // owr-f1-wall2: the floor's view of the file (platform/files/floor-view.ts; photo.ts completePhoto strips the office's columns).
  response: { 200: output({ file: floorFileView, tick: output({ id: id(), stepCode: z.string(), outcome: z.string(), fileId: id(), at: instant() }) }) },
})

// ---- owb-fl2: moves by hand, undo, route edits -------------------------------------------------------------------------------

const clientEventId = z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.')

/** POST /production/baskets/move (also the offline kind production.baskets.move's payload). */
export const moveBody = input({
  bundleIds: z.array(id()).min(1).max(MAX_BASKETS_PER_ACT),
  /** The step it goes to (a step of the baskets' work order); null: Ready to ship. */
  toOperationId: id().nullable(),
  /** The office: a department in the place of the step (toOperationId null): each basket goes to that department's step on its own route. */
  toDepartmentId: id().optional(),
  kind: z.enum(MOVE_KINDS),
  /** Required on BACK. */
  reason: z.enum(MOVE_REASONS).optional(),
  note: z.string().trim().min(1).max(MOVE_NOTE_MAX).optional(),
  clientEventId,
  occurredAt: instant().optional(),
  /** owr-s5-ov-c4 (C42): "Ready to ship anyway" — PACK_FIRST passed with a reason (the team leader's; the override kit). */
  override: overrideField().optional(),
})

export const moveContract = defineContract({
  body: moveBody,
  response: {
    200: output({ groupId: id(), moved: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()), baskets: z.array(output({ bundleId: id(), to: id().nullable() })) }),
    201: output({ groupId: id(), moved: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()), baskets: z.array(output({ bundleId: id(), to: id().nullable() })) }),
  },
})

/** POST /production/baskets/moves/:groupId/undo (the offline kind production.baskets.moveUndo carries the groupId too). */
export const undoBody = input({ clientEventId, occurredAt: instant().optional() })
export const undoQueuedBody = input({ groupId: id(), clientEventId, occurredAt: instant().optional() })

export const undoMovesContract = defineContract({
  params: input({ groupId: id() }),
  body: undoBody,
  response: {
    200: output({ groupId: id(), undone: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()) }),
    201: output({ groupId: id(), undone: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()) }),
  },
})

const targets = {
  bundleIds: z.array(id()).min(1).max(MAX_BASKETS_PER_ACT).optional(),
  /** Every open basket of the order (at most 50). */
  salesOrderId: id().optional(),
}

export const routeContract = defineContract({
  body: input({
    ...targets,
    /** SKIP / PUT_BACK name the step and its department (the department's step is taken in each basket's own route); ADD the department. */
    edits: z.array(input({ kind: z.enum(ROUTE_EDIT_KINDS), operationId: id().optional(), departmentId: id().optional() })).min(1).max(10),
    reason: z.enum(ROUTE_REASONS),
    note: z.string().trim().min(1).max(MOVE_NOTE_MAX).optional(),
  }),
  response: { 200: output({ groupId: id(), changed: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()), warnings: z.array(z.enum(['NO_QUALITY_LEFT'])) }) },
})

export const routeNormalContract = defineContract({
  body: input({ ...targets }),
  response: { 200: output({ groupId: id(), changed: z.number().int() }) },
})

/** The one Undo of a route change (or of "back to normal"): the act's `groupId`. */
export const undoRouteContract = defineContract({
  params: input({ groupId: id() }),
  response: { 200: output({ groupId: id(), undone: z.number().int(), stay: z.number().int(), stayWords: z.array(z.string()) }) },
})

// ---- owr-s5-20 step 7: the design sheet (look W-82 (3) c; P/ui.js:297 designSheetHTML) ------------------------------------------------

/** One measurement of the sheet: a point of measure of the approved spec, for the basket's size, in centimetres (a decimal string). */
export const designMeasureView = output({ code: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()), cm: z.string() })

/**
 * GET /production/baskets/:bundleId/design — what the design sheet holds and nothing else: the product's name and what the basket is,
 * its design (the file the line is made from), the product's Front and Back pictures (a file shared with the floor of the basket's site only; null: none), the measurements of the basket's
 * size (the work order's revision's APPROVED spec; none: an empty list), the details (product, material, size, pieces). No price, no
 * cost, no customer (not even the code: the sheet names none), no person.
 */
export const basketDesignView = output({
  bundleId: id(),
  code: z.string(),
  product: z.string().nullable(),
  label: z.string().nullable(),
  /** The design to make it from (./pictures.ts), whole: a PDF with all its pages. null: the floor has none. */
  design: basketPictureView.nullable(),
  front: pictureView.nullable(),
  back: pictureView.nullable(),
  measurements: z.array(designMeasureView),
  /** Made to one person's measures (null: a size of the range): body data, never in this answer. Then `measurements` is empty (the size's own table would be the wrong one). */
  toMeasure: toMeasureView.nullable(),
  /** owr-s5-20 step 16: `pieces` the ORDER LINE's quantity (P `it.qty`), a number only; null: the basket has no order line. */
  details: output({ product: z.string().nullable(), material: z.string().nullable(), size: z.string().nullable(), pieces: z.number().int().nullable() }),
})
export type BasketDesign = z.infer<typeof basketDesignView>

export const basketDesignContract = defineContract({
  params: input({ bundleId: z.string().trim().min(1).max(80) }),
  response: { 200: basketDesignView },
})
