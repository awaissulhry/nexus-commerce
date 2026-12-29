import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LOCALES } from '@nexus/factory-domain/email/rules'
import { PARTS } from '@nexus/factory-domain/org/parts'

/**
 * The office sign-in routes' contracts (features PLT-047, PLT-048, PLT-063, PLT-070). Secrets go in bodies, never in a
 * URL (the access log records route patterns only, but a proxy's might record more). Lengths are capped before any
 * hashing; the password's own rules come from factory-domain's auth/password when one is set.
 */

const tenantSlug = z.string().trim().min(1).max(64)
const emailText = z.string().trim().min(3).max(320)
const passwordText = z.string().min(1).max(1024)
const codeText = z.string().trim().min(1).max(32)
export const tokenText = z.string().min(1).max(200)

export const sessionUser = output({ id: id(), email: z.string(), displayName: z.string(), locale: z.string() })
export const mfaView = output({
  /** Two-factor is set up. */
  enabled: z.boolean(),
  /** Two-factor is required for this person (owners, requireMfa). */
  required: z.boolean(),
  /** This session may use the person's permissions (not required, or proved on it). */
  satisfied: z.boolean(),
})
const sessionTimes = output({ idleExpiresAt: instant(), absoluteExpiresAt: instant() })

/** A session started: the cookies are set; the web keeps the CSRF token for the `x-csrf-token` header. */
export const signedInBody = output({ status: z.literal('signed_in'), csrfToken: z.string(), user: sessionUser, mfa: mfaView, session: sessionTimes })

export const signInContract = defineContract({
  body: input({ tenant: tenantSlug, email: emailText, password: passwordText, code: codeText.optional() }),
  response: {
    200: z.discriminatedUnion('status', [
      signedInBody,
      /** The password is right; send it again with a code from the authenticator app (or a recovery code). */
      output({ status: z.literal('totp_required') }),
      /** An administrator required a new password: set it with this token (password reset), then sign in. */
      output({ status: z.literal('password_change_required'), resetToken: z.string(), expiresAt: instant() }),
    ]),
  },
})

export const signOutContract = defineContract({ response: { 200: output({ status: z.literal('signed_out') }) } })

export const meContract = defineContract({
  response: {
    200: output({
      user: sessionUser,
      tenant: output({ id: id(), slug: z.string(), name: z.string() }),
      company: output({ id: id(), code: z.string(), name: z.string(), country: z.string(), timeZone: z.string() }).nullable(),
      /**
       * The active companies the person's live roles reach, by code (the sign-in opens one of them; the company
       * switcher offers them). Listed before two-factor is proved too: the person must reach their own profile to set
       * it up. Empty for a person with no role.
       */
      companies: z.array(output({ id: id(), code: z.string(), name: z.string(), country: z.string(), timeZone: z.string() })),
      /**
       * B-W2b-05 (PLT-008): the active sites of the screen's company that the person's live roles reach (the top bar's
       * switcher offers them), by code; empty without a company.
       */
      sites: z.array(output({ id: id(), code: z.string(), name: z.string(), /** The clock of the plant: its people's and its goods' day. */ timeZone: z.string() })),
      /** The person reaches every site of the screen's company (a role that reaches it has no site limit). */
      allSites: z.boolean(),
      session: sessionTimes.extend({
        id: id(),
        createdAt: instant(),
        stepUpUntil: instant().nullable(),
        /** B-W2b-404: step-up is locked until then after too many wrong codes in a row (null: not locked). */
        stepUpLockedUntil: instant().nullable(),
        /** B-W2b-404: how many wrong codes in a row from now lock step-up (0 while locked). */
        stepUpFailuresLeft: z.number().int(),
      }),
      mfa: mfaView.extend({
        recoveryCodesLeft: z.number().int(),
        /** A set-up waits for its code (the first one, or a new phone's): the key itself is never given out a second time. */
        setupWaits: z.boolean(),
      }),
      /** The screen's company's staff privacy notice in force and whether this person acknowledged it (B-W1-36); null: none. */
      staffNotice: output({ noticeId: id(), label: z.string(), acknowledged: z.boolean() }).nullable(),
      /** The page this person begins with, inside their company ("Start with this page"); null: Today. */
      startPage: z.string().nullable(),
      /** The parts of the app the screen's company uses (factory-domain org/parts): what is shown, never what somebody may do; [] without a company. */
      partsOn: z.array(z.enum(PARTS)),
      /** What the session's grants allow (the web hides what is not listed). */
      permissions: z.array(z.string()),
    }),
  },
})

export const stepUpContract = defineContract({
  body: input({ code: codeText }),
  response: { 200: output({ stepUpUntil: instant() }) },
})

export const totpSetupContract = defineContract({
  response: { 200: output({ secret: z.string(), otpauthUri: z.string() }) },
})

export const totpCancelContract = defineContract({
  response: { 200: output({ status: z.literal('cancelled') }) },
})

export const totpConfirmContract = defineContract({
  body: input({ code: codeText }),
  /** Shown once: the web asks the person to keep them. */
  response: { 200: output({ recoveryCodes: z.array(z.string()) }) },
})

/** gh-b-5: 10 new recovery codes after a fresh code; shown once (the old ones stop). */
export const recoveryCodesContract = defineContract({
  response: { 200: output({ recoveryCodes: z.array(z.string()) }) },
})

export const totpDisableContract = defineContract({
  body: input({ password: passwordText }),
  response: { 200: output({ status: z.literal('off') }) },
})

/** The signed-in person changes their own password: the current one first (a wrong one counts towards the lockout). */
export const passwordChangeContract = defineContract({
  body: input({ currentPassword: passwordText, password: passwordText }),
  /** Every other session of the person ended; this one goes on. */
  response: { 200: output({ status: z.literal('password_changed'), sessionsEnded: z.number().int() }) },
})

/** The signed-in person's interface language (PLT-127): the office speaks it from the next page on. */
export const localeContract = defineContract({
  body: input({ locale: z.enum(LOCALES) }),
  response: { 200: output({ locale: z.enum(LOCALES) }) },
})

/**
 * "Start with this page": the page an office person begins with, kept with the person (every computer of theirs). An address inside a
 * company: a page, or a saved view of a list. It gives no right: the web opens it only while they may open the page. Null: Today.
 */
export const START_PAGE = /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*(?:\?savedView=[0-9a-fA-F-]{36})?$/
const startPage = z.string().max(200).regex(START_PAGE, 'Expected a page such as /sales/orders.').nullable()
export const startPageContract = defineContract({
  body: input({ page: startPage }),
  response: { 200: output({ startPage: z.string().nullable() }) },
})

export const resetRequestContract = defineContract({
  body: input({ tenant: tenantSlug, email: emailText }),
  /** The same answer whether or not the address has an account. */
  response: { 200: output({ status: z.literal('requested') }) },
})

export const resetContract = defineContract({
  body: input({ token: tokenText, password: passwordText, /** Only for a link that asks it: the code the office told. */ code: z.string().trim().regex(/^\d{6}$/).optional() }),
  response: { 200: output({ status: z.literal('password_set') }) },
})

export type SignInBody = z.infer<typeof signInContract.body>
export type SignedInBody = z.infer<typeof signedInBody>
