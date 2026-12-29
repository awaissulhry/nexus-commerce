import { z } from 'zod'
import type { ApiClient } from '../lib/api/client'
import { newIdempotencyKey } from '../lib/api/client'
import { isApiError, issuePath, type ApiError } from '../lib/api/errors'
import { DEVICE_MODES } from '@nexus/factory-domain/auth/floor/modes'
import type { KioskReport } from '@nexus/factory-domain/auth/floor/kiosk'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { WORK_CENTRE_KINDS } from './model'
import { answered, owe, owed, settleSignOut, type OwedSignOut } from './owed-sign-out'
import type { SessionPing } from './session-heartbeat'
import type { HideCard, LocationCard, WorkOrderCard } from './scan/scan-model'

/**
 * The floor app's calls (apps/factory-api platform/auth/floor, platform/privacy floor notice, and the lookups of Scan
 * anything), each answer checked against its shape and each refusal turned into what the screen does next. Every
 * unsafe call first makes sure the CSRF double-submit cookie exists (`GET /auth/csrf`). Secrets (the enrolment code,
 * a badge code, a PIN) go only in request bodies and never into an outcome.
 */

const named = z.object({ id: z.string(), code: z.string(), name: z.string() })
/**
 * owb-fl7: the site, with its floor languages (Site.floorLocales). GET /floor/device and GET /floor/me send them (owb-fl-f1b);
 * still optional, so an answer without them (an older API) parses and offers no Urdu.
 */
// owr-a-gh7 (glitch hunt A3): + the site's clock (IANA); optional, so an older API's answer parses (the floor then shows Rome time).
// + the site's emergency number, so the red page has it before any read and with no network (own-phone and tablet alike).
const siteRef = named.extend({ floorLocales: z.array(z.string()).optional(), timeZone: z.string().optional(), emergencyNumber: z.string().optional() })
const station = z.object({ id: z.string(), code: z.string(), name: z.string(), workCentreKind: z.enum(WORK_CENTRE_KINDS) })
const workerRef = z.object({ id: z.string(), displayName: z.string(), locale: z.string() })
const session = z.object({
  startedAt: z.string(),
  idleExpiresAt: z.string(),
  endsAt: z.string(),
  idleMinutes: z.number(),
  stepUpUntil: z.string().nullable(),
  /** Until when that PIN signs normal quality checks (optional: an older API leaves it out). */
  checkUntil: z.string().nullable().optional(),
})
const noticeGate = z.object({ noticeId: z.string().nullable(), label: z.string().nullable(), acknowledged: z.boolean(), due: z.boolean(), blocksScans: z.boolean() })

// B-W2b-67 (the merged API of B-W2b-52): what the device is for, the line it shows, the crew strip, the voice's language.
const look = z.object({ icon: z.string(), tone: z.string() })
const modeRules = z.object({ signIn: z.enum(['ANYONE', 'ONE_PERSON', 'NOBODY']), landing: z.enum(['HOME', 'LINE_VIEW', 'LINE_BOARD']), crew: z.boolean(), kiosk: z.boolean(), look })
const lineRef = z.object({ id: z.string(), code: z.string(), name: z.string() })
const crewMember = z.object({ workerId: z.string(), displayName: z.string(), locale: z.string(), active: z.boolean(), joinedAt: z.string(), look })
const crewView = z.object({ id: z.string(), startedAt: z.string(), max: z.number(), members: z.array(crewMember) })
export type CrewView = z.infer<typeof crewView>
export type ModeRules = z.infer<typeof modeRules>

export const deviceInfoSchema = z.object({
  device: z.object({ id: z.string(), name: z.string(), kind: z.string(), station: station.nullable(), atWarehouse: z.boolean().optional(), mode: z.enum(DEVICE_MODES).optional() }),
  site: siteRef,
  defaultLocale: z.string(),
  signIn: z.object({ badgeOnly: z.boolean() }),
  operatorSignedIn: z.boolean(),
  roster: z.array(workerRef),
  // B-W2b-66: where the device goes first (B-W2b-52's mode rules); LINE_BOARD opens the line TV. B-W2b-67: the whole rule.
  rules: modeRules.optional(),
  line: lineRef.nullable().optional(),
  speech: z.object({ lang: z.string() }).optional(),
})
export type DeviceInfo = z.infer<typeof deviceInfoSchema>

/**
 * Fix round 21 Dec (FR-5, R3 #13): GET /floor/me names the signed-in worker's own employee number, so the new-PIN pad says "not your
 * employee number" at the first typing (the API refuses it too). Optional: an older API's answer parses (the API still checks it).
 */
const meWorker = workerRef.extend({ employeeCode: z.string().nullable().optional() })

export const floorMeSchema = z.object({
  worker: meWorker,
  device: z.object({ id: z.string(), name: z.string(), station: station.nullable(), mode: z.enum(DEVICE_MODES).optional() }),
  // B-W2b-67: what the mode means, the line, the crew strip (null: one operator) and the person's voice language.
  rules: modeRules.optional(),
  line: lineRef.nullable().optional(),
  crew: crewView.nullable().optional(),
  speech: z.object({ lang: z.string() }).optional(),
  site: siteRef,
  scanTag: z.string(),
  session,
  pinMustChange: z.boolean(),
  /** The person's own phone and its switch (own-phone/); null: a shared device. Optional: an older API's answer parses. */
  phone: z.object({ staySignedIn: z.boolean() }).nullable().optional(),
  notice: noticeGate,
  permissions: z.array(z.string()),
  /** What a record of work names at this site: the signed-in person, or only the station. Optional: an older API's answer parses. */
  workNames: z.enum(['WORKER', 'STATION']).optional(),
})
export type FloorMe = z.infer<typeof floorMeSchema>
export type NoticeGate = z.infer<typeof noticeGate>

const signedIn = z.object({ status: z.literal('signed_in'), worker: workerRef, session, pinMustChange: z.boolean(), notice: noticeGate })
const SIGN_IN_ROUTES = { 'sign-in': '/floor/sign-in', switch: '/floor/switch', 'crew-join': '/floor/crew/join', 'crew-switch': '/floor/crew/switch' } as const
export type SignInRoute = keyof typeof SIGN_IN_ROUTES

const csrf = (api: ApiClient, signal?: AbortSignal) => (signal ? api.get('/auth/csrf', { signal }) : api.get('/auth/csrf'))

/**
 * FR-24 (review B2 of FR-8b): how long a sign-out waits for the API. A lapsed screen stops every tap until its sign-out returns
 * (session-heartbeat.ts `listenForTouches`), so an API that hangs must not leave it dead: given up, the screen signs out all the
 * same, and says it again later (owed-sign-out.ts).
 */
export const SIGN_OUT_GIVE_UP_MS = 5_000

/**
 * FR-24: runs a sign-out's calls with one signal that aborts after `SIGN_OUT_GIVE_UP_MS`, and gives up then even if a call does not
 * hear the signal (it rejects with the abort's reason, as an aborted fetch does).
 */
async function withinGiveUp<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort()
      reject(stop.signal.reason)
    }, SIGN_OUT_GIVE_UP_MS)
  })
  try {
    return await Promise.race([run(stop.signal), late])
  } finally {
    clearTimeout(timer)
  }
}

const OWED: Readonly<Record<OwedSignOut, { readonly path: string; readonly body?: object }>> = { 'sign-out': { path: '/floor/sign-out' }, leave: { path: '/floor/crew/leave', body: {} }, end: { path: '/floor/crew/end', body: {} } }
/** Says the sign-out that the server has not heard yet, if there is one (owed-sign-out.ts); it throws when it is still not heard. */
const settle = (api: ApiClient): Promise<void> =>
  settleSignOut((what) =>
    withinGiveUp(async (signal) => {
      await csrf(api, signal)
      const { path, body } = OWED[what]
      await api.post(path, { ...(body ? { body } : {}), signal })
    }),
  )
const notOwed = <T>(answer: T): T => (owe(null), answer)
const stillOwed = (what: OwedSignOut) => (error: unknown): never => {
  answered(what, error)
  throw error
}
/** True: nothing is owed any more. */
export const payOwedSignOut = (api: ApiClient): Promise<boolean> => settle(api).then(
  () => true,
  () => false,
)

/** A refusal in the screen's words. */
export type FloorProblem =
  /** The badge or PIN does not open this tablet (one answer for every reason: the API names none). */
  | 'wrong'
  /** A badge without a PIN where the site wants one, or a name without a PIN. */
  | 'pinNeeded'
  /** Another person is signed in on this tablet. */
  | 'operatorActive'
  /** The set-up code is not valid, was used or has expired (one answer). */
  | 'codeInvalid'
  /** This tablet is not set up, or the office revoked it. */
  | 'notEnrolled'
  | 'rateLimited'
  /** The new PIN breaks a rule. */
  | 'pinRefused'
  /** Too many wrong PINs: wait (a step-up while locked). */
  | 'locked'
  /** A newer notice version is in force. */
  | 'newerNotice'
  | 'unavailable'

export type Outcome<T> = { ok: true; value: T } | { ok: false; problem: FloorProblem; error?: ApiError }

/** What a call's 401, 409 and 400 mean for it (the rest is the same for every call). */
interface Meanings {
  readonly signedOut?: FloorProblem
  readonly conflict?: FloorProblem
  readonly invalid?: FloorProblem
}

/** The screen's problem for a failed call. Exported for the tests. */
export function problemOf(error: unknown, meanings: Meanings = {}): Outcome<never> {
  if (!isApiError(error)) return { ok: false, problem: 'unavailable' }
  const pinNeeded = error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue) === 'pin')
  const problem: FloorProblem = (() => {
    switch (error.kind) {
      case 'signed_out':
        return meanings.signedOut ?? 'wrong'
      case 'rate_limited':
        return 'rateLimited'
      case 'conflict':
        return meanings.conflict ?? 'operatorActive'
      case 'invalid':
        return pinNeeded ? 'pinNeeded' : (meanings.invalid ?? 'unavailable')
      case 'forbidden':
      case 'step_up':
        return 'locked'
      default:
        return 'unavailable'
    }
  })()
  return { ok: false, problem, error }
}

async function attempt<T>(run: () => Promise<T>, meanings?: Meanings): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    return problemOf(error, meanings)
  }
}

// ---- the device ----

// B-W2b-F56: a browser with no device token at all is told so (200, `device: null`): not a floor device yet, no 401 logged.
const notADevice = z.object({ device: z.null(), words: z.string() })

/** The enrolled device, or null when this browser holds no live device token. */
export async function fetchDevice(api: ApiClient): Promise<Outcome<DeviceInfo | null>> {
  try {
    const answer = await api.get('/floor/device', { schema: z.union([notADevice, deviceInfoSchema]) })
    return { ok: true, value: answer.device === null ? null : (answer as DeviceInfo) }
  } catch (error) {
    // A device token that is there but refused (revoked, or the device enrolled again elsewhere): the enrol page too.
    if (isApiError(error) && error.kind === 'signed_out') return { ok: true, value: null }
    return problemOf(error)
  }
}

/** The signed-in operator of this browser, or null when nobody is. */
export async function fetchMe(api: ApiClient): Promise<Outcome<FloorMe | null>> {
  try {
    return { ok: true, value: await api.get('/floor/me', { schema: floorMeSchema }) }
  } catch (error) {
    if (isApiError(error) && (error.kind === 'signed_out' || error.kind === 'forbidden')) return { ok: true, value: null }
    return problemOf(error)
  }
}

/**
 * Fix round 21 Dec (FR-8, R3 #10): the idle heartbeat's ask (floor/session-heartbeat.ts) — GET /floor/me, which moves the server's
 * idle end. `live`: the session goes on, with the site's idle minutes now (the office may have changed them); `ended`: a 401
 * (the session ended: the app says why, FloorApp `sessionEnded`); `unreachable`: anything else (no network, an outage, no answer
 * within `timeoutMs`): nothing happens — no offline line, nothing queued, the screen's own timer goes on. Never throws. `heard`: the whole
 * answer, for who watches the person's job (floor/rights-now.ts).
 */
export async function pingSession(api: ApiClient, timeoutMs: number, heard?: (answer: unknown) => void): Promise<SessionPing> {
  try {
    const answer = await api.get<unknown>('/floor/me', { signal: AbortSignal.timeout(timeoutMs) })
    heard?.(answer)
    const minutes = (answer as { session?: { idleMinutes?: unknown } } | null)?.session?.idleMinutes
    return { status: 'live', idleMinutes: typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : null }
  } catch (error) {
    return isApiError(error) && error.kind === 'signed_out' ? { status: 'ended' } : { status: 'unreachable' }
  }
}

/** The switch of a person's own phone: stay signed in until the shift ends, or sign out after the site's minutes without a touch. */
export async function setStaySignedIn(api: ApiClient, on: boolean): Promise<'done' | 'failed' | 'signedOut'> {
  try {
    await csrf(api)
    await api.post('/floor/phone/stay-signed-in', { body: { on } })
    return 'done'
  } catch (error) {
    return isApiError(error) && error.kind === 'signed_out' ? 'signedOut' : 'failed'
  }
}

/**
 * B-W2b-F56: what the app knows at its start: the device, then its operator ONLY when the device says someone is signed in
 * on it (`operatorSignedIn`): before a sign-in nothing answers 401 for the browser to log. Who signed out while the server did not hear it is not signed in,
 * whatever the server still believes.
 */
export async function fetchFloorState(api: ApiClient): Promise<Outcome<{ device: DeviceInfo | null; me: FloorMe | null }>> {
  // Not waited for: the page, and its red button, stand there at once.
  const wentOut = owed() !== null
  if (wentOut) void payOwedSignOut(api)
  const device = await fetchDevice(api)
  if (!device.ok) return device
  if (wentOut || !device.value?.operatorSignedIn) return { ok: true, value: { device: device.value, me: null } }
  const me = await fetchMe(api)
  return me.ok ? { ok: true, value: { device: device.value, me: me.value } } : me
}

export function enrolDevice(api: ApiClient, code: string, appVersion: string): Promise<Outcome<DeviceInfo>> {
  return attempt(async () => {
    await csrf(api)
    return api.post('/floor/device/enrol', { body: { code, appVersion }, schema: deviceInfoSchema })
  }, { signedOut: 'codeInvalid', invalid: 'codeInvalid' })
}

// ---- signing in and out ----

export interface Credentials {
  readonly badgeCode?: string
  readonly workerId?: string
  readonly pin?: string
}

const signedOut = (error: unknown): boolean => isApiError(error) && error.kind === 'signed_out'

/**
 * Sign in (or, with someone signed in, switch person; B-W2b-67: join the crew, or a member takes the tablet) and read who
 * is on. A full crew, another tablet's crew or a person not on the crew answer 409 (`operatorActive`, the crew's words).
 * owr-s5-ov-c3b-web (C23): `override` — the crew's join sent again with a team leader's reason (the kit's CREW_FULL), the SAME credentials.
 */
export function signIn(api: ApiClient, credentials: Credentials, mode: SignInRoute = 'sign-in', override?: OverrideInput): Promise<Outcome<FloorMe>> {
  return attempt(async () => {
    // The one before is still in for the server: first out, then in.
    await settle(api)
    await csrf(api)
    const send = (route: SignInRoute) => api.post(SIGN_IN_ROUTES[route], { body: override ? { ...credentials, override } : credentials, schema: signedIn })
    await send(mode).catch(async (error: unknown) => {
      // Nobody is signed in any more to take the tablet from: the office ended it, or this very change went through and its answer was lost on the way.
      // Who stands here showed who they are, so they sign in; "Your sign-in ended" would be said to somebody whose sign-in just began.
      // A wrong PIN is told with the same code, so the server is asked who is in: it never counts one wrong PIN twice.
      if ((mode === 'switch' || mode === 'crew-switch') && signedOut(error) && (await api.get('/floor/me').then(() => false, signedOut))) return send('sign-in')
      throw error
    })
    return api.get('/floor/me', { schema: floorMeSchema })
  })
}

// ---- the crew on a station tablet (B-W2b-52's routes; design floor.signin "Crew on this station", PLT-059) ----

/**
 * The active member signs out of the crew: who stays signed in, for the sign-in screen's strip. FR-24: given up after
 * `SIGN_OUT_GIVE_UP_MS` (`unavailable`: the screen signs out all the same, with no strip).
 */
export function leaveCrew(api: ApiClient): Promise<Outcome<CrewView | null>> {
  owe('leave')
  return attempt(
    () =>
      withinGiveUp(async (signal) => {
        await csrf(api, signal)
        const answer = await api.post('/floor/crew/leave', { body: {}, schema: z.object({ status: z.literal('left'), crew: crewView.nullable() }), signal })
        return answer.crew
      }).then(notOwed, stillOwed('leave')),
    { conflict: 'unavailable' },
  )
}

/** Everyone on the crew signs out. */
export function endCrew(api: ApiClient): Promise<Outcome<true>> {
  owe('end')
  return attempt(
    () =>
      withinGiveUp(async (signal) => {
        await csrf(api, signal)
        await api.post('/floor/crew/end', { body: {}, schema: z.object({ status: z.literal('ended') }), signal })
        return true as const
      }).then(notOwed, stillOwed('end')),
    { conflict: 'unavailable' },
  )
}

// ---- the kiosk lock guide's honest check (B-W2b-52; PLT-227; signed in or not) ----

const kioskRow = z.object({ id: z.enum(['fullScreen', 'installed', 'pinned']), state: z.enum(['ok', 'no', 'unknown']), source: z.enum(['TABLET', 'PERSON', 'NOBODY']), look })
const kioskAnswer = z.object({ checkedAt: z.string(), applies: z.boolean(), rows: z.array(kioskRow), lockedKnown: z.literal(false), looksLocked: z.boolean() })

export function reportKioskCheck(api: ApiClient, report: KioskReport): Promise<Outcome<z.infer<typeof kioskAnswer>>> {
  return attempt(async () => {
    await csrf(api)
    return api.post('/floor/device/kiosk', { body: report, schema: kioskAnswer })
  }, { signedOut: 'notEnrolled', conflict: 'unavailable' })
}

/** FR-24: given up after `SIGN_OUT_GIVE_UP_MS` (the CSRF read and the POST together); never throws. */
export async function signOut(api: ApiClient): Promise<void> {
  owe('sign-out')
  // Not heard, or no answer in time: signed out all the same, and it is said again (owed-sign-out.ts).
  await payOwedSignOut(api)
}

/** The worker's own new PIN (after an administrator's reset): the current one (the office's), then the new one. */
export function changePin(api: ApiClient, currentPin: string, newPin: string): Promise<Outcome<FloorMe>> {
  return attempt(
    async () => {
      await csrf(api)
      // A wrong current PIN answers 401 (the worker stays signed in); the PIN rules answer 400 at `newPin`.
      await api.post('/floor/pin', { body: { currentPin, newPin } })
      return api.get('/floor/me', { schema: floorMeSchema })
    },
    { signedOut: 'wrong', invalid: 'pinRefused' },
  )
}

/**
 * A badge whose person has no PIN yet: it chooses the PIN here, at the first scan. The answer names that person, for the pad to say whose
 * PIN it is; null: this badge chooses none. Asked beside the PIN pad; no answer (no network) is "no", and the pad stands as every day.
 */
export async function badgeChoosesPin(api: ApiClient, badgeCode: string): Promise<{ readonly name: string } | null> {
  try {
    await csrf(api)
    const answer = await api.post('/floor/badge-check', { body: { badgeCode }, schema: z.object({ choosesPin: z.boolean(), name: z.string().nullable() }) })
    return answer.choosesPin ? { name: answer.name ?? '' } : null
  } catch {
    return null
  }
}

/** Stores the first PIN; the sign-in with badge and PIN follows, as every day. */
export function chooseFirstPin(api: ApiClient, badgeCode: string, newPin: string): Promise<Outcome<unknown>> {
  return attempt(
    async () => {
      await csrf(api)
      return api.post('/floor/first-pin', { body: { badgeCode, newPin }, schema: z.object({ status: z.literal('chosen') }) })
    },
    { signedOut: 'wrong', invalid: 'pinRefused' },
  )
}

// ---- the worker notice (SCR-025; platform/privacy) ----

const shownNotice = z.object({
  id: z.string(),
  label: z.string(),
  versionNo: z.number(),
  locale: z.string(),
  body: z.string(),
  sha256: z.string(),
  languages: z.array(z.string()),
  languageReady: z.boolean(),
})
const noticeAnswer = z.object({ notice: shownNotice.nullable(), gate: noticeGate, means: z.string() })
export type ShownNotice = z.infer<typeof shownNotice>

export function fetchNotice(api: ApiClient, locale?: string): Promise<Outcome<z.infer<typeof noticeAnswer>>> {
  return attempt(() => api.get('/privacy/floor/notice', { query: { locale }, schema: noticeAnswer }), { signedOut: 'notEnrolled' })
}

export function acknowledgeNotice(api: ApiClient, notice: Pick<ShownNotice, 'id' | 'locale' | 'sha256'>): Promise<Outcome<NoticeGate>> {
  return attempt(async () => {
    await csrf(api)
    const answer = await api.post('/privacy/floor/notice/acknowledge', {
      body: { noticeId: notice.id, locale: notice.locale, sha256: notice.sha256, deviceTime: new Date().toISOString() },
      idempotencyKey: newIdempotencyKey(),
      schema: z.object({ acknowledged: z.literal(true), changed: z.boolean(), gate: noticeGate }),
    })
    return answer.gate
  }, { conflict: 'newerNotice', signedOut: 'notEnrolled' })
}

// ---- Scan anything's lookups (each needs its own permission: the screen asks only what the person holds) ----

const decimal = z.union([z.string(), z.number()]).transform(String)

const hideAnswer = z.object({
  hide: z.object({
    code: z.string(),
    itemName: z.string(),
    colourCode: z.string().nullable(),
    area: decimal,
    areaUom: z.string(),
    grade: z.string().nullable(),
    shade: z.string().nullable(),
    thicknessMm: z.string().nullable(),
    state: z.string(),
    lot: z.object({ code: z.string(), qualityStatus: z.string(), crViStatus: z.string(), usable: z.boolean(), words: z.string().nullable() }),
  }),
  onHand: z.array(z.object({ locationCode: z.string(), onHand: decimal })),
  workOrders: z.array(z.object({ number: z.string(), cuttable: z.boolean() })),
})

/** The hide with this tag, or null. */
export async function lookupHide(api: ApiClient, code: string): Promise<HideCard | null> {
  try {
    const { hide, onHand, workOrders } = await api.get('/production/cutting/hides', { query: { code }, schema: hideAnswer })
    return {
      kind: 'hide',
      code: hide.code,
      item: hide.itemName,
      colour: hide.colourCode,
      area: hide.area,
      areaUom: hide.areaUom,
      grade: hide.grade,
      thicknessMm: hide.thicknessMm,
      shade: hide.shade,
      state: hide.state,
      lot: hide.lot,
      onHand: onHand.map((row) => ({ location: row.locationCode, quantity: row.onHand })),
      workOrders: workOrders.filter((order) => order.cuttable).map((order) => order.number),
    }
  } catch (error) {
    if (isApiError(error) && (error.kind === 'not_found' || error.kind === 'invalid')) return null
    throw error
  }
}

const workOrdersAnswer = z.object({
  workOrders: z.array(
    z.object({
      number: z.string(),
      batchNumber: z.string().nullable(),
      status: z.string(),
      dueDate: z.string().nullable(),
      style: z.object({ code: z.string(), name: z.string() }),
      colourways: z.array(z.string()),
      pieces: z.number(),
      toCut: z.number(),
      sizesLeft: z.array(z.string()),
    }),
  ),
})

/** The work order with this number (cutting's list: released and in progress), or null. */
export async function lookupWorkOrder(api: ApiClient, number: string): Promise<WorkOrderCard | null> {
  try {
    const { workOrders } = await api.get('/production/cutting/work-orders', { query: { number, limit: 1 }, schema: workOrdersAnswer })
    const order = workOrders[0]
    if (!order) return null
    return {
      kind: 'workOrder',
      number: order.number,
      batchNumber: order.batchNumber,
      status: order.status,
      style: `${order.style.code} · ${order.style.name}`,
      dueDate: order.dueDate,
      pieces: order.pieces,
      toCut: order.toCut,
      sizesLeft: order.sizesLeft,
      colourways: order.colourways,
    }
  } catch (error) {
    if (isApiError(error) && (error.kind === 'not_found' || error.kind === 'invalid')) return null
    throw error
  }
}

const locationsAnswer = z.object({
  sites: z.array(z.object({ id: z.string(), locations: z.array(z.object({ code: z.string(), labelCode: z.string().nullable().optional(), name: z.string(), kind: z.string(), status: z.string(), path: z.array(z.string()) })) })),
})

/** The site's location with this code, or with this code on its printed label (any case), or null. */
export async function lookupLocation(api: ApiClient, siteId: string, code: string): Promise<LocationCard | null> {
  const { sites } = await api.get('/inventory/locations', { query: { siteId }, schema: locationsAnswer })
  const wanted = code.trim().toUpperCase()
  const places = sites.flatMap((site) => site.locations)
  const found = places.find((location) => location.code.toUpperCase() === wanted) ?? places.find((location) => location.labelCode?.toUpperCase() === wanted)
  return found ? { kind: 'location', code: found.code, name: found.name, locationKind: found.kind, path: found.path } : null
}
