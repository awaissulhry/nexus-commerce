import { z } from 'zod'
import { CAPABILITIES, PARTNER_KINDS } from '@nexus/factory-domain/auth/partners/kinds'
import { LOGIN_STATES } from '@nexus/factory-domain/auth/partners/logins'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LOCALES } from '@nexus/factory-domain/email/rules'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { LIMITS_ASK_KINDS, PRODUCTION_REQUEST_KINDS } from '@nexus/factory-domain/production-brand/kinds'
import { PRODUCTION_SHARE_LEVELS } from '@nexus/factory-domain/production-brand/levels'
import { URGENT_MAX } from '@nexus/factory-domain/production-brand/urgency'
import { DESIGNER_STATES } from '@nexus/factory-domain/auth/partners/designer' // B-CP-078

/**
 * Partner organisations, their people and roles (B-W2b-162). Office: a party's Portal access and the organisations list;
 * portal: the colleagues of the signed-in partner and "My access". No money anywhere: whether a role sees prices is a
 * yes/no from its template.
 */

const STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const
const capability = z.enum(CAPABILITIES)
const kind = z.enum(PARTNER_KINDS)
const roleKey = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/)

const roleView = output({
  key: z.string(),
  kind: kind,
  name: z.string(),
  description: z.string(),
  /** The role sees prices (Buyer, Finance, Admin of a customer; the adviser's exports): a yes/no, never an amount. */
  seesPrices: notMoney(z.boolean()),
  /** The kind's admin: manages the organisation's colleagues. */
  admin: z.boolean(),
  /** What its holder may also do (COL-062): at most, and given by default. */
  capabilities: output({ allowed: z.array(capability), byDefault: z.array(capability) }),
  /** The organisation's portal offers it (its allowed roles; none listed: every role of the kind). */
  offered: z.boolean(),
})

const personView = output({
  id: id(),
  displayName: z.string(),
  email: z.string(),
  kind: kind.nullable(),
  status: z.enum(STATUSES),
  roleKey: z.string().nullable(),
  roleName: z.string().nullable(),
  seesPrices: notMoney(z.boolean()),
  admin: z.boolean(),
  capabilities: z.array(capability),
  /** The end of access (PLT-022); null: none. */
  accessUntil: instant().nullable(),
  /** The end of access is within 7 days ("access ends soon"). */
  accessEndsSoon: z.boolean(),
  lastSignInAt: instant().nullable(),
  /** An invited person's open invitation (null: none, or not invited). */
  invitation: output({ id: id(), expiresAt: instant() }).nullable(),
  /**
   * Their own admin asked for them at an address the office or another organisation holds: no mail went and they cannot sign in
   * (FREE: nobody holds it any more, send the invitation again). Null: an ordinary person. Said to the office alone (the brand wall).
   */
  heldBy: z.enum(['OFFICE', 'OTHER_ORGANISATION', 'FREE']).nullable(),
  version: z.number().int(),
})

const settingsView = output({
  portalOn: z.boolean(),
  maxUsers: z.number().int().nullable(),
  allowedRoleKeys: z.array(z.string()),
  /** B-CP-078: the customer may keep made-to-measure lines in its portal drafts (on by default; drafts only). */
  mtmDraftsOn: z.boolean(),
  /** 0: no settings row yet (everything off). */
  version: z.number().int(),
})

const partyView = output({ id: id(), code: z.string(), name: z.string(), /** Where it is established (ISO alpha-2): the language proposed for its people. */ country: z.string(), roles: z.array(z.string()), status: z.string(), companyId: id().nullable() })

const partyParams = input({ partyId: id() })
const personParams = input({ partyId: id(), userId: id() })

export const organisationsContract = defineContract({
  response: {
    200: output({
      organisations: z.array(
        output({
          party: partyView,
          kinds: z.array(kind),
          portalOn: z.boolean(),
          maxUsers: z.number().int().nullable(),
          people: output({ active: z.number().int(), invited: z.number().int(), suspended: z.number().int() }),
          accessEndingSoon: z.number().int(),
        }),
      ),
      /** The audience line's "Partners (n)" and the "access ends soon" tile of Admin › Users. */
      counts: output({ organisations: z.number().int(), people: z.number().int(), accessEndingSoon: z.number().int() }),
    }),
  },
})

// B-CP-011: (follow-up 15, the money wall) Portal access's roles say which one only the Owner gives from the office.
const accessRoleView = roleView.extend({
  /** Only the Owner gives it from the office: a guest's role that sees prices — the Accountant (people.ts ownerGivesRole). */
  ownerGives: z.boolean(),
})

/** A company whose portal terms are not published: nobody is invited to its portal yet, and who may change that. */
const rulesMissing = output({ company: output({ id: id(), name: z.string() }), mayPublish: z.boolean(), ask: output({ id: id(), name: z.string() }).nullable() })
const loginState = z.enum(LOGIN_STATES)
/** GET /partners/logins (logins.ts): who can sign in, for every organisation the reader may see; `partyId`: one of them. */
export const loginsContract = defineContract({
  querystring: input({ partyId: id().optional() }),
  response: {
    200: output({
      mailReady: z.boolean(),
      /** Until when the reader's last code holds; null: the next change asks one. */
      codeUntil: instant().nullable(),
      /** The companies of the reader's organisations whose portal terms are not published: nobody can be invited there yet, and who may change that. */
      rulesMissing: z.array(rulesMissing),
      brands: z.array(
        output({
          party: output({ id: id(), code: z.string(), name: z.string(), country: z.string() }),
          kinds: z.array(kind),
          customer: z.boolean(),
          /** Blocked or archived: nobody signs in, whatever stands below. */
          closed: z.boolean(),
          portalOn: z.boolean(),
          /** What changing the switch sends (0: no settings yet). */
          settingsVersion: z.number().int(),
          may: output({ invite: z.boolean(), manage: z.boolean(), preview: z.boolean() }),
          /** The company whose missing portal terms keep an invitation back (one of `rulesMissing`); null: none, or no giver of logins. */
          rulesMissingAt: id().nullable(),
          /** Its first contact with an e-mail and no login: whom to invite. */
          contact: output({ name: z.string(), email: z.string(), phone: z.string().nullable(), language: z.enum(['it', 'en']) }).nullable(),
          /** A supplier or a workshop where nobody gets our orders by e-mail yet, and the reader may say who does (`getsOrders`). */
          nobodyGetsOrders: z.boolean(),
          people: z.array(
            output({
              id: id(),
              displayName: z.string(),
              email: z.string(),
              phone: z.string().nullable(),
              locale: z.enum(['it', 'en']),
              kind: kind.nullable(),
              status: z.enum(STATUSES),
              state: loginState,
              roleKey: z.string().nullable(),
              seesPrices: notMoney(z.boolean()),
              admin: z.boolean(),
              capabilities: z.array(capability),
              since: instant().nullable(),
              invitedAt: instant().nullable(),
              last: output({ at: instant(), device: z.string().nullable(), place: z.string().nullable() }).nullable(),
              link: output({ kind: z.enum(['INVITATION', 'PASSWORD']), sentAt: instant(), by: z.string().nullable(), expiresAt: instant() }).nullable(),
              askedAt: instant().nullable(),
              paused: output({ since: instant().nullable(), by: z.string().nullable() }).nullable(),
              accessUntil: instant().nullable(),
              heldBy: z.enum(['OFFICE', 'OTHER_ORGANISATION', 'FREE']).nullable(),
              way: z.enum(['INVITATION', 'PASSWORD', 'SIGN_IN']).nullable(),
              version: z.number().int(),
            }),
          ),
        }),
      ),
    }),
  },
})

export const portalAccessContract = defineContract({
  params: partyParams,
  response: {
    200: output({
      party: partyView,
      kinds: z.array(kind),
      settings: settingsView,
      seats: output({ taken: z.number().int(), max: z.number().int().nullable() }),
      roles: z.array(accessRoleView), // B-CP-011 (follow-up 15)
      people: z.array(personView),
      /** The portal terms are published (GATE-PRIVACY: no invitation before) of the party's company; of every company: the screen's, else the only one. Null: no such company. */
      termsInForce: z.boolean().nullable(),
      /** Not published: the company, and who may change that. Null: published, or no such company. */
      rulesMissing: rulesMissing.nullable(),
      // B-CP-011: (follow-up 15) the reader's own right, said before the click.
      /**
       * The reader gives a role only the Owner gives (`roles[].ownerGives`): true only for a live holder of the Owner role (the
       * commands' own check, holdsOwnerRole; they still refuse 403 `roleKey/onlyOwnerGivesPrices`). A yes/no, never a price.
       */
      mayGivePriceRole: notMoney(z.boolean()),
      /** Glitch hunt C1: whether a portal mail can go now; false → the office gives sign-in links by hand (hand-link.ts). */
      mailReady: z.boolean(),
    }),
  },
})

export const settingsContract = defineContract({
  params: partyParams,
  body: input({
    portalOn: z.boolean().optional(),
    maxUsers: z.number().int().min(1).max(1000).nullable().optional(),
    allowedRoleKeys: z.array(roleKey).max(50).optional(),
    /** B-CP-078: made-to-measure lines in the customer's portal drafts. */
    mtmDraftsOn: z.boolean().optional(),
    /** The version read (0: no row yet). */
    version: z.number().int().min(0),
  }),
  response: { 200: output({ settings: settingsView, seats: output({ taken: z.number().int(), max: z.number().int().nullable() }) }) },
})

const accessUntil = instant().nullable()
const choice = {
  roleKey,
  /** What the person may also do; left out: the role's defaults. */
  capabilities: z.array(capability).max(3).optional(),
}

const invited = output({
  invitation: output({ id: id(), userId: id(), email: z.string(), expiresAt: instant(), roleKeys: z.array(z.string()), accessUntil: instant().nullable(), version: z.number().int() }),
  /**
   * `sent`: the mail went; `not_sent`: the mailer refused it (no mail went, glitch hunt C2); `link`: no mail can go here;
   * `already_sent`, `link_given`: a repeated Idempotency-Key, answered from its receipt (no second mail, never the link again).
   * `link`: the invitation's own link, answered ONCE to the office for a first visit (it works until `invitation.expiresAt`, one
   * person, one use), whatever became of the mail. Never in an answer to a partner's own admin.
   */
  delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']),
  link: z.string().optional(),
})

export const inviteContract = defineContract({
  params: partyParams,
  body: input({
    email: z.string().trim().min(3).max(320),
    displayName: z.string().trim().min(1).max(120),
    locale: z.enum(LOCALES).optional(),
    /** Which portal; left out: the only one the organisation's roles give. */
    kind: kind.optional(),
    ...choice,
    accessUntil: accessUntil.optional(),
    /** The company whose portal it is; left out: the organisation's company (or the screen's, for one of every company). */
    companyId: id().optional(),
    /** The organisation's portal is off and had people: switch it on for all of them with this invitation (else 409 `portal/off`). */
    openPortal: z.boolean().optional(),
    /** This address has an open invitation: this one takes its place and the old link stops (else 409 `refusal/STILL_INVITED`). */
    replace: z.boolean().optional(),
    /** A supplier's or a workshop's person: our orders go to this address too (its contact gets the role Orders). parties.manage. */
    getsOrders: z.boolean().optional(),
  }),
  response: { 200: invited },
})

export const resendContract = defineContract({
  params: personParams,
  body: input({ companyId: id().optional(), openPortal: z.boolean().optional() }),
  response: { 200: invited },
})

const changed = output({ id: id(), status: z.enum(STATUSES), version: z.number().int() })

export const revokeContract = defineContract({ params: personParams, body: input({ version: z.number().int().min(1) }), response: { 200: changed } })

/** Glitch hunt C1 (hand-link.ts): a portal sign-in link by hand, only while no mail can go (partners.invite + a fresh code). */
export const signInLinkContract = defineContract({
  params: personParams,
  body: input({ companyId: id().optional() }),
  response: { 200: output({ userId: id(), expiresAt: instant(), delivery: z.enum(['link', 'link_given']), link: z.string().optional() }) },
})

/** A link for a new password by hand (password-link.ts): a customer's person who was here before, only while no mail can go. */
export const passwordLinkContract = defineContract({
  params: personParams,
  body: input({ companyId: id().optional() }),
  response: { 200: output({ userId: id(), expiresAt: instant(), delivery: z.enum(['link', 'link_given']), link: z.string().optional() }) },
})
export const stopPasswordLinkContract = defineContract({ params: personParams, body: input({}), response: { 200: output({ stopped: z.number().int() }) } })

export const changeContract = defineContract({
  params: personParams,
  body: input({
    roleKey: roleKey.optional(),
    capabilities: z.array(capability).max(3).optional(),
    /** null: no end (not for an adviser). */
    accessUntil: accessUntil.optional(),
    version: z.number().int().min(1),
  }),
  response: { 200: output({ id: id(), roleKeys: z.array(z.string()), accessUntil: instant().nullable() }) },
})

export const statusContract = defineContract({
  params: personParams,
  body: input({ version: z.number().int().min(1), reason: z.string().trim().min(1).max(500).optional() }),
  response: { 200: changed.extend({ sessionsEnded: z.number().int() }) },
})

export const previewContract = defineContract({
  params: partyParams,
  body: input({ companyId: id().optional() }),
  response: {
    200: output({
      /** The CSRF double-submit token of the browser (kept). */
      csrfToken: z.string(),
      party: output({ id: id(), name: z.string() }),
      company: output({ id: id(), code: z.string(), name: z.string() }),
      /** The preview ends then at the latest (an hour). */
      expiresAt: instant(),
    }),
  },
})

// --- the portal's own (the signed-in partner) ----------------------------------------------------------------------------

const colleagueView = output({
  id: id(),
  displayName: z.string(),
  /** Only for the organisation's admins (names and roles for everyone else). */
  email: z.string().nullable(),
  status: z.enum(STATUSES),
  roleKey: z.string().nullable(),
  roleName: z.string().nullable(),
  seesPrices: notMoney(z.boolean()),
  admin: z.boolean(),
  capabilities: z.array(capability),
  lastSignInAt: instant().nullable(),
  invitationExpiresAt: instant().nullable(),
  version: z.number().int(),
})

const adminView = output({ id: id(), displayName: z.string(), email: z.string() })

export const colleaguesContract = defineContract({
  response: {
    200: output({
      me: id(),
      /** The person may invite, change roles and deactivate (the kind's Admin; step-up first). */
      canManage: z.boolean(),
      /** "Your admin is …". */
      admins: z.array(adminView),
      people: z.array(colleagueView),
      /** For an admin: the roles the organisation's portal offers, and the seats. */
      roles: z.array(roleView),
      seats: output({ taken: z.number().int(), max: z.number().int().nullable() }).nullable(),
    }),
  },
})

export const myAccessContract = defineContract({
  response: {
    200: output({
      kind: kind.nullable(),
      role: output({ key: z.string(), name: z.string(), description: z.string(), seesPrices: notMoney(z.boolean()), admin: z.boolean() }).nullable(),
      capabilities: z.array(capability),
      /** What the session may do now, in words (nothing before the first visit). */
      allows: z.array(output({ permission: z.string(), description: z.string() })),
      accessUntil: instant().nullable(),
      accessEndsSoon: z.boolean(),
      admins: z.array(adminView),
      preview: z.boolean(),
    }),
  },
})

export const colleagueInviteContract = defineContract({
  body: input({ email: z.string().trim().min(3).max(320), displayName: z.string().trim().min(1).max(120), locale: z.enum(LOCALES).optional(), ...choice }),
  response: { 200: invited },
})

export const colleagueChangeContract = defineContract({
  params: input({ userId: id() }),
  body: input({ roleKey: roleKey.optional(), capabilities: z.array(capability).max(3).optional(), version: z.number().int().min(1) }),
  response: { 200: output({ id: id(), roleKeys: z.array(z.string()), accessUntil: instant().nullable() }) },
})

export const colleagueDeactivateContract = defineContract({
  params: input({ userId: id() }),
  body: input({ version: z.number().int().min(1) }),
  response: { 200: changed.extend({ sessionsEnded: z.number().int() }) },
})

// ---- B-CP-073 (customer page plan D13; review G2): a customer's admin runs its own team — every act sends the person's version.
const colleagueParams = input({ userId: id() })
const colleagueVersion = input({ version: z.number().int().min(1) })
export const colleagueResendContract = defineContract({ params: colleagueParams, body: colleagueVersion, response: { 200: invited } })
export const colleagueRevokeContract = defineContract({ params: colleagueParams, body: colleagueVersion, response: { 200: changed } })
export const colleagueStatusContract = defineContract({
  params: colleagueParams,
  body: input({ version: z.number().int().min(1), reason: z.string().trim().min(1).max(500).optional() }),
  response: { 200: changed.extend({ sessionsEnded: z.number().int() }) },
})
// ---- end B-CP-073

// --- B-PR-14: a customer's production limits (the limits card; its own route, partners.production.manage + step-up) --------

const wordsView = output({ en: z.string(), it: z.string() })
/** An office person named on the card, or the customer's approver: the name and whether the person is still active. */
const namedView = output({ id: id(), name: z.string(), active: z.boolean() })

const productionView = output({
  /** What the customer sees of its orders in production (each level adds to the one before). */
  level: z.enum(PRODUCTION_SHARE_LEVELS),
  urgency: output({
    /** The customer may mark its orders Urgent (off: its marks are kept but count for nothing). */
    on: z.boolean(),
    /** Urgent at once without asking us, 0 to 20. */
    max: z.number().int(),
    /** Its OWN open orders marked Urgent now ("n urgent now"; never another customer's count). */
    now: z.number().int(),
    /** Off with marks kept: "3 urgent marks are kept but not used while this is off" (R-46). */
    dormant: wordsView.nullable(),
    /** On and over the quota (a quota lowered, an accepted ask): the marks stay; only new marks stop. */
    overQuota: wordsView.nullable(),
  }),
  /** The production asks the customer may make (HOLD, RESUME, SPLIT_SHIPMENT, SAMPLE_ROUND) and, B-SA-005b, the design change DESIGN. */
  askKinds: z.array(z.enum(LIMITS_ASK_KINDS)),
  /** Every production ask open to it now ("Urgent – asked" exactly while urgency is on: R-50). */
  openAsks: z.array(z.enum(PRODUCTION_REQUEST_KINDS)),
  /** The one person of the customer who answers its production approvals (null: anyone with the approve right). */
  approver: namedView.nullable(),
  /** Our overrides of this customer need a second person. */
  overrideFourEyes: z.boolean(),
  /** Shown here, saved by PUT /production/brands/:partyId/supervisor (production.brand.manage, B-PR-42a). Office only. */
  supervisor: namedView.nullable(),
  backup: namedView.nullable(),
  /** The customer's allowed roles offer the Production role (none listed: every role of the kind). */
  productionRoleOffered: z.boolean(),
  /** Said when they do not. */
  productionRoleWords: wordsView.nullable(),
  /** 0: no settings row yet (the portal off, everything at its default). */
  version: z.number().int(),
})

const productionAnswer = output({
  party: partyView,
  production: productionView,
  /** The caller may change the card (partners.production.manage over the customer; the write asks a step-up). */
  mayManage: z.boolean(),
})

/** The preset "Production partner": Progress, urgency on (quota 3) and every production ask, in one click (plan §3). */
export const PRODUCTION_PRESETS = ['PRODUCTION_PARTNER'] as const

export const productionContract = defineContract({ params: partyParams, response: { 200: productionAnswer } })

export const productionChangeContract = defineContract({
  params: partyParams,
  body: input({
    /** Fills what the body leaves out; a field the body names wins. */
    preset: z.enum(PRODUCTION_PRESETS).optional(),
    productionLevel: z.enum(PRODUCTION_SHARE_LEVELS).optional(),
    productionUrgencyOn: z.boolean().optional(),
    productionUrgentMax: z.number().int().min(URGENT_MAX.min).max(URGENT_MAX.max).optional(),
    /** Checked in words (RUSH follows the urgency switch; CHANGE and CANCEL the company's cut-offs). */
    productionAskKinds: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
    /** An active portal person of this customer; null: anyone with the approve right. */
    productionApproverId: id().nullable().optional(),
    overrideFourEyes: z.boolean().optional(),
    /** The version read (0: no row yet). */
    version: z.number().int().min(0),
  }),
  response: { 200: productionAnswer },
})

// ---- B-CP-078 (customer page plan C7, D12; review C4): the factory designer slot (office) and the one name the portal reads -------
const designerPerson = output({ id: id(), name: z.string(), state: z.enum(DESIGNER_STATES), words: wordsView.nullable() })
const designerAnswer = output({
  factoryDesigner: output({
    partyId: id(),
    designer: designerPerson.nullable(),
    backup: designerPerson.nullable(),
    since: instant().nullable(),
    /** The customer's portal is on (off: the name shows once it is on). */
    portalOn: z.boolean(),
    /** The stored version (0: no settings row yet). */
    version: z.number().int(),
    /** partners.manage over every company of the customer (no step-up: a name, no money). */
    mayManage: z.boolean(),
  }),
})
export const factoryDesignerContract = defineContract({ params: partyParams, response: { 200: designerAnswer } })
export const factoryDesignerChoicesContract = defineContract({ params: partyParams, response: { 200: output({ people: z.array(output({ id: id(), name: z.string(), me: z.boolean() })), complete: z.boolean() }) } })
export const factoryDesignerChangeContract = defineContract({
  params: partyParams,
  body: input({ designerId: id().nullable(), backupId: id().nullable(), version: z.number().int().min(0) }),
  response: { 200: designerAnswer },
})
/** The portal: the designer's display name while active, else the backup's, else null — never an id, an e-mail or a role. */
export const portalFactoryDesignerContract = defineContract({ response: { 200: output({ name: z.string().nullable() }) } })
// ---- end B-CP-078

export type InviteBody = z.infer<typeof inviteContract.body>
export type SettingsBody = z.infer<typeof settingsContract.body>
export type ChangeBody = z.infer<typeof changeContract.body>
export type StatusBody = z.infer<typeof statusContract.body>
export type ColleagueInviteBody = z.infer<typeof colleagueInviteContract.body>
export type ColleagueChangeBody = z.infer<typeof colleagueChangeContract.body>
export type ProductionBody = z.infer<typeof productionChangeContract.body>
