import { z } from 'zod'
import { PROBLEM_ANSWERS, PROBLEM_TABS, type ProblemAnswer } from '@nexus/factory-domain/quality/problems/rules'
import type { ApiClient } from '../../../lib/api/client'

/** Problems (apps/factory-api modules/quality/problems): the lists, one problem with its answers, and one route for each press. */

const seg = encodeURIComponent
const named = z.object({ id: z.string(), name: z.string() })

const problemSchema = z.object({
  id: z.string(),
  number: z.string(),
  companyId: z.string(),
  siteId: z.string(),
  stage: z.enum(['OPEN', 'CONTAINED', 'DECIDED', 'CLOSED', 'CANCELLED']),
  tab: z.enum(PROBLEM_TABS),
  title: z.string(),
  description: z.string().nullable(),
  critical: z.boolean(),
  what: z.string().nullable(),
  styleId: z.string().nullable(),
  quantity: z.string(),
  uom: z.string(),
  workOrder: z.object({ id: z.string(), number: z.string() }).nullable(),
  basket: z.object({ id: z.string(), code: z.string() }).nullable(),
  customer: z.string().nullable(),
  supplier: z.string().nullable(),
  foundAt: z.string(),
  since: z.string(),
  toldBy: z.string().nullable(),
  workerHidden: z.boolean(),
  owner: named.nullable(),
  mine: z.boolean(),
  photos: z.array(z.object({ fileId: z.string() })),
  stopped: z.boolean(),
  answered: z.object({ answer: z.enum(PROBLEM_ANSWERS).nullable(), words: z.string().nullable(), by: z.string().nullable(), mine: z.boolean(), at: z.string(), waitsForYes: z.boolean(), done: z.boolean() }).nullable(),
  closedAt: z.string().nullable(),
})
export type Problem = z.infer<typeof problemSchema>

const listSchema = z.object({ problems: z.array(problemSchema), more: z.boolean(), counts: z.object({ toDecide: z.number(), work: z.number() }), may: z.object({ raise: z.boolean() }) })
export type ProblemList = z.infer<typeof listSchema>

const detailSchema = z.object({
  problem: problemSchema,
  answers: z.array(z.object({ answer: z.enum(PROBLEM_ANSWERS), may: z.boolean(), held: z.enum(['NOT_IN_WORK', 'NOT_WHOLE', 'CRITICAL', 'NO_WORDS']).nullable(), ask: z.array(named) })),
  steps: z.array(z.object({ id: z.string(), name: z.string(), department: z.string().nullable(), proposed: z.boolean() })),
  yes: z.object({ may: z.boolean(), who: z.array(named) }).nullable(),
  mayCarry: z.boolean(),
  mayTakeBack: z.boolean(),
  mayClose: z.boolean(),
  closes: z.boolean(),
  closers: z.array(named),
  openAction: z.boolean(),
})
export type ProblemDetail = z.infer<typeof detailSchema>

const stoppedSchema = z.object({
  holds: z.array(
    z.object({
      id: z.string(),
      version: z.number(),
      kind: z.enum(['QUALITY', 'PLAIN', 'CUSTOMER']),
      siteId: z.string(),
      what: z.string(),
      goods: z.string().nullable(),
      workOrder: z.object({ id: z.string(), number: z.string() }).nullable(),
      customer: z.string().nullable(),
      reasonCode: z.string(),
      reason: z.string(),
      words: z.string().nullable(),
      since: z.string(),
      owner: z.string().nullable(),
      problem: z.object({ id: z.string(), number: z.string() }).nullable(),
      mayLetGo: z.boolean(),
    }),
  ),
  more: z.boolean(),
  sees: z.object({ quality: z.boolean(), plain: z.boolean() }),
  at: z.string(),
})
export type Stopped = z.infer<typeof stoppedSchema>
export type StoppedHold = Stopped['holds'][number]

const toldSchema = z.object({
  told: z.array(
    z.object({
      id: z.string(),
      siteId: z.string(),
      kind: z.enum(['IDEA', 'WRONG', 'THANKS']),
      words: z.string().nullable(),
      voiceFileId: z.string().nullable(),
      at: z.string(),
      name: z.string().nullable(),
      away: z.object({ at: z.string(), by: z.string().nullable() }).nullable(),
      mayPutAway: z.boolean(),
    }),
  ),
  more: z.boolean(),
})
export type Told = z.infer<typeof toldSchema>
export type ToldRow = Told['told'][number]

const stateSchema = z.object({ problemId: z.string(), state: z.enum(['WAITS_FOR_YES', 'DECIDED', 'CLOSED', 'TAKEN_BACK']), reworkId: z.string().nullable() })
export type ProblemState = z.infer<typeof stateSchema>
const only = z.object({ problemId: z.string() })

const site = (siteId: string | null) => (siteId ? { siteId } : {})
export const readProblems = (api: ApiClient, siteId: string | null, tab: 'TO_DECIDE' | 'WORK' | 'DONE', signal?: AbortSignal) => api.get('/quality/problems', { query: { ...site(siteId), tab }, schema: listSchema, signal })
export const readProblem = (api: ApiClient, id: string, signal?: AbortSignal) => api.get(`/quality/problems/${seg(id)}`, { schema: detailSchema, signal })
export const readStopped = (api: ApiClient, siteId: string | null, signal?: AbortSignal) => api.get('/quality/problems/stopped', { query: site(siteId), schema: stoppedSchema, signal })
export const readTold = (api: ApiClient, siteId: string | null, signal?: AbortSignal) => api.get('/quality/problems/told', { query: site(siteId), schema: toldSchema, signal })

export const answerProblem = (api: ApiClient, id: string, body: { answer: ProblemAnswer; words?: string; stepId?: string; close: boolean }, idempotencyKey: string) =>
  api.post(`/quality/problems/${seg(id)}/answer`, { body, schema: stateSchema, idempotencyKey })
export const pressProblem = (api: ApiClient, id: string, press: 'yes' | 'carry', close: boolean, idempotencyKey: string) => api.post(`/quality/problems/${seg(id)}/${press}`, { body: { close }, schema: stateSchema, idempotencyKey })
export const takeBackAnswer = (api: ApiClient, id: string, idempotencyKey: string) => api.post(`/quality/problems/${seg(id)}/take-back`, { body: {}, schema: stateSchema, idempotencyKey })
export const closeProblem = (api: ApiClient, id: string, idempotencyKey: string) => api.post(`/quality/problems/${seg(id)}/close`, { body: {}, schema: stateSchema, idempotencyKey })
export const raiseProblem = (api: ApiClient, body: { siteId: string; title: string; words?: string; code?: string; quantity?: number; critical: boolean; stop: boolean }, idempotencyKey: string) =>
  api.post('/quality/problems', { body, schema: only, idempotencyKey })
export const notAProblem = (api: ApiClient, id: string, idempotencyKey: string) => api.post(`/quality/problems/${seg(id)}/mistake`, { body: {}, schema: only, idempotencyKey })
export const openAgain = (api: ApiClient, id: string, idempotencyKey: string) => api.post(`/quality/problems/${seg(id)}/again`, { body: {}, schema: only, idempotencyKey })
export const markTold = (api: ApiClient, id: string, away: boolean, idempotencyKey: string) =>
  api.post(`/quality/problems/told/${seg(id)}/${away ? 'put-away' : 'bring-back'}`, { body: {}, schema: z.object({ toldId: z.string(), away: z.boolean() }), idempotencyKey })

// ---- the plain hold of a work order (production/holds): let go in one press, put back in one --------------------------------------
const lifted = z.object({ workOrder: z.object({ version: z.number() }) })
export const letGo = (api: ApiClient, hold: StoppedHold, reason: string, idempotencyKey: string) =>
  api.post(`/production/work-orders/${seg(hold.workOrder!.id)}/holds/${seg(hold.id)}/lift`, { body: { version: hold.version, reason }, schema: lifted, idempotencyKey })
export const holdAgain = (api: ApiClient, hold: StoppedHold, version: number, idempotencyKey: string) =>
  api.post(`/production/work-orders/${seg(hold.workOrder!.id)}/holds`, { body: { version, reasonCode: hold.reasonCode, ...(hold.words ? { note: hold.words } : {}) }, schema: z.object({ hold: z.object({ id: z.string() }) }), idempotencyKey })
