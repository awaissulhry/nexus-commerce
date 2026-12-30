import type { Prisma } from '@nexus/factory-db'
import { COMPANIES_MANAGE, SITES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { said, inWords, ConflictError, DomainError, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { inUse } from '@nexus/factory-domain/documents/look/in-use'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { USUAL_PLACES } from '@nexus/factory-domain/inventory/locations/usual'
import { NUMBERING_MANAGE } from '@nexus/factory-domain/numbering/permissions'
import { START_KINDS } from '@nexus/factory-domain/numbering/start'
import { lookForAnotherCompany } from '@nexus/factory-domain/org/look'
import { companyStart, companyTaxNumber, freeCompanyCode, freeSiteCode, siteNameOf } from '@nexus/factory-domain/org/start'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { usualPlacesInCommand } from '../../../modules/inventory/locations/usual'
import { ensureWorkCentres } from '../../../modules/production/departments/make'
import { designOf, LOOK_VERSION, lookVersionOf } from '../../documents/looks/in-use'
import { insertLook, putIntoUse } from '../../documents/looks/looks'
import { mayManage as mayDress, mayRead as maySeeLook } from '../../documents/looks/rights'
import { missingSeriesInCommand } from '../../numbering/start'
import { auditedCompany, COMPANY, createdBy, siteInCommand } from '../org/org'
import { mayKeepPlaces, officeContextOf } from '../setup/read'
import type { NewCompanyBody, NewCompanyFacts, NewCompanyLeft, NewCompanyResult } from './contract'

/**
 * POST /org/new-company — a company that can take an order as soon as it is made, in ONE command: the company with its address, tax
 * number, money, clock and language; its first site, with everything a site starts with (../org siteInCommand); the number series one
 * order needs, with the first invoice and delivery note numbers the person saw; the usual places and a work centre for each of the
 * factory's departments (a plant); and the looks of the papers of the company the factory began with.
 *
 * Rights: companies.manage and sites.manage over every company, else 403. The numbers ask numbering.manage, the places
 * inventory.locations.manage over every customer, the looks documents.templates.manage: a part without its right is left out and named
 * in `left`, and nobody gets a new right by it.
 *
 * Nothing private of another company goes into the new one: a look goes without its words, its pictures and the logo
 * (factory-domain org/look); bank account, legal texts, footer words and people are never taken over, they are named as missing
 * (./read).
 */

type Reader = Pick<CommandTx, 'company' | 'documentLook' | 'companyBranding'>

/** The departments of the whole factory: one of a single company is not the new one's. */
const FACTORY_DEPARTMENTS = { status: 'ACTIVE', companyId: null } as const

/** Over every company: a new one is none of those a narrower right names. */
const overAll = (actor: Actor, permission: Permission): boolean => grantsFor(actor, permission).some((grant) => grant.companies === 'all' && grant.sites === 'all')

function mayMake(actor: Actor): void {
  if (!overAll(actor, COMPANIES_MANAGE) || !overAll(actor, SITES_MANAGE)) throw new ForbiddenError()
}

/** The company the new one stands beside: the oldest one in use, whose money and looks it takes over. */
const besideOf = (db: Reader) => db.company.findFirst({ where: { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, legalName: true, tradeName: true, currency: true, timezone: true } })
const nameOf = (company: { readonly tradeName: string | null; readonly legalName: string }): string => company.tradeName?.trim() || company.legalName

/** The looks that dress everybody's papers of a company now, the oldest first, so that made again in this order the newest wins again. */
async function looksInUse(db: Reader, companyId: string) {
  const rows = await db.documentLook.findMany({ where: { companyId, scope: 'EVERYBODY', usedAt: { not: null }, stoppedAt: null }, select: LOOK_VERSION, orderBy: [{ usedAt: 'desc' }, { revision: 'desc' }] })
  return inUse(rows.map(lookVersionOf), PAPERS).reverse()
}

/** GET /org/new-company — what the window shows before the press. */
export async function newCompanyFacts(caller: CommandCaller): Promise<NewCompanyFacts> {
  const actor = actorOf(officeContextOf(caller))
  mayMake(actor)
  // Of a company that does not exist yet: only a right over every company reaches it.
  const next = { id: newId(), companyId: newId() }
  return caller.withClient(async (client) => {
    const [companies, sites] = [await client.company.findMany({ select: { code: true } }), await client.site.findMany({ select: { code: true } })]
    const beside = await besideOf(client)
    return {
      companyCodes: companies.map((row) => row.code),
      siteCodes: sites.map((row) => row.code),
      beside: beside ? { id: beside.id, name: nameOf(beside), currency: beside.currency, timezone: beside.timezone, looks: maySeeLook(actor, beside.id, null) ? (await looksInUse(client, beside.id)).length : 0 } : null,
      numbers: START_KINDS.length,
      departments: await client.department.count({ where: FACTORY_DEPARTMENTS }),
      places: USUAL_PLACES.length,
      may: { numbers: can(actor, NUMBERING_MANAGE, { companyId: next.companyId }), places: mayKeepPlaces(actor, next), looks: mayDress(actor, next.companyId) },
    }
  })
}

/** POST /org/new-company: see the header. */
export async function makeCompany(caller: CommandCaller, body: NewCompanyBody, idempotencyKey?: string): Promise<NewCompanyResult> {
  const actor = actorOf(officeContextOf(caller))
  mayMake(actor)
  const tax = companyTaxNumber(body.country, body.taxNumber)
  if (tax.problem) throw new ValidationError(tax.problem, [{ path: 'body/taxNumber', message: tax.problem }])
  if (body.country === 'IT' && body.postalCode === '') throw new ValidationError('An address in Italy needs its postal code.', [{ path: 'body/postalCode', ...inWords('An address in Italy needs its postal code.', 'Un indirizzo in Italia ha il codice postale.') }])

  const { result } = await command(caller, { name: 'org.newCompany', idempotencyKey, input: body }, async (tools): Promise<NewCompanyResult> => {
    const { tx, audit, now, context } = tools
    // One new company at a time: two at once would both take the same free code.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.new-company', current_setting('factory.tenant_id', true)), 0))`
    const codes = new Set((await tx.company.findMany({ select: { code: true } })).map((row) => row.code))
    if (body.code && codes.has(body.code)) throw taken('body/code', said(`The code ${body.code} is taken by another company.`, `Il codice ${body.code} è già di un’altra società.`))
    const beside = await besideOf(tx)
    const start = companyStart(body.country, beside)
    const address = { line1: body.street, line2: null, postalCode: body.postalCode, city: body.city, province: body.province?.trim() || null, country: body.country }

    const id = newId()
    const company = await tx.company.create({
      data: {
        id,
        code: body.code ?? freeCompanyCode(body.name, codes),
        legalName: body.name,
        vatNumber: tax.vatNumber,
        fiscalCode: tax.fiscalCode,
        country: body.country,
        address,
        currency: body.currency ?? start.currency,
        timezone: body.timezone ?? start.timezone,
        locale: body.locale ?? start.locale,
        createdAt: now,
        updatedAt: now,
        createdById: createdBy(context),
      },
      select: COMPANY,
    })
    audit({ recordType: 'Company', recordId: id, companyId: id, after: auditedCompany(company) })

    const siteCodes = new Set((await tx.site.findMany({ select: { code: true } })).map((row) => row.code))
    const site = await siteInCommand(tools, company, { code: freeSiteCode(company.code, siteCodes), name: body.siteName ?? siteNameOf(body.name, body.city), kind: body.kind, address })
    const place = { id: site.id, companyId: id }

    const left: NewCompanyLeft[] = []
    const numbers = can(actor, NUMBERING_MANAGE, { companyId: id }) ? (await missingSeriesInCommand(tools, id, body.starts)).length : leave(left, 'numbers')
    // A plant and a warehouse keep goods; the floor's work stands only in a plant.
    const places = body.kind === 'OFFICE' ? 0 : mayKeepPlaces(actor, place) ? await usualPlacesInCommand(tools, place) : leave(left, 'places')
    const kinds = body.kind === 'PLANT' ? (await tx.department.findMany({ where: FACTORY_DEPARTMENTS, select: { workCentreKind: true } })).map((row) => row.workCentreKind) : []
    // A work centre is part of the site (sites.manage, asked above): without it a printed work order has no place for the step.
    const workCentres = kinds.length === 0 ? 0 : await ensureWorkCentres(tools, kinds, site.id)
    const looks = beside && maySeeLook(actor, beside.id, null) ? (mayDress(actor, id) ? await dressLike(tools, beside.id, id) : leave(left, 'looks')) : 0

    return {
      company: { id, code: company.code, name: nameOf(company), version: company.version },
      site: { id: site.id, code: site.code, name: site.name, kind: site.kind },
      made: { numbers, places, helpCalls: await tx.helpCallType.count({ where: { siteId: site.id, active: true } }), workCentres, departments: kinds.length, looks },
      looksOf: looks > 0 ? nameOf(beside!) : null,
      left,
    }
  }).catch((error: unknown) => {
    // A code taken by the older window in the same moment.
    if ((error as { code?: unknown } | null)?.code === 'P2002') throw new ConflictError('Somebody else made a company or a site at the same time: press again.', 'Qualcun altro ha creato una società o uno stabilimento nello stesso momento: premi di nuovo.')
    throw error
  })
  return result
}

const taken = (path: string, message: string): DomainError => new DomainError('conflict', message, [{ path, message }])

function leave(left: NewCompanyLeft[], part: NewCompanyLeft): 0 {
  left.push(part)
  return 0
}

/** The new company's papers look like the other one's: the same places, letters, lines and colour, and none of its words or pictures. */
async function dressLike(tools: CommandTools, from: string, to: string): Promise<number> {
  const { tx } = tools
  const branding = await tx.companyBranding.findUnique({ where: { id: from }, select: { companyId: true, accentColour: true } })
  const colour = branding?.companyId === from ? branding.accentColour : null
  let made = 0
  for (const { look, papers } of await looksInUse(tx, from)) {
    const design = designOf((await tx.documentLook.findUniqueOrThrow({ where: { id: look.id }, select: { design: true } })).design as Prisma.JsonValue)
    if (!design) continue
    const draft = await insertLook(tools, { companyId: to, scope: 'EVERYBODY', partyId: null, design: lookForAnotherCompany(design, colour) })
    await putIntoUse(tools, draft, { scope: 'EVERYBODY', partyId: null, papers })
    made++
  }
  return made
}
