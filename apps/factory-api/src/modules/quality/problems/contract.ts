import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { SUGGESTION_KINDS } from '@nexus/factory-domain/production/baskets/signals'
import { NCR_STAGES } from '@nexus/factory-domain/quality/ncr/rules'
import { PROBLEM_ANSWERS, PROBLEM_TABS } from '@nexus/factory-domain/quality/problems/rules'

/** The problems of the factory in one list, and their one answer (./read.ts, ./answer.ts). */

const named = output({ id: id(), name: z.string() })

const problemRow = output({
  id: id(),
  number: z.string(),
  version: z.number().int(),
  companyId: id(),
  siteId: id(),
  stage: z.enum(NCR_STAGES),
  tab: z.enum(PROBLEM_TABS),
  title: z.string(),
  description: z.string().nullable(),
  critical: z.boolean(),
  /** What it is about: the product, the material or the lot, with the size. */
  what: z.string().nullable(),
  styleId: id().nullable(),
  quantity: z.string(),
  uom: z.string(),
  workOrder: output({ id: id(), number: z.string() }).nullable(),
  basket: output({ id: id(), code: z.string() }).nullable(),
  customer: z.string().nullable(),
  supplier: z.string().nullable(),
  foundAt: z.string(),
  since: instant(),
  /** Who told it: an office person by name, a worker only where the site may name workers. */
  toldBy: z.string().nullable(),
  workerHidden: z.boolean(),
  owner: named.nullable(),
  mine: z.boolean(),
  photos: z.array(output({ fileId: id() })),
  /** Its goods are on hold until it is decided. */
  stopped: z.boolean(),
  /** The answer that stands, and whether it waits for the yes of a second person. */
  answered: output({ answer: z.enum(PROBLEM_ANSWERS).nullable(), words: z.string().nullable(), by: z.string().nullable(), mine: z.boolean(), at: instant(), waitsForYes: z.boolean(), done: z.boolean() }).nullable(),
  closedAt: instant().nullable(),
})

export const listProblemsContract = defineContract({
  querystring: input({ siteId: id().optional(), tab: z.enum(PROBLEM_TABS).default('TO_DECIDE') }),
  response: { 200: output({ problems: z.array(problemRow), more: z.boolean(), counts: output({ toDecide: z.number().int(), work: z.number().int() }), may: output({ raise: z.boolean() }) }) },
})

const params = input({ problemId: id() })

export const problemContract = defineContract({
  params,
  response: {
    200: output({
      problem: problemRow,
      answers: z.array(
        output({
          answer: z.enum(PROBLEM_ANSWERS),
          may: z.boolean(),
          /** Why it does not fit this problem. */
          held: z.enum(['NOT_IN_WORK', 'NOT_WHOLE', 'CRITICAL', 'NO_WORDS']).nullable(),
          /** Who may give it, when the reader may not. */
          ask: z.array(named),
        }),
      ),
      /** Where a repair can go back to: the steps of the work order, and the one proposed. */
      steps: z.array(output({ id: id(), name: z.string(), department: z.string().nullable(), proposed: z.boolean() })),
      /** The second person: who may say yes, and whether the reader may. */
      yes: output({ may: z.boolean(), who: z.array(named) }).nullable(),
      mayCarry: z.boolean(),
      mayTakeBack: z.boolean(),
      mayClose: z.boolean(),
      /** The reader may close problems (with a fresh code): an answer can close it in the same press. */
      closes: z.boolean(),
      closers: z.array(named),
      /** Something of the problem's own page is still open (an action somebody was given): it is finished there first. */
      openAction: z.boolean(),
    }),
  },
})

const state = output({ problemId: id(), state: z.enum(['WAITS_FOR_YES', 'DECIDED', 'CLOSED', 'TAKEN_BACK']), /** The rework it made, on the list of the work. */ reworkId: id().nullable() })

export const answerProblemContract = defineContract({
  params,
  body: input({
    answer: z.enum(PROBLEM_ANSWERS),
    words: z.string().trim().max(1000).optional(),
    /** REPAIR: the step it goes back to; left out: the one proposed. */
    stepId: id().optional(),
    /** Close it too when nothing is left (the closing signature: a fresh code). */
    close: z.boolean().default(false),
  }),
  response: { 200: state },
})
export const yesProblemContract = defineContract({ params, body: input({ close: z.boolean().default(false) }), response: { 200: state } })
export const carryProblemContract = defineContract({ params, body: input({ close: z.boolean().default(false) }), response: { 200: state } })
export const takeBackProblemContract = defineContract({ params, body: input({}), response: { 200: state } })
export const closeProblemContract = defineContract({ params, body: input({}), response: { 200: state } })

/** What is wrong, told in one window (./raise.ts). */
export const raiseProblemContract = defineContract({
  body: input({ siteId: id(), title: z.string().trim().min(3).max(200), words: z.string().trim().min(1).max(2000).optional(), code: z.string().trim().min(1).max(60).optional(), quantity: z.number().int().min(1).max(100_000).optional(), critical: z.boolean().default(false), stop: z.boolean().default(false) }),
  response: { 201: output({ problemId: id() }) },
})
export const mistakeProblemContract = defineContract({ params, body: input({}), response: { 200: output({ problemId: id() }) } })
export const againProblemContract = defineContract({ params, body: input({}), response: { 201: output({ problemId: id() }) } })

/** Everything that stands still because somebody stopped it (./stopped.ts). */
export const stoppedContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      holds: z.array(
        output({
          id: id(),
          version: z.number().int(),
          /** QUALITY: its own rules let it go. PLAIN, CUSTOMER: of a work order, let go in one press and put back in one. */
          kind: z.enum(['QUALITY', 'PLAIN', 'CUSTOMER']),
          siteId: id(),
          what: z.string(),
          goods: z.string().nullable(),
          workOrder: output({ id: id(), number: z.string() }).nullable(),
          customer: z.string().nullable(),
          reasonCode: z.string(),
          reason: z.string(),
          words: z.string().nullable(),
          since: instant(),
          owner: z.string().nullable(),
          problem: output({ id: id(), number: z.string() }).nullable(),
          mayLetGo: z.boolean(),
        }),
      ),
      more: z.boolean(),
      sees: output({ quality: z.boolean(), plain: z.boolean() }),
      at: instant(),
    }),
  },
})

/** What the floor tells the office (./told.ts). */
export const toldContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      told: z.array(
        output({
          id: id(),
          siteId: id(),
          kind: z.enum(SUGGESTION_KINDS),
          words: z.string().nullable(),
          voiceFileId: id().nullable(),
          at: instant(),
          /** Only when the worker sent it with their name. */
          name: z.string().nullable(),
          away: output({ at: instant(), by: z.string().nullable() }).nullable(),
          mayPutAway: z.boolean(),
        }),
      ),
      more: z.boolean(),
    }),
  },
})
export const markToldContract = defineContract({ params: input({ toldId: id() }), body: input({}), response: { 200: output({ toldId: id(), away: z.boolean() }) } })
