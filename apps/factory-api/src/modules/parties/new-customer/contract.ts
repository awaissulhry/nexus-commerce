import { z } from 'zod'
import { CAPABILITIES } from '@nexus/factory-domain/auth/partners/kinds'
import { currency, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LOCALES } from '@nexus/factory-domain/email/rules'
import { addressBody, taxIdentityBody } from '@nexus/factory-domain/parties/contracts'
import { NEW_CUSTOMER_TYPES } from '@nexus/factory-domain/parties/new-customer'

/** A new customer from one window: the brand, the person who orders, their login (new-customer.ts). No money. */

const line = (max: number) => z.string().trim().min(1).max(max)

export const newCustomerContract = defineContract({
  body: input({
    type: z.enum(NEW_CUSTOMER_TYPES),
    name: line(200),
    /** Left out: made from the name; the next free one when it is taken. */
    code: z.string().trim().min(1).max(24).optional(),
    country: z.string().trim().toUpperCase().length(2),
    /** The language of its papers; left out: the person's, else Italian. */
    language: z.string().trim().toLowerCase().length(2).optional(),
    currency: currency().optional(),
    /** Left out: every company of the factory when the caller's role reaches every company, else the screen's company. */
    companyId: id().nullable().optional(),
    taxIdentity: taxIdentityBody.optional(),
    address: addressBody.optional(),
    paymentTerms: z.string().trim().max(500).optional(),
    /** The person who orders (a contact); left out: nobody yet. */
    person: input({ name: line(120), email: z.string().trim().max(254).nullish(), phone: z.string().trim().max(30).nullish(), language: z.enum(LOCALES) }).optional(),
    /** Give that person a login to the portal (partners.invite + partners.manage, a fresh code). Left out: no login. */
    login: input({ roleKey: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/).optional(), capabilities: z.array(z.enum(CAPABILITIES)).max(3).optional() }).optional(),
  }),
  response: {
    201: output({
      party: output({ id: id(), code: z.string(), name: z.string(), version: z.number().int() }),
      login: output({
        userId: id(),
        displayName: z.string(),
        email: z.string(),
        expiresAt: instant(),
        /** The person's version: what "Stop the link" sends. */
        version: z.number().int(),
        /** What became of the mail; the link itself is answered once, whatever it says (a repeated key never shows it again). */
        delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']),
        link: z.string().optional(),
      }).nullable(),
    }),
  },
})
export type NewCustomerBody = z.output<typeof newCustomerContract.body>

/** Before the window: may a login be given, and what is missing, with whom to ask. */
export const newCustomerReadyContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      /** Whose portal the login opens (null: say which company first). */
      company: output({ id: id(), name: z.string() }).nullable(),
      /** The portal terms of that company are published (the privacy law wants them first). */
      rulesPublished: z.boolean(),
      /** The caller may publish them. */
      mayPublish: z.boolean(),
      /** Who may publish them and may be asked with a task; null: nobody to ask (or the caller keeps no tasks). */
      ask: output({ id: id(), name: z.string() }).nullable(),
      /** The caller may give logins to customers. */
      mayInvite: z.boolean(),
      /** The caller's role reaches every company: the customer may belong to all of them. */
      everyCompany: z.boolean(),
      /** Until when the caller's last fresh code holds (null: a login asks one). */
      codeUntil: instant().nullable(),
      /** A mail can go now; false: the link goes by hand alone. */
      mailReady: z.boolean(),
      /** The caller, as the message with the link names them. */
      me: z.string(),
    }),
  },
})

/** While typing: a customer that looks the same, and whether the address may be a login. */
export const newCustomerLookContract = defineContract({
  body: input({ name: z.string().trim().max(200).optional(), country: z.string().trim().toUpperCase().length(2).optional(), email: z.string().trim().max(254).optional() }),
  response: {
    200: output({
      parties: z.array(output({ id: id(), code: z.string(), name: z.string(), country: z.string(), customer: z.boolean() })),
      /** OFFICE, OTHER_CUSTOMER: one address is one login. NONE: free (or no address typed, or no right to invite). */
      address: z.enum(['NONE', 'OFFICE', 'OTHER_CUSTOMER']),
    }),
  },
})

/** Undo right after: the link stops, the portal closes, the customer goes to Archived. Nothing is deleted. */
export const undoNewCustomerContract = defineContract({
  params: input({ partyId: id() }),
  body: input({ version: z.number().int().min(1) }),
  response: { 200: output({ party: output({ id: id(), status: z.literal('ARCHIVED') }), linksStopped: z.number().int() }) },
})
