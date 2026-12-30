import type { ZodType } from 'zod'
import { ApiError, apiErrorFrom, networkError } from './errors'
import { actGoesOut, noteLost, noteOwn } from './own-acts'
import { rememberAct } from './recent-acts'
import { ASKED_AGAIN_HEADER, askDone, isOurs, tellArrived } from './ask-done'
import { isBusy, readAgain } from './read-again'
import { noteMade, SIGNS, type SamePress } from './same-press'
import { tellFileRefused } from '../file-refused/refused'
import { rememberRead } from '../store-address/fresh' // PR-14 (OFF-08 fix 1): a picture's expired address is asked again

/**
 * The typed client for the factory API — the ONE way this web calls it.
 *
 * Rules (apps/factory-api/CLAUDE.md):
 *  - It only ever reaches the factory API: the browser through this app's own `/api/*` (the route
 *    src/app/api/[...path]/route.ts passes it to FACTORY_API_URL, so the session cookie stays first-party); a server
 *    component straight at FACTORY_API_URL, which has no fallback (lib/api-url.ts). Never the Commerce API.
 *  - Every unsafe call (POST, PUT, PATCH, DELETE) of a cookie session sends `x-csrf-token` = the `__Host-factory_csrf`
 *    cookie (the double submit). Sign-in, sign-out and invitation accept need it too.
 *  - `x-factory-company` names the company the office works in (the URL's `/w/<company>`); the API checks it is one of
 *    the tenant's, active, and answers 403 otherwise.
 *  - A one-off link's token travels ONLY in `x-factory-link` (the web reads it from the URL fragment, which no server
 *    log holds), never in a path or query.
 *  - Writes that the API makes idempotent take an `Idempotency-Key` (link answers, floor and office creates).
 *  - Errors come back as `ApiError` with a kind a screen acts on (errors.ts); an answer that does not match its schema
 *    is a `contract` error, never half-read.
 */

export const CSRF_HEADER = 'x-csrf-token'
export const COMPANY_HEADER = 'x-factory-company'
export const LINK_HEADER = 'x-factory-link'
export const IDEMPOTENCY_HEADER = 'idempotency-key'
/** The API's readable CSRF cookie. */
export const CSRF_COOKIE = '__Host-factory_csrf'
/** The API's session cookies, the only cookies a server component forwards. */
export const API_COOKIES = ['__Host-factory_session', '__Host-factory_csrf'] as const

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface ApiClientOptions {
  /** `/api` in the browser; FACTORY_API_URL on the server. */
  baseUrl: string
  fetch?: typeof fetch
  /** The company code or id for `x-factory-company`. */
  company?: string | null
  /** The CSRF token for unsafe methods (the browser reads the cookie each time). */
  csrfToken?: () => string | null | undefined
  /** A server component's forwarded `Cookie` header (the API's cookies only). */
  cookie?: string | null
  /** A one-off link's token, for `x-factory-link`. */
  linkToken?: string | null
  /**
   * B-W2b-F57: a server render's X-Forwarded-For, the browser's address (lib/api/forwarded.ts `forwardedForOf`), so the
   * API counts and records the person, not this web. Never in the browser (its calls go through the /api proxy route).
   */
  forwardedFor?: string | null
  /**
   * PR-14 (video OFF-08, fix 1): give every GET answer that holds signed file addresses to lib/store-address/fresh.ts, with the way
   * to ask that GET again, so a picture whose address expired gets a fresh one (StoreImage). The browser's client only
   * (lib/api/browser.ts): a server's module is shared by every person, so a server client never remembers anything.
   */
  rememberAddresses?: boolean
  /** A write whose answer was lost goes under the same id when it is pressed again (same-press.ts). The browser's client only. */
  samePress?: SamePress
  /** A question whose answer was lost is asked again by itself (read-again.ts). The browser's client only. */
  readAgain?: boolean
  /** An act whose answer was lost: the server is asked once whether it was done (ask-done.ts). The browser's client only, never on the floor. */
  askDone?: boolean
}

export interface RequestOptions<T> {
  query?: Readonly<Record<string, string | number | boolean | null | undefined>>
  body?: unknown
  /** A file as the request's body, its bytes as they are (a mail's own file); never with `body`. */
  file?: Blob
  /** Validates the answer; without it the answer is returned as parsed JSON. */
  schema?: ZodType<T>
  /** For the API's idempotent writes. */
  idempotencyKey?: string
  signal?: AbortSignal
  /** The call is finished by the browser also when the page is closed or loaded again meanwhile: a small body only (64 KB for all of them). */
  keepalive?: boolean
  /** B-W2b-169: a call's own header (a link's unlock key, `x-factory-link-unlock`); never a cookie, token or CSRF header. */
  headers?: Readonly<Record<string, string>>
  /**
   * PR-14 (OFF-08 fix 1): a POST that only READS (a batch of pictures, thumbnails or previews): its signed file addresses are
   * remembered like a GET's, and it may be asked again, with the same body, when one of them expired (`rememberAddresses`).
   */
  reread?: boolean
}

export interface ApiClient {
  request<T>(method: HttpMethod, path: string, options?: RequestOptions<T>): Promise<T>
  get<T>(path: string, options?: RequestOptions<T>): Promise<T>
  post<T>(path: string, options?: RequestOptions<T>): Promise<T>
  /**
   * A GET whose answer is a file the API makes (a PDF): its bytes; an error answer is an ApiError as for JSON. A POST
   * with a body (`method`, `body`: a draft rendered from what the person typed, never stored) answers the same way.
   * B-W2b-383 (XF8:05): `onHeaders` reads the answer's own headers beside the bytes (the bin labels PDF's
   * `x-labels-refused`), on a good answer only.
   * B-W2b-387: a POST that records something (a floor device's marks PDF) carries its `idempotencyKey`.
   */
  bytes(path: string, options?: BytesOptions): Promise<Uint8Array>
}

export type BytesOptions = Pick<RequestOptions<unknown>, 'query' | 'signal' | 'body' | 'idempotencyKey'> & { method?: 'GET' | 'POST'; onHeaders?: (headers: Headers) => void }

const UNSAFE: ReadonlySet<HttpMethod> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** A fresh key for one idempotent write. */
export function newIdempotencyKey(): string {
  return noteMade(globalThis.crypto.randomUUID())
}

/** The URL of an API route under the client's base. Paths are the API's own (`/auth/office/me`). */
export function apiUrl(baseUrl: string, path: string, query?: RequestOptions<unknown>['query']): string {
  if (!path.startsWith('/') || path.startsWith('//')) throw new TypeError(`an API path starts with one slash: ${path}`)
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query ?? {})) if (value !== undefined && value !== null) search.set(name, String(value))
  const qs = search.toString()
  return `${baseUrl.replace(/\/+$/, '')}${path}${qs ? `?${qs}` : ''}`
}

/** What says that a file is the same one when a lost press is made again: its name, size and time. */
const fileSign = (file: Blob | undefined): string | undefined => (file ? [file instanceof File ? `${file.name}|${file.lastModified}` : '', file.size].join('|') : undefined)

/** The headers of one call. Exported for the tests. */
export function requestHeaders(options: ApiClientOptions, method: HttpMethod, request: Pick<RequestOptions<unknown>, 'body' | 'file' | 'idempotencyKey' | 'headers'>): Headers {
  const headers = new Headers({ accept: 'application/json' })
  // B-W2b-169: the call's own headers first, so the client's (company, link token, key, CSRF) always win.
  for (const [name, value] of Object.entries(request.headers ?? {})) headers.set(name, value)
  // Only the program asks what was done; with this sign a press would do nothing.
  headers.delete(ASKED_AGAIN_HEADER)
  if (request.body !== undefined) headers.set('content-type', 'application/json')
  else if (request.file) headers.set('content-type', 'application/octet-stream')
  if (options.company) headers.set(COMPANY_HEADER, options.company)
  if (options.linkToken) headers.set(LINK_HEADER, options.linkToken)
  if (options.cookie) headers.set('cookie', options.cookie)
  if (options.forwardedFor) headers.set('x-forwarded-for', options.forwardedFor)
  if (request.idempotencyKey) headers.set(IDEMPOTENCY_HEADER, request.idempotencyKey)
  if (UNSAFE.has(method)) {
    const token = options.csrfToken?.()
    if (token) headers.set(CSRF_HEADER, token)
  }
  return headers
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)

  async function request<T>(method: HttpMethod, path: string, request: RequestOptions<T> = {}): Promise<T> {
    const said = request.body === undefined ? undefined : JSON.stringify(request.body)
    const whole = [options.company, options.linkToken, method, apiUrl('', path, request.query), said ?? fileSign(request.file)].join('|')
    const press = UNSAFE.has(method) ? options.samePress?.of({ method, path, whole, given: request.idempotencyKey || undefined, asks: request.reread }) : undefined
    const ask = async (whatWasDone = false) => {
      const headers = requestHeaders(options, method, press ? { ...request, idempotencyKey: press.key } : request)
      if (whatWasDone) headers.set(ASKED_AGAIN_HEADER, '1')
      const response = await doFetch(apiUrl(options.baseUrl, path, request.query), {
        method,
        headers,
        body: said ?? request.file,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: request.signal,
        ...(request.keepalive ? { keepalive: true } : {}),
      })
      // The connection may die inside the answer: as lost as one that never came, and the request may have been recorded.
      return { response, status: response.status, text: await response.text() }
    }
    let answer: Awaited<ReturnType<typeof ask>> | null = null
    let cause: unknown = null
    // What the live line says meanwhile waits: it may be about this very act.
    const answered = options.samePress && UNSAFE.has(method) && !request.reread ? actGoesOut() : null
    try {
      answer = await (options.readAgain && (method === 'GET' || request.reread) ? readAgain(ask, request.signal) : ask())
    } catch (error) {
      cause = error
    }
    const leaves = (cause as { name?: string } | null)?.name === 'AbortError'
    // Nobody knows whether it was done: no answer, a server that fell over, or a "200" that is not the server's.
    const unsure = answer === null || answer.status >= 500 || (answer.response.ok && !isOurs(answer.text))
    // Remembered at once: a press in the next second is the same press.
    if (unsure) press?.lost()
    else press?.answered(answer!.status)
    let lost = unsure
    if (options.askDone && press && unsure && !(answer && isBusy(answer)) && !request.reread && !request.keepalive && !SIGNS.test(path)) {
      const done = await askDone(() => ask(true), request.signal)
      if (done) {
        answer = done
        lost = false
      }
      if (done?.response.ok) press.answered(done.status)
      // "It arrived" is no answer to it: pressed once more it stays the same press.
      else press.stillLost()
    }
    if (answered) {
      // Before the live line goes on: the number of what this page did.
      if (lost) noteLost()
      else noteOwn(answer?.response.headers.get('x-request-id') ?? null)
      answered()
    }
    if (answer === null) {
      if (leaves) throw cause
      throw networkError(cause)
    }
    const { response, text } = answer
    let body: unknown = undefined
    if (text !== '') {
      try {
        body = JSON.parse(text)
      } catch {
        if (response.ok) throw new ApiError('contract', response.status, 'contract', 'The factory API answered something that is not JSON.')
      }
    }
    if (!response.ok) throw tellArrived(tellFileRefused(apiErrorFrom(response.status, body, response.headers)))
    // The page's own acts of the last minute, by the number of their request: the message with "Undo" takes them.
    if (options.rememberAddresses && UNSAFE.has(method) && !request.reread && path !== '/shell/undo-keep') rememberAct(response.headers.get('x-request-id'))
    if (options.rememberAddresses && (method === 'GET' || (method === 'POST' && request.reread))) {
      const again: RequestOptions<unknown> = { query: request.query, headers: request.headers, ...(method === 'POST' ? { body: request.body, reread: true } : {}) }
      const read = `${options.company ?? ''}|${options.linkToken ?? ''}|${method} ${apiUrl(options.baseUrl, path, request.query)}${method === 'POST' ? ` ${JSON.stringify(request.body ?? null)}` : ''}`
      rememberRead(read, body, () => client.request(method, path, again), options.baseUrl)
    }
    if (!request.schema) return body as T
    const parsed = request.schema.safeParse(body)
    if (!parsed.success) throw new ApiError('contract', response.status, 'contract', 'The factory API answered in a shape this web does not know.')
    return parsed.data
  }

  function get<T>(path: string, options?: RequestOptions<T>): Promise<T> {
    return request<T>('GET', path, options)
  }
  function post<T>(path: string, options?: RequestOptions<T>): Promise<T> {
    return request<T>('POST', path, options)
  }
  async function bytes(path: string, read: BytesOptions = {}): Promise<Uint8Array> {
    let response: Response
    try {
      const method = read.method ?? 'GET'
      const headers = requestHeaders(options, method, method === 'POST' ? { body: read.body ?? {}, idempotencyKey: read.idempotencyKey } : {})
      headers.set('accept', 'application/pdf, application/json')
      response = await doFetch(apiUrl(options.baseUrl, path, read.query), {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify(read.body ?? {}) } : {}),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: read.signal,
      })
    } catch (cause) {
      if ((cause as { name?: string } | null)?.name === 'AbortError') throw cause
      throw networkError(cause)
    }
    if (!response.ok) {
      const text = await response.text()
      let body: unknown = undefined
      try {
        body = text === '' ? undefined : JSON.parse(text)
      } catch {
        body = undefined
      }
      throw apiErrorFrom(response.status, body, response.headers)
    }
    read.onHeaders?.(response.headers)
    return new Uint8Array(await response.arrayBuffer())
  }
  const client: ApiClient = { request, get, post, bytes }
  return client
}
