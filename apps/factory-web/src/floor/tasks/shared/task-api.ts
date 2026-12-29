import { printGarmentLabels } from '../../../lib/garment-labels-pdf'
import type { ZodType } from 'zod'
import type { ApiClient, HttpMethod } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, issuePath, issueSaid, type ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'

/**
 * The floor task screens' calls (SCR-090, 093, 094, 095, 097): one read and one write helper over the app's API client,
 * each answer checked against its shape and each failure turned into what a task screen does next (a `TaskProblem`).
 * Every write first makes sure the CSRF double-submit cookie exists (`GET /auth/csrf`) and carries an Idempotency-Key
 * (the floor's writes need one; the screen keeps the key of a retried action so a resend is answered, never applied
 * twice). A rule's refusal is a 409 whose issue path is `refusal/<CODE>` (or `checks/<CODE>` for a release), with the
 * API's words and, for some modules, `fix` (or `checks/<CODE>/fix`): the screen shows its own words for a code it knows,
 * else the API's. owr-s5-ov-c3: the override kit's warning, `override/<CODE>` (a business stop now passed with a reason: OTHER_RUNNING,
 * BUNDLE_RUNNING, NOT_YOURS, a correction's checks …), is read the same way, so the floor keeps today's words for it until its screen
 * offers "Do it anyway" (no new button here).
 */

export type TaskProblem =
  /** A rule said no (409 with a code): the screen's words for the code, else the API's message and fix. */
  | { readonly kind: 'refused'; readonly code: string; readonly message: string; readonly messageIt?: string | undefined; readonly fix: string | null; readonly others?: readonly TaskRefusal[]; readonly warnings?: readonly OverrideWarning[] }
  /** 403 `stepUp`: the PIN opens it (POST /floor/step-up), then the same call again. */
  | { readonly kind: 'stepUp' }
  /** 403 for another reason (the issue path, `maker` …, when the API names one). */
  | { readonly kind: 'forbidden'; readonly path: string | null; readonly message: string | null }
  /** 404: not at this site, or nothing with this code. */
  | { readonly kind: 'notFound' }
  /** 409 without a rule's code: changed meanwhile (a version), or a state that does not allow it. */
  | { readonly kind: 'conflict'; readonly message: string | null; readonly warnings?: readonly OverrideWarning[] }
  /** 400 / 422: the request as sent is refused (the first issue's path). */
  | { readonly kind: 'invalid'; readonly path: string | null; readonly message: string | null }
  /** 401: the session ended (the app shows sign-in). */
  | { readonly kind: 'signedOut' }
  /** 429. */
  | { readonly kind: 'rateLimited' }
  /** No network on the tablet: the call was not made. */
  | { readonly kind: 'offline' }
  /** No answer, or an answer this web does not understand. */
  | { readonly kind: 'unavailable' }

export interface TaskRefusal {
  readonly code: string
  readonly message: string
  /** The same in Italian, where the server has it. */
  readonly messageIt?: string | undefined
  readonly fix: string | null
}

export type TaskOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: TaskProblem }

const REFUSAL_PATH = /^(?:refusal|checks|override)\/([A-Z][A-Z0-9_]*)$/

/** A rule's refusals in an error's issues, in order: `refusal/<CODE>`, `checks/<CODE>` or `override/<CODE>`, each with its fix. */
export function refusalsOf(error: ApiError): TaskRefusal[] {
  const issues = error.issues
  const found: TaskRefusal[] = []
  issues.forEach((issue, index) => {
    const match = REFUSAL_PATH.exec(issuePath(issue))
    if (!match) return
    const code = match[1]!
    const next = issues[index + 1]
    const fixPath = next ? issuePath(next) : ''
    const fix = fixPath === 'fix' || fixPath === `checks/${code}/fix` ? (next ? issueSaid(next) : null) : null
    found.push({ code, message: issueSaid(issue), ...(issue.words ? { messageIt: issue.words.it } : {}), fix })
  })
  return found
}

/**
 * Nobody answered (no network, or the server behind the web is down): the write may have counted all the same, so only the very same one, body
 * and key, may go again. An error the server itself said is an answer: nothing was written.
 */
export const unanswered = (problem: TaskProblem): boolean => problem.kind === 'offline'

/** The task screen's problem for a failed call. Exported for the tests. */
export function taskProblemOf(error: unknown): TaskProblem {
  if (!isApiError(error)) return { kind: 'unavailable' }
  const first = error.issues[0]
  const path = first ? issuePath(first) || null : null
  switch (error.kind) {
    case 'signed_out':
      return { kind: 'signedOut' }
    case 'step_up':
      return { kind: 'stepUp' }
    case 'forbidden':
      return { kind: 'forbidden', path, message: first ? issueSaid(first) || null : null }
    case 'not_found':
      return { kind: 'notFound' }
    case 'conflict': {
      const [refusal, ...others] = refusalsOf(error)
      // owr-s5-pr2 (one shape for every floor PR): the override kit's warnings, on whichever problem the 409 became.
      const warnings = overrideWarningsOf(error)
      const passable = warnings ? { warnings } : {}
      if (refusal) return { kind: 'refused', ...refusal, ...(others.length > 0 ? { others } : {}), ...passable }
      // Who made the garments never checks them; `alone`: nobody else in the company could, and the office may switch it on for them.
      if (path === 'maker') return { kind: 'refused', code: error.issues.some((issue) => issuePath(issue) === 'alone') ? 'MADE_IT_ALONE' : 'MADE_IT', message: first ? issueSaid(first) : '', fix: null, ...passable }
      return { kind: 'conflict', message: first ? issueSaid(first) || null : null, ...passable }
    }
    case 'invalid':
      return { kind: 'invalid', path, message: first ? issueSaid(first) || null : null }
    case 'rate_limited':
      return { kind: 'rateLimited' }
    default:
      return gatewayDown(error.code) ? { kind: 'offline' } : { kind: 'unavailable' }
  }
}

/**
 * owr-a-gh5 (glitch hunt 2026-12-07, row A11): no answer from the office counts as no network — no answer at all (`network`), this
 * web's proxy with the API down (502 `api_unreachable`, lib/api/proxy.ts), or a gateway's own page instead of the API's JSON (`http_5xx`:
 * the tunnel's 502 / 524 / 530 when the server is down). Online-first acts are then KEPT on the phone (same client id; the office's
 * `duplicate` protects a replay) instead of an error the person must redo. The API's own 5xx answers (JSON, a code) stay "unavailable".
 */
export const gatewayDown = (code: string): boolean => code === 'network' || code === 'api_unreachable' || /^http_5\d\d$/.test(code)

export interface ReadOptions<T> {
  readonly query?: Readonly<Record<string, string | number | boolean | null | undefined>>
  readonly schema: ZodType<T>
  /** Given up after this (weak Wi-Fi can hold a request for minutes): then it counts as no network. Absent: it waits. */
  readonly limitMs?: number
}

/** The request with its time limit: one that is given up fails as a network that does not answer. */
async function within<T>(limitMs: number | undefined, run: (limit: { readonly signal?: AbortSignal }) => Promise<T>): Promise<T> {
  if (limitMs === undefined) return run({})
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(new DOMException('The office did not answer in time.', 'TimeoutError')), limitMs)
  try {
    return await run({ signal: limit.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** A floor read: its answer, or the problem. */
export async function floorRead<T>(api: ApiClient, path: string, options: ReadOptions<T>): Promise<TaskOutcome<T>> {
  try {
    return { ok: true, value: await within(options.limitMs, (limit) => api.get(path, { query: options.query, schema: options.schema, ...limit })) }
  } catch (error) {
    return { ok: false, problem: taskProblemOf(error) }
  }
}

export interface WriteOptions<T> {
  readonly body?: unknown
  readonly schema: ZodType<T>
  /** The action's key: keep it to send the same action again (a retry after a PIN, a lost answer). Default: a fresh one. */
  readonly idempotencyKey?: string
  /** As a read's: a write given up counts as no network, so an act that can wait is kept under the same key. */
  readonly limitMs?: number
}

/** A floor write (CSRF cookie first, an Idempotency-Key always): its answer, or the problem. */
export async function floorWrite<T>(api: ApiClient, method: Exclude<HttpMethod, 'GET'>, path: string, options: WriteOptions<T>): Promise<TaskOutcome<T>> {
  try {
    const value = await within(options.limitMs, async (limit) => {
      await api.get('/auth/csrf', limit)
      return api.request(method, path, { body: options.body ?? {}, schema: options.schema, idempotencyKey: options.idempotencyKey ?? newIdempotencyKey(), ...limit })
    })
    return { ok: true, value }
  } catch (error) {
    return { ok: false, problem: taskProblemOf(error) }
  }
}

/** The garment labels a press made as a PDF are printed from here; when their file does not come, the press counts as not answered: again, with its key. */
export async function withLabelPdf<T>(api: ApiClient, answer: TaskOutcome<T>, pdfOf: (value: T) => readonly string[] | undefined): Promise<TaskOutcome<T>> {
  if (!answer.ok) return answer
  try {
    await printGarmentLabels(api, pdfOf(answer.value))
    return answer
  } catch (error) {
    return { ok: false, problem: taskProblemOf(error) }
  }
}

/** A path segment from an id (never trusted as a path). */
export const seg = (value: string): string => encodeURIComponent(value)
