import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LOCALES } from '@nexus/factory-domain/email/rules'
import { PARTY_KINDS } from '@nexus/factory-domain/parties/rules'
import { PARTY_TAX_MODES } from '@nexus/factory-domain/parties/tax'
import { proofBody } from '../../abuse/contract'

/**
 * The portal sign-in routes' contracts (B-W2b-159; PLT-050, PLT-066). Codes and tokens go in bodies, never in a URL.
 * Every public route takes an optional `proof` (a solved challenge of GET /abuse/challenge), needed only after it answered
 * 429 with the issue `challenge`.
 */

const tenantSlug = z.string().trim().min(1).max(64)
const companyCode = z.string().trim().regex(/^[A-Za-z0-9._-]{1,32}$/)
const emailText = z.string().trim().min(3).max(320)
const codeText = z.string().trim().min(1).max(32)
const tokenText = z.string().min(1).max(200)

const portalWho = {
  /** The tenant's slug: whose portal address this is (/p/signin on the company's portal address). */
  tenant: tenantSlug,
  /** The company's code; left out: the tenant's only active company. */
  company: companyCode.optional(),
  email: emailText,
  proof: proofBody.optional(),
}

const sent = output({
  status: z.literal('sent'),
  /** How long the code and the link work, if the address is invited ("They work for 15 minutes"). */
  expiresInSeconds: z.number().int(),
  /** "Send a new code" is held this long (a new code at most once a minute). */
  resendAfterSeconds: z.number().int(),
})

export const startContract = defineContract({
  body: input(portalWho),
  /** The same answer whether or not the address is invited: "If … is invited, we sent a link and a code." */
  response: { 200: sent },
})

/** A password as typed. A NEW one that is not good enough: 400 `body/password/<fault>` (factory-domain auth/password/rules). */
const passwordText = z.string().min(1).max(1024)
/** "Keep me signed in" on this device: 30 days, for a customer's people while the tenant did not shorten its portal sessions. */
const keep = z.boolean().optional()

const sessionTimes = output({ idleExpiresAt: instant(), absoluteExpiresAt: instant() })

export const signedInBody = output({
  status: z.literal('signed_in'),
  /** The CSRF double-submit token (the browser's, kept): send it as `x-csrf-token` on every unsafe request. */
  csrfToken: z.string(),
  user: output({ id: id(), email: z.string(), displayName: z.string(), locale: z.string() }),
  party: output({ id: id(), name: z.string() }),
  company: output({ id: id(), code: z.string(), name: z.string() }),
  session: sessionTimes,
  /** The first visit asks for the portal terms (POST /portal/first-visit); until then the session may do nothing else. */
  termsDue: z.boolean(),
  /** This sign-in set the person's new password (only a customer's people have one). */
  passwordSet: z.boolean(),
})

/** One answer (401) for an unknown address, no password, a wrong one and a locked login. */
export const passwordContract = defineContract({
  body: input({ ...portalWho, password: passwordText, keep }),
  response: { 200: signedInBody },
})

/** "Ask for a new link": the same answer for every address. */
export const askContract = defineContract({
  body: input(portalWho),
  response: { 200: output({ status: z.literal('asked') }) },
})

export const codeContract = defineContract({
  /** `password`: a new one, set with the code ("I forgot my password"). */
  body: input({ ...portalWho, code: codeText, password: passwordText.optional(), keep }),
  response: { 200: signedInBody },
})

export const linkPreviewContract = defineContract({
  body: input({ token: tokenText, proof: proofBody.optional() }),
  /** "Continue to the <Company> portal as anna@brand.example" — reading it does not use the link. */
  response: { 200: output({ company: output({ code: z.string(), name: z.string() }), email: z.string() }) },
})

export const linkContract = defineContract({
  body: input({ token: tokenText, keep, proof: proofBody.optional() }),
  response: { 200: signedInBody },
})

// ---- the first visit by the invitation's own link (welcome.ts) -----------------------------------------------------------------

const termsShown = input({ noticeId: id(), noticeLocale: z.string().trim().regex(/^[a-z]{2}$/), sha256: z.string().regex(/^[0-9a-f]{64}$/) })

export const welcomePreviewContract = defineContract({
  body: input({ token: tokenText, locale: z.enum(LOCALES).optional(), proof: proofBody.optional() }),
  /** Reading it does not use the link. */
  response: {
    200: output({
      company: output({ id: id(), code: z.string(), name: z.string() }),
      /** Whose people the person is one of. */
      organisation: z.string(),
      person: output({ displayName: z.string(), email: z.string(), locale: z.enum(LOCALES) }),
      expiresAt: instant(),
      /** The person chooses a password on this page (a customer's people). */
      password: z.boolean(),
      /** "Keep me signed in" is offered. */
      mayKeep: z.boolean(),
      /** The portal terms in force, to read before the yes (null: none published). */
      terms: output({ noticeId: id(), label: z.string(), locale: z.string(), body: z.string(), sha256: z.string() }).nullable(),
      /** Why Start would refuse now (the link stays good until its end); null: the person may start. */
      problem: z.enum(['PAUSED', 'ENDED', 'INVITATION_ENDED', 'PORTAL_OFF', 'TERMS_NOT_PUBLISHED']).nullable(),
    }),
  },
})

export const welcomeAcceptContract = defineContract({
  body: input({
    token: tokenText,
    /** The language the person read the page in: it becomes theirs. */
    locale: z.enum(LOCALES).optional(),
    /** The person's yes to the portal terms: the version, the language and the fingerprint of the text shown. */
    terms: termsShown,
    /** Needed from a customer's person; of anybody else it is not read. */
    password: passwordText.optional(),
    keep,
    proof: proofBody.optional(),
  }),
  response: { 200: signedInBody },
})

// ---- a new password by a link the office gave by hand (password-link.ts) ---------------------------------------------------------

export const passwordLinkPreviewContract = defineContract({
  body: input({ token: tokenText, proof: proofBody.optional() }),
  /** Reading it does not use the link. */
  response: {
    200: output({
      company: output({ id: id(), code: z.string(), name: z.string() }),
      organisation: z.string(),
      person: output({ displayName: z.string(), email: z.string(), locale: z.enum(LOCALES) }),
      expiresAt: instant(),
      /** The office person who made the link. */
      madeBy: z.string().nullable(),
      mayKeep: z.boolean(),
      problem: z.enum(['PAUSED', 'ENDED', 'INVITATION_ENDED', 'PORTAL_OFF', 'TERMS_NOT_PUBLISHED']).nullable(),
    }),
  },
})

export const passwordLinkSetContract = defineContract({
  body: input({ token: tokenText, password: passwordText, keep, proof: proofBody.optional() }),
  response: { 200: signedInBody },
})

export const signOutContract = defineContract({ response: { 200: output({ status: z.literal('signed_out') }) } })

const termsState = output({ noticeId: id(), label: z.string(), acknowledged: z.boolean() })
/** The name as printed ("in liquidazione" when it is) and the lines under it, as the company's documents print them. */
const legalBlock = output({ name: z.string(), lines: z.array(z.string()) })

export const meContract = defineContract({
  response: {
    200: output({
      user: output({
        id: id(),
        email: z.string(),
        displayName: z.string(),
        locale: z.string(),
        /** CUSTOMER, SUPPLIER, SUBCONTRACTOR or GUEST: which portal (null in an office preview). */
        partnerKind: z.string().nullable(),
        /** The end of access (PLT-022); null: none. */
        accessUntil: instant().nullable(),
        /** A password is set: "Confirm it's you" can ask for it instead of a code. False: none yet, or a person who has none. */
        hasPassword: z.boolean(),
      }),
      /**
       * B-W2b-173: the party's `code` is the portal's address (`/p/<code>/…`, the links the API hands out); `kinds` are its
       * partner kinds (CUSTOMER, SUPPLIER, SUBCONTRACTOR, GUEST): an office preview has no person's kind, so the frame
       * draws the rail of the party's.
       */
      party: output({ id: id(), name: z.string(), code: z.string(), kinds: z.array(z.string()) }),
      /** B-W2b-173: `legal` = the company's legal block (c.c. art. 2250) in each language, for the portal's foot; `timeZone` = its clock, the one of its papers. */
      company: output({ id: id(), code: z.string(), name: z.string(), timeZone: z.string(), legal: output({ it: legalBlock, en: legalBlock }) }),
      session: sessionTimes.extend({ id: id(), createdAt: instant(), stepUpUntil: instant().nullable(), /** "Keep me signed in" on this device. */ kept: z.boolean() }),
      /** An office person previewing this portal (read-only; B-W2b-162). */
      preview: z.boolean(),
      terms: termsState.nullable(),
      termsDue: z.boolean(),
      /** What the session's grants allow (nothing before the first visit). */
      permissions: z.array(z.string()),
      /** The company shows packages to its customers (its own switch); false: the page and its doors are not there. */
      packages: z.boolean(),
      /** Photos and files can be added from outside here (else a page says so before anybody picks one). */
      filesOpen: z.boolean(),
      /** Mail can leave the company's address now (else no page promises one). */
      mailGoes: z.boolean(),
    }),
  },
})

export const refreshContract = defineContract({ response: { 200: sessionTimes } })

/** B-W2b-173 (SCM-101): the person's own language, from the portal's person menu (the pages and their e-mails speak it). */
export const localeContract = defineContract({
  body: input({ locale: z.enum(LOCALES) }),
  response: { 200: output({ locale: z.enum(LOCALES), changed: z.boolean() }) },
})

export const termsContract = defineContract({
  querystring: input({ locale: z.string().trim().regex(/^[a-z]{2}$/).optional() }),
  response: {
    200: output({
      notice: output({
        id: id(),
        kind: z.literal('PORTAL_TERMS'),
        label: z.string(),
        versionNo: z.number().int(),
        publishedAt: instant().nullable(),
        locale: z.string(),
        body: z.string(),
        /** Send it back with the acknowledgement: it proves which text was shown. */
        sha256: z.string(),
        languages: z.array(z.string()),
        languageReady: z.boolean(),
      }).nullable(),
      acknowledged: z.boolean(),
      means: z.string(),
    }),
  },
})

export const firstVisitContract = defineContract({
  body: input({
    displayName: z.string().trim().min(1).max(120).optional(),
    locale: z.enum(LOCALES).optional(),
    noticeId: id(),
    noticeLocale: z.string().trim().regex(/^[a-z]{2}$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  response: { 200: output({ acknowledged: z.literal(true), changed: z.boolean(), label: z.string() }) },
})

export const stepUpStartContract = defineContract({
  response: { 200: output({ status: z.literal('sent'), to: z.string(), expiresInSeconds: z.number().int(), resendAfterSeconds: z.number().int() }) },
})

export const stepUpContract = defineContract({
  body: input({ code: codeText }),
  response: { 200: output({ stepUpUntil: instant() }) },
})

/** "Confirm it's you" with the own password. */
export const stepUpPasswordContract = defineContract({
  body: input({ password: passwordText }),
  response: { 200: output({ stepUpUntil: instant() }) },
})

/** The person's own new password, after "Confirm it's you" (403 `stepUp` without). */
export const changePasswordContract = defineContract({
  body: input({ password: passwordText }),
  response: { 200: output({ changed: z.literal(true), sessionsEnded: z.number().int() }) },
})

// ---- B-W2b-196: the Account page's own (design portal.customer.account; SAL-066) ----------------------------------------

/** The person's own name and language (the profile card's one Save). */
export const profileContract = defineContract({
  body: input({ displayName: z.string().trim().min(1).max(120).optional(), locale: z.enum(LOCALES).optional() }),
  response: { 200: output({ displayName: z.string(), locale: z.string(), changed: z.boolean() }) },
})

/** The person's own live portal sessions; `userAgent` as the browser said it at sign-in (never the network). */
export const sessionsContract = defineContract({
  response: {
    200: output({
      /** The person's password; null: a person who has none (a supplier's, a workshop's, an adviser's; a preview). */
      password: output({ changedAt: instant().nullable(), /** In these 90 days a link this office person gave by hand set a password. */ helped: output({ by: z.string(), at: instant() }).nullable(), /** In these 90 days a device was signed out after wrong passwords in a row (its name and place, when known). */ thrownOut: output({ at: instant(), where: z.string().nullable() }).nullable() }).nullable(),
      sessions: z.array(
        output({
          id: id(),
          /** This browser's session. */
          current: z.boolean(),
          createdAt: instant(),
          lastSeenAt: instant(),
          idleExpiresAt: instant(),
          absoluteExpiresAt: instant(),
          userAgent: z.string().nullable(),
          kept: z.boolean(),
        }),
      ),
    }),
  },
})

export const endOthersContract = defineContract({ response: { 200: output({ ended: z.number().int() }) } })

const partyAddress = output({ name: z.string().nullable(), line1: z.string(), line2: z.string().nullable(), postalCode: z.string(), city: z.string(), province: z.string().nullable(), country: z.string() })

/** What the factory holds for invoicing the organisation, read-only. No amount. */
export const companyContract = defineContract({
  response: {
    200: output({
      company: output({
        legalName: z.string(),
        tradeName: z.string().nullable(),
        kind: z.enum(PARTY_KINDS),
        country: z.string(),
        currency: z.string(),
        language: z.string(),
        /** The tax identity in force today (null: none recorded). */
        taxIdentity: output({ country: z.string(), taxMode: z.enum(PARTY_TAX_MODES), vatNumber: z.string().nullable(), fiscalCode: z.string().nullable(), sdiRecipientCode: z.string().nullable(), pec: z.string().nullable(), validFrom: businessDate() }).nullable(),
        invoiceAddress: partyAddress.nullable(),
        /** The registered office when it is not the invoice address. */
        registeredOffice: partyAddress.nullable(),
        /** N22 (session 6): true — a designer who does not see the addresses: neither is in this answer. */
        addressesHidden: z.boolean().optional(),
        /** As printed on our documents, in both languages (null: none agreed). */
        paymentTerms: output({ it: z.string(), en: z.string() }).nullable(),
      }),
    }),
  },
})
