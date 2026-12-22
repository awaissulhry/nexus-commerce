import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { isCountryCode } from '@nexus/factory-domain/parties/geo'
import { COMPANY_STANDING } from '@nexus/factory-domain/org/start'
import { startNumbers } from '../../numbering/contract'
import { code, country, MASTER_STATUSES, SITE_KINDS, timezone } from '../org/contract'
import { MAIL_STATES } from '../settings/contract'

/**
 * A second company from one window (factory-domain org/start): GET /org/new-company says what the app works out by itself, POST makes the company whole, GET …/start says what is still
 * missing before it works, POST …/put-away and …/open-again are the way back. None of them answers a value of another company.
 */

const count = () => z.number().int().min(0)
const version = z.number().int().min(1)
const text = (max: number) => z.string().trim().min(1).max(max)

/** The parts a person without the right for them cannot make: somebody else does, on their own page. */
export const NEW_COMPANY_LEFT = ['numbers', 'places', 'looks'] as const
export type NewCompanyLeft = (typeof NEW_COMPANY_LEFT)[number]

export const newCompanyBody = input({
  name: text(200),
  country: country.refine(isCountryCode, 'Expected an ISO 3166-1 country code such as IT.'),
  /** What is there: its first site is a plant, a warehouse or an office. */
  kind: z.enum(SITE_KINDS),
  street: text(200),
  /** Some countries have none. */
  postalCode: z.string().trim().max(20).default(''),
  city: text(100),
  province: z.string().trim().max(10).nullish(),
  /** Its VAT number, or its tax number at home. */
  taxNumber: z.string().trim().max(32).nullish(),
  /** The first numbers of its invoices and delivery notes (they are fixed after the first paper). */
  starts: startNumbers().optional(),
  /** What the app works out by itself, when the person wants it another way. */
  code: code().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  timezone: timezone.refine((zone) => isTimeZone(zone), 'Expected a time zone such as Europe/Rome.').optional(),
  locale: z.enum(['it', 'en']).optional(),
  siteName: text(200).optional(),
})
export type NewCompanyBody = z.output<typeof newCompanyBody>

function isTimeZone(zone: string): boolean {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }) !== null
  } catch {
    return false
  }
}

export const newCompanyResult = output({
  company: output({ id: id(), code: z.string(), name: z.string(), version: z.number().int() }),
  site: output({ id: id(), code: z.string(), name: z.string(), kind: z.enum(SITE_KINDS) }),
  made: output({ numbers: count(), places: count(), helpCalls: count(), workCentres: count(), /** The factory's departments that work there too (a plant). */ departments: count(), looks: count() }),
  /** The company whose looks its papers have now; null: none, they print the usual way. */
  looksOf: z.string().nullable(),
  left: z.array(z.enum(NEW_COMPANY_LEFT)),
})
export type NewCompanyResult = z.infer<typeof newCompanyResult>

export const newCompanyContract = defineContract({ body: newCompanyBody, response: { 201: newCompanyResult } })

/** What the window shows before the press: the facts the app works out from, of the person's own factory. */
export const newCompanyFacts = output({
  /** The codes that are taken: a code of a company put away stays its own. */
  companyCodes: z.array(z.string()),
  siteCodes: z.array(z.string()),
  /** The company whose money and looks the new one takes over; null: the factory has none yet. */
  beside: output({ id: id(), name: z.string(), currency: z.string(), timezone: z.string(), looks: count() }).nullable(),
  /** How many number series one company needs, and the factory's departments in use. */
  numbers: count(),
  departments: count(),
  places: count(),
  /** What this person's rights let the press make. */
  may: output({ numbers: z.boolean(), places: z.boolean(), looks: z.boolean() }),
})
export type NewCompanyFacts = z.infer<typeof newCompanyFacts>
export const newCompanyFactsContract = defineContract({ response: { 200: newCompanyFacts } })

const said = output({ set: z.boolean(), may: z.boolean() })
/** The things of a new company somebody may not have the right to see. */
export const UNSEEN = ['numbers', 'bank', 'mail', 'notices', 'basis', 'people'] as const
const people = z.array(output({ id: id(), name: z.string() }))

export const companyStartView = output({
  company: output({ id: id(), code: z.string(), name: z.string(), country: z.string(), status: z.enum(MASTER_STATUSES), version: z.number().int() }),
  sites: z.array(output({ id: id(), name: z.string(), kind: z.enum(SITE_KINDS), status: z.enum(MASTER_STATUSES) })),
  /** It has a number for a quote and for an order: nothing else is asked of a company that takes one. */
  takesOrders: z.boolean(),
  /** The number series an order needs and it lacks (null: not this person's to know). */
  numbers: output({ missing: count(), may: z.boolean() }).nullable(),
  /** The company's own data its papers and its e-invoices still wait for, by field (`vatNumber`, `regimeFiscale` …). */
  papers: output({ missing: z.array(z.string()), may: z.boolean() }),
  invoices: output({ missing: z.array(z.string()) }),
  bank: said.nullable(),
  mail: z.enum(MAIL_STATES).nullable(),
  /** The letter to the workers in force; null: no floor there, or not this person's to know. */
  letter: said.nullable(),
  portalTerms: said.nullable(),
  /** The signed paper on the data of the workers; null: no floor there, or not this person's to know. */
  dataPaper: said.nullable(),
  /** The sites where nobody recorded why a worker may be named; null: no floor there, or not this person's to know. */
  basis: output({ sites: z.array(z.string()), may: z.boolean() }).nullable(),
  /** What may be missing and this person may not see: they ask somebody who may. */
  unseen: z.array(z.enum(UNSEEN)),
  /**
   * Who may finish what this person may not, by name (at most three of each; [] where they may do it themself, or nobody can): asked by who
   * may change the company.
   */
  who: output({ numbers: people, places: people, looks: people, bank: people, notices: people, basis: people }),
  /** Who works there: the workers of its sites. */
  workers: count().nullable(),
  /** The way back: what still stands there, with the names this person may read. */
  putAway: output({ may: z.boolean(), last: z.boolean(), standing: z.array(output({ what: z.enum(COMPANY_STANDING), count: count(), names: z.array(z.string()) })) }),
})
export type CompanyStartView = z.infer<typeof companyStartView>

const params = input({ companyId: id() })
export const companyStartContract = defineContract({ params, response: { 200: companyStartView } })

const away = output({ company: output({ id: id(), name: z.string(), status: z.enum(MASTER_STATUSES), version: z.number().int() }), sites: count() })
export const putAwayContract = defineContract({ params, body: input({ version }), response: { 200: away } })
export const openAgainContract = defineContract({ params, body: input({ version }), response: { 200: away } })
export type AwayResult = z.infer<typeof away>
