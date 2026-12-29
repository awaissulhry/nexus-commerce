import { z } from 'zod'
import { KIOSK_HOME_TESTS } from '@nexus/factory-domain/auth/floor/kiosk'
import { FLOOR_TONES } from '@nexus/factory-domain/auth/floor/literacy'
import { DEVICE_MODES } from '@nexus/factory-domain/auth/floor/modes'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { LANGUAGE_STATES } from '@nexus/factory-domain/privacy/floor-languages'
import { SCAN_SUBJECTS } from '@nexus/factory-domain/production/settings/monitoring'
import { workerNoticeGateView } from '../../privacy/contract'

/**
 * Floor sign-in (plan A1 §3.10 "Floor"; features PLT-018, PLT-019, PLT-056, PLT-057, PLT-058, PLT-060, PLT-062,
 * PLT-226). A secret (an enrolment code, a badge code, a PIN) appears in an answer only once, to the administrator who
 * made it; nothing about a worker beyond what the work needs (GDPR art. 5(1)(c)), and no productivity figure.
 */

export const DEVICE_KINDS = ['TABLET', 'HANDHELD', 'PC'] as const
const DEVICE_STATUSES = ['PENDING', 'ACTIVE', 'REVOKED'] as const
const WORKER_STATUSES = ['ACTIVE', 'INACTIVE'] as const
const BADGE_STATUSES = ['ACTIVE', 'LOST', 'REVOKED'] as const

const version = z.number().int().min(1)
const reason = z.string().trim().min(1).max(500)
const pin = z.string().max(12)
const locale = z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/, 'Expected a language code such as it, en or ro.')
/**
 * owb-fl-f1b (S5 fl7's ask, shared-asks 2026-11-28 09:32; pick J): the site as the floor answers carry it — its name and its floor
 * languages (Site.floorLocales). The floor app turns a language such as Urdu on for a tablet or a person only where the site lists it.
 */
// owr-a-gh7 (glitch hunt 2026-12-07, row A3): + the site's clock (Site.timezone, IANA): the floor shows every time in it (a site in
// Pakistan is Asia/Karachi), as the server already counts its shifts and days (store.ts siteTiming).
const floorSite = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  floorLocales: z.array(z.string()),
  timeZone: z.string(),
  /** The number to call when someone is badly hurt (./emergency.ts): with every answer, so the red page has it with no network too. */
  emergencyNumber: z.string(),
})
/** The work centre kinds of factory-db (WorkCentreKind): what the station does, so the tablet knows its mode. */
export const WORK_CENTRE_KINDS = ['CUTTING', 'SEWING', 'ASSEMBLY', 'FINISHING', 'INSPECTION', 'PACKING', 'SUBCONTRACT'] as const
/** The device's station, with the kind of its work centre. */
const stationRef = output({ id: id(), code: z.string(), name: z.string(), workCentreKind: z.enum(WORK_CENTRE_KINDS) })
const workerRef = output({ id: id(), displayName: z.string(), locale: z.string() })
// ---- B-W2b-52: modes (MES-181, MES-186), crews (PLT-059), the kiosk check (PLT-227), icon and tone first (MES-188) ----
export { DEVICE_MODES }
/** Icon and tone first (MES-188): a design-system icon id and a semantic tone; the screen says the word. */
const look = output({ icon: z.string(), tone: z.enum(FLOOR_TONES) })
/** The line a LINE or DISPLAY device shows (its own or its station's), or a station tablet's station's line. */
const lineRef = output({ id: id(), code: z.string(), name: z.string() })
/** What the device's mode means for the tablet (factory-domain auth/floor/modes MODE_RULES). */
const modeRules = output({
  /** Who signs in: anyone of the site, only the phone's person, or nobody (a line board). */
  signIn: z.enum(['ANYONE', 'ONE_PERSON', 'NOBODY']),
  /** Where the tablet goes first: Home after a sign-in, the Line view after a sign-in, or the line board without one. */
  landing: z.enum(['HOME', 'LINE_VIEW', 'LINE_BOARD']),
  /** Several workers may sign in, one active (station tablets only). */
  crew: z.boolean(),
  /** The kiosk lock guide applies (never a person's own phone). */
  kiosk: z.boolean(),
  look,
})
/** The language the device's voice reads the screen in (BCP 47; the DS ReadAloudButton draws nothing without a voice). */
const speech = output({ lang: z.string() })
/** One worker signed in on a crew tablet: a chip of the crew strip (their own name on their own tablet; never a list elsewhere). */
const crewMember = output({ workerId: id(), displayName: z.string(), locale: z.string(), active: z.boolean(), joinedAt: instant(), look })
export const crewView = output({
  id: id(),
  startedAt: instant(),
  /** Workers signed in at once: the site's crew size (owr-s5-ov-c3b, C23: 4 by default; a team leader adds more with a reason). */
  max: z.number().int(),
  /** Who is signed in on the crew, by joining; exactly one active while someone proved it is them since the last leave. */
  members: z.array(crewMember),
})
const sessionTimes = output({
  startedAt: instant(),
  idleExpiresAt: instant(),
  endsAt: instant(),
  /** The site's idle minutes: the tablet's idle overlay counts them (the server ends the session anyway). */
  idleMinutes: z.number().int(),
  /**
   * Until when signing acts and My day are open without asking the PIN again (POST /floor/step-up). Null: a session
   * started by a badge alone, or a PIN proved too long ago.
   */
  stepUpUntil: instant().nullable(),
  /** Until when that PIN signs normal quality checks (./step-up.ts requireFloorCheckPin). Left out where it is not read: a sign-in, a switch. */
  checkUntil: instant().nullable().optional(),
})

// ---- the floor (an enrolled device) ----

export const deviceInfo = output({
  device: output({ id: id(), name: z.string(), kind: z.enum(DEVICE_KINDS), station: stationRef.nullable(), atWarehouse: z.boolean(), mode: z.enum(DEVICE_MODES) }),
  /** B-W2b-52: what the mode means for this tablet, and the line it shows (null: none). */
  rules: modeRules,
  line: lineRef.nullable(),
  /** B-W2b-52 (MES-188): the voice language of the screen's language while nobody is signed in. */
  speech,
  site: floorSite,
  /** The language of the screen while nobody is signed in (PLT-062): the site's main one (factory-domain mainFloorLanguage), a person's own on their phone. */
  defaultLocale: z.string(),
  /** The site's sign-in rule (Owner answer F1): a badge alone signs in, or the PIN pad follows the badge. */
  signIn: output({ badgeOnly: z.boolean() }),
  /** Someone is signed in on this device now. */
  operatorSignedIn: z.boolean(),
  /**
   * The site's active workers who have a PIN: the names for a sign-in by name and PIN (PLT-058). B-W2b-52: a phone's
   * roster is its one person; a line board's is empty (nobody signs in on it).
   */
  roster: z.array(workerRef),
})

export const enrolDeviceContract = defineContract({
  body: input({ code: z.string().max(200), appVersion: z.string().trim().min(1).max(40).optional() }),
  response: { 200: deviceInfo },
})

// ── B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * A browser that holds no device token at all is not a floor device yet: a normal state, answered 200 in words (the floor
 * app opens its enrol page), never a 401 the browser logs. A token that is there but refused (revoked, forged) stays 401.
 */
const notEnrolledView = output({ device: z.null(), words: z.string() })
export const deviceContract = defineContract({ response: { 200: z.union([deviceInfo, notEnrolledView]) } })
// ── end B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** B-W2b-24 (design admin.devices Status "Network"): the networks a tablet may say it is on (DeviceNetwork). */
export const DEVICE_NETWORKS = ['WIFI', 'ETHERNET', 'CELLULAR', 'OTHER'] as const

/**
 * B-W2a-42 (PLT-241; design admin.devices "Battery", "App version", "actions waiting to sync"): what the tablet says of
 * itself — the floor app's version, its battery when the browser tells it (else null), and how many actions wait in its
 * offline queue (a count of the device's queue, never whose). Sent by the device itself, signed in or not.
 */
export const reportDeviceStateContract = defineContract({
  body: input({
    appVersion: z.string().trim().min(1).max(40),
    batteryPercent: z.number().int().min(0).max(100).nullable(),
    batteryCharging: z.boolean().nullable(),
    queuedActions: z.number().int().min(0).max(100_000),
    /** B-W2b-24: the tablet's network as the browser says it (navigator.connection.type); null or left out: it did not say. */
    network: z.enum(DEVICE_NETWORKS).nullable().optional(),
  }),
  response: { 200: output({ reportedAt: instant(), appUpdated: z.boolean() }) },
})

/**
 * A badge code (scanned) or a worker id (picked by name), and the PIN. The PIN may be left out only with a badge, at
 * a site whose floor settings say a badge alone signs in (`badgeOnlySignIn`); a sign-in by name always needs it.
 */
const credentialFields = { badgeCode: z.string().max(64).optional(), workerId: id().optional(), pin: pin.optional() }
const credentials = input(credentialFields)
export type FloorCredentials = z.infer<typeof credentials>

export const signedIn = output({
  status: z.literal('signed_in'),
  worker: workerRef,
  session: sessionTimes,
  /** An administrator reset the PIN: the worker chooses their own (POST /floor/pin) before anything else works. */
  pinMustChange: z.boolean(),
  /** The worker notice (B-W1-36): open it after sign-in when due; hold the scan tiles while it blocks scans. */
  notice: workerNoticeGateView,
})

export const signInContract = defineContract({ body: credentials, response: { 200: signedIn } })
export const switchContract = defineContract({ body: credentials, response: { 200: signedIn } })
export const signOutContract = defineContract({ response: { 200: output({ status: z.literal('signed_out') }) } })

export const floorMeContract = defineContract({
  response: {
    200: output({
      /** Fix round 21 Dec (FR-5, R3 #13): + the signed-in worker's own employee number (null: none), for the new-PIN pad's rules. */
      worker: workerRef.extend({ employeeCode: z.string().nullable() }),
      device: output({ id: id(), name: z.string(), station: stationRef.nullable(), mode: z.enum(DEVICE_MODES) }),
      /** B-W2b-52: what the mode means, the line it shows, the crew strip (null: one operator) and the person's voice language. */
      rules: modeRules,
      line: lineRef.nullable(),
      crew: crewView.nullable(),
      speech,
      site: floorSite,
      /** The tenant tag of this factory's label codes (factory-domain numbering/scan-id): a label of another is refused. */
      scanTag: z.string(),
      session: sessionTimes,
      pinMustChange: z.boolean(),
      /** The person's own phone and its switch "stay signed in until the shift ends"; null on every other device. */
      phone: output({ staySignedIn: z.boolean() }).nullable(),
      notice: workerNoticeGateView,
      permissions: z.array(z.string()),
      /** What a record of work names at this site: the person who is signed in, or only the station (a device without one then records nothing). */
      workNames: z.enum(SCAN_SUBJECTS),
    }),
  },
})

/** The switch on a person's own phone: stay signed in until the shift ends, or sign out after the site's minutes without a touch. */
export const staySignedInContract = defineContract({
  body: input({ on: z.boolean() }),
  response: { 200: output({ staySignedIn: z.boolean() }) },
})

export const changePinContract = defineContract({
  body: input({ currentPin: pin, newPin: pin }),
  response: { 200: output({ status: z.literal('changed') }) },
})

/** The first PIN of a badge (./first-pin.ts): does this badge choose its PIN now, and the choice itself. */
export const badgeCheckContract = defineContract({ body: input({ badgeCode: z.string().max(64) }), response: { 200: output({ choosesPin: z.boolean(), /** Whose PIN it chooses; null for every other badge. */ name: z.string().nullable() }) } })
export const firstPinContract = defineContract({ body: input({ badgeCode: z.string().max(64), newPin: pin }), response: { 200: output({ status: z.literal('chosen') }) } })

/**
 * B-W2b-52 (PLT-059): crew mode on a station tablet. GET: the open crew (null: one operator) and whether the tablet takes a
 * crew. join: the next person's badge (or name and PIN) from a signed-in tablet: they join and become the active one.
 * switch: a member proves it is them (badge, or PIN): they become the active one. leave: the active one signs out of the
 * crew. end: everyone signs out. Join and switch answer as a sign-in does, with the crew.
 */
export const crewContract = defineContract({ response: { 200: output({ crew: crewView.nullable(), allowed: z.boolean() }) } })
const crewSignedIn = output({
  status: z.literal('signed_in'),
  worker: workerRef,
  session: sessionTimes,
  pinMustChange: z.boolean(),
  notice: workerNoticeGateView,
  crew: crewView,
})
/** owr-s5-ov-c3b (BLOCKS.md C23): `override` — CREW_FULL passed with a reason by the team leader signed in (floor.lead at the site). */
export const crewJoinContract = defineContract({ body: input({ ...credentialFields, override: overrideField().optional() }), response: { 200: crewSignedIn } })
export const crewSwitchContract = defineContract({ body: credentials, response: { 200: crewSignedIn } })
export const crewLeaveContract = defineContract({ response: { 200: output({ status: z.literal('left'), crew: crewView.nullable() }) } })
export const crewEndContract = defineContract({ response: { 200: output({ status: z.literal('ended') }) } })

/**
 * B-W2b-52 (PLT-227): the kiosk lock guide's honest check, reported by the tablet (signed in or not): what it could check
 * itself (full screen, installed; null: its browser does not say) and what the person said after pressing Home. Kept on
 * the device's history; the answer is the check in rows, never "locked" (Android does not tell a web app it is pinned).
 */
const kioskRow = output({ id: z.enum(['fullScreen', 'installed', 'pinned']), state: z.enum(['ok', 'no', 'unknown']), source: z.enum(['TABLET', 'PERSON', 'NOBODY']), look })
export const kioskCheckContract = defineContract({
  body: input({ fullScreen: z.boolean().nullable(), installed: z.boolean().nullable(), homeTest: z.enum(KIOSK_HOME_TESTS) }),
  response: { 200: output({ checkedAt: instant(), applies: z.boolean(), rows: z.array(kioskRow), lockedKnown: z.literal(false), looksLocked: z.boolean() }) },
})

/** The signed-in worker proves their PIN again: signing acts and My day open until `stepUpUntil`. */
export const floorStepUpContract = defineContract({
  body: input({ pin }),
  response: { 200: output({ stepUpUntil: instant(), checkUntil: instant() }) },
})

// ---- the Office: devices ----

export const deviceView = output({
  id: id(),
  siteId: id(),
  stationId: id().nullable(),
  /** The office said that it stands at the warehouse: it receives and moves goods, and needs no station. */
  atWarehouse: z.boolean(),
  name: z.string(),
  kind: z.enum(DEVICE_KINDS),
  status: z.enum(DEVICE_STATUSES),
  enrolledAt: instant().nullable(),
  lastSeenAt: instant().nullable(),
  appVersion: z.string().nullable(),
  /** B-W2a-42: what the tablet last said of itself (null until it reports): battery, charging, actions waiting to sync. */
  batteryPercent: z.number().int().nullable(),
  batteryCharging: z.boolean().nullable(),
  queuedActions: z.number().int().nullable(),
  statusReportedAt: instant().nullable(),
  revokedAt: instant().nullable(),
  /** Someone is signed in on it now (never who: the registry is not a presence board). */
  inUse: z.boolean(),
  /** B-W2b-24: since when it is in use (the session's start; null when nobody is signed in). Never who. */
  inUseSince: instant().nullable(),
  /** B-W2b-24: the network the tablet last said it was on (null: it never said, or its browser does not tell). */
  network: z.enum(DEVICE_NETWORKS).nullable(),
  /**
   * B-W2b-52 (MES-181, MES-186): what it is for, the line it shows (LINE, DISPLAY; null: its station's) and the worker a
   * PHONE is for (an id: the name only inside the device's record, never in this list).
   */
  mode: z.enum(DEVICE_MODES),
  lineId: id().nullable(),
  personalWorkerId: id().nullable(),
  /** B-W2b-52 (PLT-227): the tablet's last kiosk check, as it reported it (null: never). Never "locked". */
  kiosk: output({ checkedAt: instant(), fullScreen: z.boolean().nullable(), installed: z.boolean().nullable(), homeTest: z.enum(KIOSK_HOME_TESTS), looksLocked: z.boolean() }).nullable(),
  version: z.number().int(),
})
export type DeviceView = z.infer<typeof deviceView>

/**
 * The one-time enrolment code, shown once as a QR code; the tablet trades it within `expiresAt`. Null when the answer
 * comes from an Idempotency-Key receipt (a repeat): the code was never stored, ask for a new one.
 */
const enrolmentView = output({ code: z.string(), url: z.string(), qrSvg: z.string(), expiresAt: instant() })

export const listDevicesContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: { 200: output({ devices: z.array(deviceView) }) },
})

export const createDeviceContract = defineContract({
  body: input({
    siteId: id(),
    stationId: id().optional(),
    /** A tablet without a station that stands at the warehouse. */
    atWarehouse: z.boolean().optional(),
    name: z.string().trim().min(1).max(100),
    kind: z.enum(DEVICE_KINDS).optional(),
    /** B-W2b-52: what it is for (default STATION), the line a LINE or DISPLAY device shows, the worker a PHONE is for. */
    mode: z.enum(DEVICE_MODES).optional(),
    lineId: id().optional(),
    personalWorkerId: id().optional(),
  }),
  response: { 200: output({ device: deviceView, enrolment: enrolmentView.nullable() }) },
})

export const renewEnrolmentContract = defineContract({
  params: input({ deviceId: id() }),
  response: { 200: output({ device: deviceView, enrolment: enrolmentView.nullable() }) },
})

export const editDeviceContract = defineContract({
  params: input({ deviceId: id() }),
  body: input({
    version,
    name: z.string().trim().min(1).max(100).optional(),
    stationId: id().nullable().optional(),
    /** Said of a tablet without a station; a station, or another mode, takes it back by itself. */
    atWarehouse: z.boolean().optional(),
    /** B-W2b-52: a new mode, line or person (while nobody is signed in on the device). */
    mode: z.enum(DEVICE_MODES).optional(),
    lineId: id().nullable().optional(),
    personalWorkerId: id().nullable().optional(),
  }),
  response: { 200: deviceView },
})

export const revokeDeviceContract = defineContract({
  params: input({ deviceId: id() }),
  body: input({ version: version.optional(), reason: reason.optional() }),
  response: { 200: deviceView },
})

/** A site's emergency number: what the floor shows, what the site starts with by its country, and whether the office said that it is right. */
export const emergencyView = output({ siteId: id(), number: z.string(), start: z.string(), confirmed: z.boolean() })

const settingsView = output({
  siteId: id(),
  idleMinutes: z.number().int(),
  shiftEnds: z.array(z.string()),
  /** A badge alone signs a worker in (Owner answer F1 a); false (the default): badge and PIN. */
  badgeOnlySignIn: z.boolean(),
  /** owr-s5-ov-c3b (BLOCKS.md C23): workers on one station tablet's crew (1–12; 4 by default); a team leader adds more with a reason. */
  crewMaxMembers: z.number().int(),
  timeZone: z.string(),
  /** The number to call when someone is badly hurt (./emergency.ts). */
  emergency: emergencyView,
  /** Null while the site uses the defaults. */
  version: z.number().int().nullable(),
})

export const getSettingsContract = defineContract({ params: input({ siteId: id() }), response: { 200: settingsView } })

export const putSettingsContract = defineContract({
  params: input({ siteId: id() }),
  body: input({
    idleMinutes: z.number().int(),
    shiftEnds: z.array(z.string().max(5)).max(24),
    /** Left out: unchanged (false on a site's first row). */
    badgeOnlySignIn: z.boolean().optional(),
    /** owr-s5-ov-c3b (C23): a whole number from 1 to 12 (the words: factory-domain crewSizeProblems). Left out: unchanged (4 on a first row). */
    crewMaxMembers: z.number().int().optional(),
    version: version.optional(),
  }),
  response: { 200: settingsView },
})

/** "This number is right": as it stands, or typed anew; null: the start of the site's country. */
export const putEmergencyContract = defineContract({
  params: input({ siteId: id() }),
  body: input({ number: z.string().max(40).nullable() }),
  response: { 200: emergencyView },
})
export type PutEmergencyBody = z.output<typeof putEmergencyContract.body>

// ---- the Office: workers, badges, PINs ----

const badgeRef = output({ id: id(), hint: z.string(), issuedAt: instant() })

export const workerView = output({
  id: id(),
  siteId: id(),
  displayName: z.string(),
  locale: z.string(),
  employeeCode: z.string().nullable(),
  userId: id().nullable(),
  status: z.enum(WORKER_STATUSES),
  hasPin: z.boolean(),
  pinMustChange: z.boolean(),
  /** Locked for a few minutes after wrong PINs. */
  locked: z.boolean(),
  badge: badgeRef.nullable(),
  roles: z.array(output({ workerRoleId: id(), roleId: id(), key: z.string(), name: z.string() })),
  version: z.number().int(),
})
export type WorkerView = z.infer<typeof workerView>

/**
 * What became of the worker's language at their site: its tablets offer it already (THERE), it came on with this change (ON), it waits for a
 * letter to the workers in that language (WAITS), or the floor screens do not speak it (NO_WORDS). Null: the change was not about a language.
 */
const savedWorker = workerView.extend({ language: output({ locale: z.string(), state: z.enum(LANGUAGE_STATES), site: z.string() }).nullable() })
/** A new one also says that a staff record of the same name has no floor sign-in: most likely the same person, and nobody joined the two yet. */
const addedWorker = savedWorker.extend({ sameName: output({ employeeId: id(), name: z.string() }).nullable() })

export const listWorkersContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: { 200: output({ workers: z.array(workerView) }) },
})

export const createWorkerContract = defineContract({
  body: input({
    siteId: id(),
    displayName: z.string().trim().min(1).max(100),
    locale: locale.optional(),
    employeeCode: z.string().trim().min(1).max(32).optional(),
    userId: id().optional(),
    roleIds: z.array(id()).max(10).optional(),
  }),
  response: { 200: addedWorker },
})

export const editWorkerContract = defineContract({
  params: input({ workerId: id() }),
  body: input({
    version,
    displayName: z.string().trim().min(1).max(100).optional(),
    locale: locale.optional(),
    employeeCode: z.string().trim().min(1).max(32).nullable().optional(),
    userId: id().nullable().optional(),
  }),
  response: { 200: savedWorker },
})

export const workerStatusContract = defineContract({
  params: input({ workerId: id() }),
  body: input({ version: version.optional(), reason: reason.optional() }),
  response: { 200: workerView },
})

export const setWorkerRolesContract = defineContract({
  params: input({ workerId: id() }),
  body: input({ roleIds: z.array(id()).max(10) }),
  response: {
    200: workerView.extend({
      /** The worker signs with the PIN from now on and did not before: the PIN they had stopped, and so did every sign-in. */
      startsToSign: z.boolean(),
      /** Then the new PIN, once, to be told; null for who may not keep PINs: the office makes one with …/pin-reset. */
      pin: z.string().nullable(),
    }),
  },
})

export const issueBadgeContract = defineContract({
  params: input({ workerId: id() }),
  response: {
    200: output({
      badge: badgeRef,
      /** The badge code, once: printed as a QR code or barcode (never stored, never shown again; null on a repeat). */
      code: z.string().nullable(),
      /** A role of the worker signs with the PIN: the badge chooses none, the office tells `pin` (once; null on a repeat). */
      signs: z.boolean(),
      pin: z.string().nullable(),
      /** The code grouped for printing under the barcode. */
      printed: z.string().nullable(),
    }),
  },
})

export const revokeBadgeContract = defineContract({
  params: input({ badgeId: id() }),
  body: input({ status: z.enum(['LOST', 'REVOKED']).optional() }),
  response: { 200: output({ id: id(), workerId: id(), status: z.enum(BADGE_STATUSES), revokedAt: instant().nullable() }) },
})

export const resetPinContract = defineContract({
  params: input({ workerId: id() }),
  /** `stopBadge`: the badge is lost too. It stops with the old PIN, so the finder neither signs in nor clocks in. */
  body: input({ stopBadge: z.boolean().optional() }),
  response: {
    200: output({
      /** The new PIN, once, for the worker; they choose their own at their next sign-in (null on a repeat). */
      pin: z.string().nullable(),
      pinMustChange: z.literal(true),
    }),
  },
})

/** The worker chooses a new PIN with the badge (./first-pin.ts); the old one stops at once. */
export const choosePinContract = defineContract({ params: input({ workerId: id() }), response: { 200: output({ choosesPin: z.literal(true) }) } })

export type CreateDeviceBody = z.infer<typeof createDeviceContract.body>
export type EditDeviceBody = z.infer<typeof editDeviceContract.body>
export type RevokeDeviceBody = z.infer<typeof revokeDeviceContract.body>
export type PutSettingsBody = z.infer<typeof putSettingsContract.body>
export type CreateWorkerBody = z.infer<typeof createWorkerContract.body>
export type EditWorkerBody = z.infer<typeof editWorkerContract.body>
export type WorkerStatusBody = z.infer<typeof workerStatusContract.body>
export type RevokeBadgeBody = z.infer<typeof revokeBadgeContract.body>
