import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { LATE_REASONS, LATE_STATES } from '@nexus/factory-domain/production/baskets/signals'
import { FINAL_WAITS } from '@nexus/factory-domain/quality/release/final-waits'
import { LEADER_MOMENTS, MAY_BE_LATE_WHYS } from '@nexus/factory-domain/production/baskets/leader-day'
import { TEAM_ASK_KINDS } from '@nexus/factory-domain/production/baskets/team-day'
import { HANDOVER_TOPICS } from '@nexus/factory-domain/production/dispatch/handover'
// owr-s5-14: the For-you line's help call, the same shape as the worker's home.
import { forYouCallView, toMeasureView } from './contract'
import { basketPictureView } from './pictures-contract'
import { lateView } from '../late-view'

/**
 * The Baskets board, the leader's team home and From the floor (owb- order workflow, S5 fl4; `_owb-fl-common.md` § 3 "fl2 / fl4").
 * No money anywhere. The floor reads the customer's CODE only; the office reads its name, and only for a customer the reader
 * reaches (the brand wall: another customer's basket is not listed at all). A worker is named only where the site allows it
 * (the office: the people worker gate; the floor: the site's scanSubject). S2's order Production tab reads the board with
 * `salesOrderId`: keep this answer stable.
 */

export const departmentLook = output({
  id: id(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string(),
  tone: z.string(),
  icon: z.string(),
  nameI18n: z.record(z.string(), z.string()),
})

const teamLook = output({ id: id(), name: z.string(), pictureKind: z.string(), pictureIcon: z.string().nullable(), pictureColour: z.string().nullable() })

/** One basket as a row (the team home, the phone's lists). */
export const basketRow = output({
  bundleId: id(),
  code: z.string(),
  /** The picture of its own line (./pictures.ts); null: none. */
  picture: basketPictureView.nullable(),
  customerCode: z.string().nullable(),
  step: output({ operationId: id().nullable(), department: departmentLook.nullable() }),
  state: z.enum(['WAITING', 'WORKING', 'PAUSED']),
  flags: output({
    first: z.boolean(),
    late: z.boolean(),
    problem: output({ callId: id(), typeCode: z.string(), minutes: z.number().int(), escalated: z.boolean() }).nullable(),
    /** owb-fl-lm8 (G6): a "The design changed: …" note for the floor of its work order stands (seen or not stays on the device). */
    newDesign: z.boolean(),
  }),
  salesOrderId: id().nullable(),
  /** owb-fl-lm8 (G6): what the basket is — the product's name and the part it carries (factory-domain baskets/label); null: none. */
  label: z.string().nullable(),
  /** The size of its garments. */
  size: z.string(),
  /** Made to one person's measures: `size` is only where the pattern starts. The same shape as on the basket's page and its design. */
  toMeasure: toMeasureView.nullable(),
  /** owb-fl-lm8 (G6): its pieces when that is not one garment; null: one garment. */
  pieces: z.number().int().nullable(),
  /**
   * Who holds it now: a name only where the site allows it (the office: the people worker gate; the floor: scanSubject WORKER);
   * owb-fl-lm8 (G6): on the row too (it was the card's), `mine` for the reader's own (the office: always false).
   */
  worker: output({ name: z.string(), mine: z.boolean() }).nullable(),
  /** Sent back to be worked again (Quality's "Not good", the team leader's "Work again"), and not checked again yet: as the worker's home says it. */
  sentBack: z.boolean(),
  /** owr-s5-6 (F5; P/fsteps.js lbRow `restrictedW`): its order is restricted on the floor (need to know): the row's chip. */
  restricted: z.boolean(),
  /** A garment that came back and is mended: the row's "Repair" chip. */
  repair: z.boolean(),
  /** owr-s5-6 (F5; P/fsteps.js lbRow fHold): its work is on hold: ONE "On hold" chip in the place of the state (still not worked). */
  onHold: z.boolean(),
})

/**
 * S5 N25 (G1): a row of the team read — who it is given to today (a name only where the site names workers; `mine`: the leader), and the
 * give itself, so the row's take back knows it (POST /production/dispatch/assignments/:assignmentId/withdraw with `version`;
 * `wholeStep`: the give names no basket, it is taken back whole), `at` when (null: before the history began) and `by` the worker who gave
 * it (null: the office). null: given to nobody today.
 */
export const teamBasketRow = basketRow.extend({
  givenTo: output({ name: z.string(), mine: z.boolean(), assignmentId: id(), version: z.number().int(), wholeStep: z.boolean(), at: instant().nullable(), by: z.string().nullable() }).nullable(),
})

/** One basket as a board card: the row and its customer, team, progress and late warning (the worker is the row's). */
export const basketCard = basketRow.extend({
  /** The customer: its code always; its name only in the office for a reader who reaches it. */
  customer: output({ code: z.string().nullable(), name: z.string().nullable() }),
  team: teamLook.nullable(),
  /**
   * owr-s5-f4 (look18 N11; P ui.js:105 basketCard `basketTeamBadges`, P teams.js:41 teamsOfBasket): every team the basket is with — a split
   * basket its own team, a basket of two teams together both; in charge first ([]: no team yet). `team` stays the one the floor's chip
   * names.
   */
  teams: z.array(teamLook),
  /** "k of n": steps of its route done, of all. */
  progress: output({ done: z.number().int(), total: notMoney(z.number().int()) }),
  /** The floor's own "will be late", not answered yet. */
  late: output({ days: z.number().int(), reason: z.enum(LATE_REASONS), state: z.enum(LATE_STATES) }).nullable(),
  /** Late by the one rule every page asks (`flags.late` = this is not null): the promised day is over, or the floor says it will be. */
  lateBy: lateView.nullable(),
  /** The promised day that rule asks (the order's, else its work order's); null: none. */
  due: businessDate().nullable(),
  /** The office: it waits and nobody has it, at a site where a basket is given to a person; the floor's board says no (it knows its own gives). */
  nobody: z.boolean(),
  /**
   * owb-fl-lm11 (look rows 26, 28; P/ui.js basketCard `.bs` "customer · leather"): what the basket is made of — its cell's colourway's
   * name, as the order page says a line's Material; null: it names nothing (the card says "Leather not decided"). Never a price.
   */
  material: z.string().nullable(),
  /**
   * owr-ord-fin1 (P/rec.js:71 whereTable, the order page's "Progress by line": a line's basket and worker): the order line its cell
   * belongs to; null: no line. An id only, never a price.
   */
  salesOrderLineId: id().nullable(),
  /**
   * owr-s5-f3 (FLOOR finish plan row 20; the lead 12-03 (a)): someone works the basket now, but the site's PERFORMANCE gate is not open
   * (people/privacy/worker-gate), so `worker` is null by law — the order page says "Someone is on it", never who. False: nobody on it,
   * or the name is given; the floor never (it names per its scan subject).
   */
  workerHidden: z.boolean(),
  /**
   * owr-a-f8s (F8 row 30 "its step was set by hand · who · time"; P core.js:582, fsteps.js:105): its step was set by hand in the office —
   * its newest move that counts is an office person's and the basket still stands where it put it (a later floor move, a floor Done that
   * walks it on — unlike P, which keeps it — or the Undo of that move clears it). `by`: that office
   * person's name (an office account's display name; null: not named) — for the OFFICE reader only, never a worker's name. Null: not set
   * by hand; on the floor's board always (the floor names no office person: "Office").
   */
  hand: output({ by: z.string().nullable(), at: instant() }).nullable(),
  /**
   * owr-a-f8s (W6 "‹here› → ‹next› next"; P core.js:40 nextStage): the next department of ITS OWN route after the step it is at (a step
   * skipped for it is not on its route; the same department again is passed over). Null: Ready to ship next, or it stands there.
   */
  next: departmentLook.nullable(),
  /** owr-a-f8s (W6 "since dd/mm"): when it came to the step it is at (the hand move or the report that put it there); null: nothing moved it yet. */
  since: instant().nullable(),
  /**
   * owr-a-f8s (W16 "Quality check: n of m passed."): its route's quality step (INSPECTION) was reported and it is past it: true; not yet, or
   * taken past it by hand: false; null: its route has none.
   */
  qualityDone: z.boolean().nullable(),
  /** It was taken past its quality step by hand, with no check there. `by`: the office person who did (the OFFICE reader only); null: not named. */
  qualitySkipped: output({ by: z.string().nullable() }).nullable(),
  /** Its check is signed and its release waits (a paper, a second person). */
  waitsRelease: z.boolean(),
  /** Checked with a check of the whole order: that check is not signed yet (INSPECTION), or it passed and the release is missing (RELEASE). */
  finalWait: z.enum(FINAL_WAITS).nullable(),
})

export const boardContract = defineContract({
  querystring: input({
    /** team: the reader's team (floor) or `teamId`; floor: every basket in reach. Default: floor (office), team (a leader's phone). */
    scope: z.enum(['team', 'floor']).optional(),
    teamId: id().optional(),
    departmentId: id().optional(),
    salesOrderId: id().optional(),
    /** N33: the office's filter bar (factory-domain views/filters, BASKET_BOARD_FILTERS). The floor has none. */
    f: filterTerm(),
  }),
  response: {
    200: output({
      columns: z.array(output({ department: departmentLook, baskets: z.array(basketCard) })),
      readyToShip: z.array(basketCard),
      /** Baskets at a step of no department (an outside step): kept, never lost. */
      elsewhere: z.array(basketCard),
      /** The list was cut at its limit (oldest first). */
      more: z.boolean(),
      /** The office's "Give it to": the site's people by name, only where the worker gate lets names through; else null. */
      people: z.array(output({ workerId: id(), name: z.string() })).nullable(),
      asOf: instant(),
    }),
  },
})

/** The baskets of a printed design page (GET /production/baskets/of-page, ./of-page.ts): its code is the work order's number. */
export const ofPageContract = defineContract({
  querystring: input({ number: z.string().trim().min(1).max(60) }),
  response: { 200: output({ number: z.string(), baskets: z.array(basketRow) }) },
})

/** owb-fl-lm9: the office menu's number on Baskets board (GET /production/baskets/board/count, ./board.ts basketsOnBoard). */
export const boardCountContract = defineContract({
  response: {
    200: output({
      /** The baskets in the board's columns now (Ready to ship left out), in the reader's reach. */
      count: z.number().int(),
      asOf: instant(),
    }),
  },
})

const forYouItem = output({
  kind: z.enum(['CHANGED_DESIGN', 'ANSWER', 'SOLVED', 'HANDOVER', 'PROBLEM', 'ASK']),
  bundleId: id().nullable(),
  code: z.string().nullable(),
  words: z.string(),
  at: instant(),
  /** owb-fl-lm8 (look rows 1, 17): the basket's picture (./pictures.ts); null: none, or no basket. */
  picture: basketPictureView.nullable(),
  /** owr-s5-14 (W-83, W-19): a PROBLEM or ASK line's help call, so the leader answers it on the line (./contract.ts forYouCallView); null on a HANDOVER line. */
  call: forYouCallView.nullable(),
  /** owr-s5-19 step 12 (W-82 (1)): a CHANGED_DESIGN line's note id; a HANDOVER line's note (its "Seen" is told to its writer) (the device's "Got it" hides the line; ./contract.ts homeView). */
  noteId: id().nullable().optional(),
  /** … and the version of the words shown: "Seen" is of these words only. */
  noteVersion: z.number().int().optional(),
})

const teamShare = output({ bundleId: id(), /** Who is proposed (`people[].key`); null: nobody here can be, the leader picks. */ key: id().nullable(), /** They are not set up for this step: the give asks for a reason. */ unfit: z.boolean() })

/** The team leader's day (./leader-day.ts): counts of the TEAM, proposals and lists; never a number of one person. */
const leaderDayView = output({
  moment: z.enum(LEADER_MOMENTS),
  /** The shift the leader is in; null: none near. */
  shift: output({ start: instant(), end: instant() }).nullable(),
  today: businessDate(),
  here: z.number().int(),
  missing: z.number().int(),
  /** The team's own baskets for today: finished today, and promised for today or before and still open. */
  plan: output({ done: z.number().int(), open: z.number().int() }),
  /** Who could take the baskets nobody has (the most urgent, one phone screen); `waits`: how many wait in all. */
  shares: z.array(teamShare),
  waits: z.number().int(),
  /** The baskets of a person, proposed to the others; `away`: not signed in today. */
  offers: z.array(output({ key: id(), away: z.boolean(), shares: z.array(teamShare) })),
  mayBeLate: z.array(output({ bundleId: id(), why: z.enum(MAY_BE_LATE_WHYS), /** The departments that still follow. */ then: z.array(departmentLook) })),
  /** The team's restricted orders that nobody of Quality is named for today: one row an order, the step to give, and who is here to be named (./named-checks.ts). */
  toName: z.array(output({ /** CHECK: a basket waits for its final check; IN_LINE: only the checks on the line; PACK: an open box that nobody is named to pack (./named-packers.ts). */ kind: z.enum(['CHECK', 'IN_LINE', 'PACK']), bundleId: id(), code: z.string(), /** Nothing is cut yet: the two before are the work order's. */ uncut: z.literal(true).optional(), /** Who was named is not signed in now; somebody else is here. */ away: z.literal(true).optional(), /** The order's quality step: the give names it, and no basket. None for a PACK: the give names the basket. */ operationId: id().optional(), people: z.array(output({ key: id(), name: z.string() })) })),
  /** "Will be late" on the team's baskets: waiting for the office, or answered in the last two days. `whole`: said of the whole work order. */
  late: z.array(output({ id: id(), bundleId: id(), whole: z.boolean(), code: z.string(), days: z.number().int(), reason: z.enum(LATE_REASONS), state: z.enum(LATE_STATES), /** Told by this leader: it may be taken back while it is OPEN. */ mine: z.boolean(), /** The promised day now. */ day: businessDate().nullable(), toldAt: instant(), answeredAt: instant().nullable() })),
})

const handoverForLeader = output({
  id: id(),
  shiftDate: z.string(),
  shiftLabel: z.string(),
  topics: z.array(z.enum(HANDOVER_TOPICS)),
  text: z.string().nullable(),
  /** When these words were saved. */
  writtenAt: instant(),
  version: z.number().int(),
  voice: output({ fileId: id() }).nullable(),
  /** The team that wrote it, when it is another one. */
  team: z.string().nullable(),
  mine: z.boolean(),
  /** When it was read; never by whom. */
  seenAt: instant().nullable(),
})

export const teamContract = defineContract({
  response: {
    200: output({
      team: teamLook.extend({ lineId: id().nullable() }).nullable(),
      /** The sentence when there is nothing to show (no team led, or no order given to the team yet); null otherwise. */
      empty: z.string().nullable(),
      /** S5 N27: five tiles of the TEAM (factory-domain baskets/board teamTiles): `given` apart from `waiting`; they add up with `working`. */
      numbers: output({ working: z.number().int(), given: z.number().int(), waiting: z.number().int(), late: z.number().int(), problem: z.number().int() }),
      forYou: z.array(forYouItem),
      /**
       * The team's baskets by order. owb-fl-lm8 (look row 17): the order's group head — its subject (the order request's, as the
       * office's order page says it), its office number and its promised day; null where the order has none (no money, no name).
       */
      orders: z.array(
        output({
          salesOrderId: id().nullable(),
          customerCode: z.string().nullable(),
          picture: basketPictureView.nullable(),
          /** `due`: the promised day; `since`: when it came to the step it is at (null: it stands there since it was printed). */
          baskets: z.array(teamBasketRow.extend({ due: businessDate().nullable(), since: instant().nullable() })),
          subject: z.string().nullable(),
          number: z.string().nullable(),
          due: businessDate().nullable(),
          /** No team has this order: every team leader of the site lists it and may give its baskets. */
          noTeam: z.boolean(),
        }),
      ),
      /**
       * Who has what: the team's people and the basket they hold now (names only where the site names workers). owr-s5-f3 (look18 N2;
       * P fsteps.js:145 whoHas): `elsewhere` — the person holds no basket of this team but works one of ANOTHER team now (running or
       * paused); that basket is never named (no code, no fact of it: the other team's work stays its own, the lead 12-03). S5 N25 (G7):
       * `working` and `given` — the CODES of the team's baskets they work on and were given today (never a count of a person: Statuto
       * art. 4), `signedIn` — signed in on a device today, `signedInAt` — their first sign-in of today; empty and null where the site
       * names no worker.
       */
      people: z.array(output({ key: z.string(), name: z.string().nullable(), holds: output({ bundleId: id(), code: z.string() }).nullable(), elsewhere: z.boolean(), working: z.array(z.string()), given: z.array(z.string()), signedIn: z.boolean().nullable(), signedInAt: instant().nullable() })),
      /** Team members not signed in to any device now (a count, never who); owb-fl-lm4: the leader's own number for today once set. */
      missing: z.number().int(),
      /** owb-fl-lm4: `missing` is the leader's number for today (− / + on the Team card), not the counted one. */
      missingSet: z.boolean(),
      /** owb-fl-lm4: the team's open "Ask the office for help" (until the office says Done), or null. */
      ask: output({ kind: z.enum(TEAM_ASK_KINDS), at: instant() }).nullable(),
      /** Baskets of the team reported at their last step today. */
      doneToday: z.number().int(),
      /** owr-s5-6 (F3): + the note's topics and its newest voice (an AUDIO file of the note; played through …/voice/:fileId/download). */
      handover: output({ id: id(), shiftDate: z.string(), shiftLabel: z.string(), topics: z.array(z.enum(HANDOVER_TOPICS)), text: z.string().nullable(), writtenAt: instant(), voice: output({ fileId: id() }).nullable() }).nullable(),
      /** The notes left for this leader (another team's too, when that team had the shift before), and the one they wrote for the running shift. */
      handovers: output({ notes: z.array(handoverForLeader), mine: handoverForLeader.nullable(), /** When this leader's note of the shift before was read; never by whom. */ readAt: instant().nullable() }),
      /** The team has more baskets than one read lists (board-store BASKETS_MAX): the rows and the tiles are of the oldest ones (S5 N27: say it). */
      more: z.boolean(),
      /** The leader's day; null: they lead no team. */
      day: leaderDayView.nullable(),
    }),
  },
})

/**
 * owr-s5-29 step 1 (P fplus.js floorSec): + `started` (the order is past the factory's yes: the card is drawn), each photo's `what` (as
 * stored: the quality step's photo with its step's words, a floor note's step; null: nothing stored), each warning's `by` (who told,
 * behind the site's worker gate; null: "The floor") and `customerPhotos` (the photos the customer has: the floor's shared ones and the
 * order chat's; `fromChat` null where the reader may not read that chat). No money, no customer name.
 * owr-s5-29 step 2: `changes` ("Changed on the floor") left the answer — the design draws it under each line's route (S4's line routes).
 * owr-s5-32 step 4: + `mayDecide` — this reader may Share with the customer / Keep inside a floor photo of THIS order (the commands' own
 * rule: files.upload + files.manage, or orders.manage on the order); the web draws the two acts from it, never from the session.
 * owr-s5-37 step 2 (the lead d3 12-02, "B — follow the design", pick A; P fplus.js:195 `STG(m.step).en`): + each photo's `what.department`
 * — a STEP is the DEPARTMENT of the operation the floor named (S5's ONE step → department rule), as the floor's chips read it (this file's
 * `departmentLook`): the card draws its name in the reader's language (nameI18n[locale] || name); `words` is its stored name. QUALITY:
 * null. An operation with no department: `what` null. Additive: one field.
 */
export const fromTheFloorContract = defineContract({
  querystring: input({ salesOrderId: id() }),
  response: {
    200: output({
      started: z.boolean(),
      mayDecide: z.boolean(),
      photos: z.array(
        output({
          fileId: id(),
          src: z.string().nullable(),
          at: instant(),
          /** owr-s5-31 step 2: the basket's NAME as the floor says it ("B-0001J2": ./name basketNameOfCode), never its card code. */
          basketCode: z.string().nullable(),
          workOrderId: id(),
          shared: z.boolean(),
          /** owr-s5-29 step 4: the office kept it inside (StoredFile.keptInsideAt; stored, never page memory). */
          kept: z.boolean(),
          what: output({ kind: z.enum(['QUALITY', 'STEP']), words: z.string().nullable(), department: departmentLook.nullable() }).nullable(),
        }),
      ),
      /** owr-s5-31 step 2: `basketCodes` are the baskets' NAMES as the floor says them ("B-0001J2"), as each photo's `basketCode`. */
      late: z.array(output({ id: id(), days: z.number().int(), reason: z.enum(LATE_REASONS), state: z.enum(LATE_STATES), at: instant(), basketCodes: z.array(z.string()), version: z.number().int(), by: z.string().nullable() })),
      customerPhotos: output({ fromFloor: z.number().int().min(0), fromChat: z.number().int().min(0).nullable() }),
    }),
  },
})

/**
 * owr-s5-29 step 4 (the lead's pick A; P fplus.js:215 fphKeep): POST /production/baskets/from-the-floor/photos/:fileId/keep — the office
 * keeps one floor photo of the order inside, once (201 never: the photo exists; 200 with the answer, `replayed` on a resend of its key).
 */
export const keepPhotoContract = defineContract({
  params: input({ fileId: id() }),
  body: input({ salesOrderId: id() }),
  response: { 200: output({ photo: output({ fileId: id(), kept: z.boolean(), keptAt: instant() }), replayed: z.boolean() }) },
})

/**
 * owr-s5-32 step 2 (the lead d3 "RIGHTS = A"; P fplus.js:213 fphShare): POST /production/baskets/from-the-floor/photos/:fileId/share — the
 * named exception (./from-the-floor.ts shareFloorPhoto): ONE floor photo of the order shared with the order's own customer, once. The body
 * names the order only — never a party, a record or a sharing (a strict body: anything else is a 400). 201 a new share (its copy on the
 * order), 200 a resend of its key (`replayed`).
 */
const sharePhotoAnswer = output({ photo: output({ fileId: id(), shared: z.boolean(), copyFileId: id() }), replayed: z.boolean() })
export const sharePhotoContract = defineContract({
  params: input({ fileId: id() }),
  body: input({ salesOrderId: id() }),
  response: { 201: sharePhotoAnswer, 200: sharePhotoAnswer },
})

/** The answer to "will be late": KEPT the date holds, CHANGED the promise moved, also as a second answer; OPEN takes the answer back. */
export const lateAnswerContract = defineContract({
  params: input({ id: id() }),
  body: input({ state: z.enum(LATE_STATES), version: z.number().int().min(1).optional() }),
  response: { 200: output({ late: output({ id: id(), state: z.enum(LATE_STATES), answeredAt: instant().nullable() }), replayed: z.boolean() }) },
})
