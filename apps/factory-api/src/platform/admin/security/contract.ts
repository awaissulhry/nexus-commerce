import { z } from 'zod'
import { DRILL_KEYS } from '@nexus/factory-domain/ops/drills'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { GRAINS } from '@nexus/factory-domain/auth/grains/grains'
import { BACKUP_STATES } from '@nexus/factory-domain/integration-health/backup'
import { UPDATE_TROUBLES } from '@nexus/factory-domain/integration-health/server-update'

/**
 * Security & health (B-W2a-36; PLT-045, PLT-214; SCR-166). Every answer is facts and states in codes: the web says them
 * in words. Never a secret, a token, a money figure or a worker's name.
 */

/** `version`: an own server whose automatic leaves its note; else the line is not there. */
export const STATUS_PARTS = ['version', 'api', 'database', 'jobs', 'scheduled', 'files', 'space', 'backups', 'drill'] as const
export const STATUS_STATES = ['ok', 'warning', 'failing', 'needs', 'unknown'] as const
export const PROTECTION_FACTS = ['inTransit', 'atRest', 'secrets', 'bank', 'headers', 'virusScan'] as const
export const PROTECTION_STATES = ['on', 'off', 'provider', 'partly'] as const
export const DRILL_STATES = ['none', 'failed', 'overdue', 'due_soon', 'ok'] as const
const drillResult = z.enum(['PASSED', 'FAILED'])

export const statusLine = output({
  part: z.enum(STATUS_PARTS),
  state: z.enum(STATUS_STATES),
  /** How many (events waiting, files quarantined …), when the line counts something. */
  count: z.number().int().nullable(),
  /** Minutes (the oldest event waiting). */
  minutes: z.number().int().nullable(),
  /** A day or a time the line names (the last drill, the next one due). */
  at: z.string().nullable(),
  /** Days (since the last drill; left until the next, negative when overdue). */
  days: z.number().int().nullable(),
  /** The whole of which `count` is a part (the disk's GB). */
  of: z.number().int().nullable(),
  /** A mode the line names (the file store's: FAKE, SANDBOX, LIVE). */
  mode: z.string().nullable(),
})
export type StatusLine = z.infer<typeof statusLine>

export const drillStatusView = output({
  state: z.enum(DRILL_STATES),
  lastOn: z.string().nullable(),
  lastResult: drillResult.nullable(),
  daysAgo: z.number().int().nullable(),
  dueOn: z.string().nullable(),
  daysLeft: z.number().int().nullable(),
})

export const drillView = output({
  id: id(),
  drilledOn: z.string(),
  environment: z.string(),
  backupAt: instant().nullable(),
  result: drillResult,
  durationMinutes: z.number().int().nullable(),
  notes: z.string().nullable(),
  /** Checksums only: a key the drill compared, both sides, and whether they matched (older drills may name other keys). */
  checks: z.array(output({ key: z.string(), source: z.string().nullable(), restored: z.string().nullable(), match: z.boolean() })),
  evidenceFileId: id().nullable(),
  performedBy: output({ id: id(), name: z.string() }).nullable(),
  createdAt: instant(),
})
export type DrillView = z.infer<typeof drillView>

export const pageContract = defineContract({
  response: {
    200: output({
      asOf: instant(),
      /**
       * gh-b-6 (glitch hunt 12-07, B15): `own` on an own server (FACTORY_ENV=own-server: no database or file provider; the
       * backups are the copies made on that machine, the files are kept in its own folder); null elsewhere (as before).
       */
      server: z.enum(['own']).nullable(),
      status: z.array(statusLine),
      signIn: output({
        password: output({ minLength: z.number().int(), maxLength: z.number().int() }),
        lockout: output({ afterFailures: z.number().int(), firstLockMinutes: z.number().int(), maxLockMinutes: z.number().int() }),
        /** B-W2b-404: the tenant's office lengths (a part of an hour or a day when so set: 90 minutes is 1.5). */
        sessions: output({ idleHours: z.number(), absoluteDays: z.number(), stepUpMinutes: z.number().int() }),
        /** The office roles and how many ask for two-factor; null without roles.view. */
        twoFactor: output({ officeRoles: z.number().int(), asking: z.number().int(), holdersWithout: z.number().int() }).nullable(),
      }),
      /** Which build runs and what stopped the next one, by the note of an own server's automatic; null: no note. */
      update: output({ state: z.enum(['ok', 'off', ...UPDATE_TROUBLES]), build: z.string().nullable(), runsSince: instant().nullable(), wanted: z.string().nullable(), free: z.number().int().nullable(), need: z.number().int().nullable() }).nullable(),
      backups: output({
        drill: drillStatusView,
        drills: z.array(drillView),
        canRecord: z.boolean(),
        /** The last copy, by the note of an own server's script; null: no note (or a provider keeps them). */
        last: output({ state: z.enum(BACKUP_STATES), finishedAt: instant().nullable(), bytes: z.number().nullable(), copies: z.number().int(), copiesDone: z.number().int(), copiedAt: instant().nullable() }).nullable(),
      }),
      protection: z.array(output({ fact: z.enum(PROTECTION_FACTS), state: z.enum(PROTECTION_STATES), count: z.number().int().nullable() })),
    }),
  },
})

// ---- two-factor per role ---------------------------------------------------------------------------------------------

export const twoFactorHolder = output({ userId: id(), name: z.string().nullable(), twoFactor: z.boolean() })

export const twoFactorRoleView = output({
  id: id(),
  key: z.string(),
  name: z.string(),
  system: z.boolean(),
  requireMfa: z.boolean(),
  /** B-W2b-24: since when it asks (UTC); null when it does not ask, or asked from before the time was kept. */
  requireMfaSince: instant().nullable(),
  /** Why it cannot be turned off: floor, money (sees prices, costs or margins: B-CP-011), template (the ready-made role asks it); null: it can. */
  lock: z.enum(['floor', 'money', 'template']).nullable(),
  /** The ready-made template asks it (a ready-made role never asks less). */
  templateAsks: z.boolean(),
  version: z.number().int(),
  /** Its holders now; names only for a reader with users.view. */
  holders: z.array(twoFactorHolder),
  /** The reader holds this role (nobody changes a role they hold). */
  heldByMe: z.boolean(),
})
export type TwoFactorRoleView = z.infer<typeof twoFactorRoleView>

export const twoFactorListContract = defineContract({ response: { 200: output({ roles: z.array(twoFactorRoleView), canChange: z.boolean() }) } })

const changes = z
  .array(input({ roleId: id(), version: z.number().int().min(1), requireMfa: z.boolean() }))
  .min(1)
  .max(100)

export const twoFactorPreviewContract = defineContract({
  body: input({ changes }),
  response: {
    200: output({
      /** The people asked for two-factor at their next sign-in (asking), or no longer asked (lowering). */
      affected: z.array(twoFactorHolder),
      /** Open sessions without two-factor that keep the role until they end. */
      openSessions: z.number().int(),
      /** What the change would refuse, in words, with the change it is about; empty: it can be made. */
      refusals: z.array(output({ path: z.string(), code: z.enum(['floor', 'money', 'template', 'already', 'notAsked', 'held', 'stale', 'lockOut']), message: z.string() })),
    }),
  },
})

export const twoFactorChangeContract = defineContract({
  body: input({ changes, reason: z.string().trim().min(1).max(500).optional() }),
  response: { 200: output({ roles: z.array(twoFactorRoleView) }) },
})

// ---- restore drills --------------------------------------------------------------------------------------------------

const fingerprint = output(Object.fromEntries(DRILL_KEYS.map((key) => [key, z.string()])) as Record<(typeof DRILL_KEYS)[number], z.ZodString>)

export const fingerprintContract = defineContract({
  querystring: input({ asOf: instant().optional() }),
  response: { 200: output({ asOf: instant(), fingerprint, line: z.string() }) },
})

export const drillsContract = defineContract({ response: { 200: output({ drills: z.array(drillView) }) } })

export const evidenceContract = defineContract({
  body: input({
    /** The drill's id when a file was announced for it before (another try); none: a new id is made. */
    drillId: id().optional(),
    originalName: z.string().trim().min(1).max(200),
    contentType: z.string().max(120),
    sizeBytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  response: {
    201: output({
      drillId: id(),
      file: output({ id: id(), originalName: z.string(), status: z.string() }),
      upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }),
    }),
  },
})

export const evidenceCompleteContract = defineContract({
  params: input({ fileId: id() }),
  response: { 200: output({ file: output({ id: id(), originalName: z.string(), status: z.string() }) }) },
})

export const recordDrillContract = defineContract({
  body: input({
    /** The id the evidence was announced for; none (no evidence): a new id. */
    id: id().optional(),
    drilledOn: businessDate(),
    environment: z.string().trim().min(1).max(120),
    backupAt: instant(),
    /** The restored copy's fingerprint line (`NXF1 orders=… …`), as its Security & health page shows it. */
    restored: z.string().trim().min(1).max(500),
    durationMinutes: z.number().int().min(0).max(10_080).optional(),
    notes: z.string().trim().max(2000).optional(),
    evidenceFileId: id().optional(),
  }),
  response: { 200: output({ drill: drillView, drillStatus: drillStatusView }) },
})

// ---- All settings › Needs attention --------------------------------------------------------------------------------

export const ATTENTION_KINDS = ['integrationFailing', 'mailDomain', 'tabletUnseen', 'drill', 'jobsFailed', 'diskFull', 'twoFactorMissing', 'moneyFurther'] as const

export const attentionContract = defineContract({
  response: {
    200: output({
      asOf: instant(),
      items: z.array(
        output({
          kind: z.enum(ATTENTION_KINDS),
          /** The fact's subject in its own words (a connection's label, a domain, a tablet's name); null when none. */
          subject: z.string().nullable(),
          /** The state behind it: the drill's (none, failed, overdue, due_soon), the mail domain's (PENDING, FAILED …). */
          state: z.string().nullable(),
          /** Since when: an instant (UTC), or a day `YYYY-MM-DD` (the last restore drill's). */
          since: z.string().nullable(),
          count: z.number().int().nullable(),
          days: z.number().int().nullable(),
          /** The Office page that fixes it (`/admin/connections/<id>`, `/admin/security#backups` …). */
          href: z.string(),
          severity: z.enum(['warning', 'critical']),
        }),
      ),
      /** The reads this person may not make (their rows are left out, said so). */
      unread: z.array(z.enum(ATTENTION_KINDS)),
    }),
  },
})

export type RecordDrillBody = z.infer<typeof recordDrillContract.body>
export type EvidenceBody = z.infer<typeof evidenceContract.body>
export type TwoFactorChangeBody = z.infer<typeof twoFactorChangeContract.body>

// ── B-CP-013 (customer page lane, the money wall; Owner O3): "Who sees prices" ───────────────────────────────────────────
// GET /admin/security/price-holders (users.view + money.price): every person who sees our prices now. Facts and codes only,
// never a price; the reader must see prices to read it at all.

/** A holder's status: an invited person's role gives nothing yet, a suspended one's nothing until reactivated. */
export const PRICE_HOLDER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED'] as const

export const priceHolderRoleView = output({
  assignmentId: id(),
  roleId: id(),
  key: z.string(),
  name: z.string(),
  system: z.boolean(),
  /** Every money grain of the role (price among them). */
  grains: z.array(z.enum(GRAINS)),
  requireMfa: z.boolean(),
  /** "All customers", or how many customers the assignment is limited to. */
  allCustomers: z.boolean(),
  customers: z.number().int(),
  allCompanies: z.boolean(),
  companies: z.number().int(),
  /** Since when (validFrom) and until when (validTo; null: until ended). */
  since: instant(),
  until: instant().nullable(),
})

export const priceHolderView = output({
  userId: id(),
  name: z.string(),
  status: z.enum(PRICE_HOLDER_STATUSES),
  /** Two-factor is set up (a confirmed authenticator). */
  twoFactor: z.boolean(),
  roles: z.array(priceHolderRoleView),
})

/** An outside accountant (a guest of an adviser firm) whose portal role sees prices; a guest's access always ends. */
export const priceGuestView = output({
  userId: id(),
  name: z.string(),
  status: z.enum(PRICE_HOLDER_STATUSES),
  firm: output({ id: id(), name: z.string() }).nullable(),
  roleKey: z.string(),
  until: instant().nullable(),
})

const priceHoldersAnswer = output({
  asOf: instant(),
  people: z.array(priceHolderView),
  guests: z.array(priceGuestView),
})
export type PriceHoldersAnswer = z.infer<typeof priceHoldersAnswer>

export const priceHoldersContract = defineContract({ response: { 200: priceHoldersAnswer } })
// ── end B-CP-013 ──
