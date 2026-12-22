import { COMPANIES_MANAGE, COMPANIES_VIEW, INTEGRATIONS_VIEW, PRINT_VIEW, SITES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { inItaly, legalProblems } from '@nexus/factory-domain/documents/legal'
import { INVENTORY_LOCATIONS_MANAGE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { NUMBERING_MANAGE, NUMBERING_VIEW } from '@nexus/factory-domain/numbering/permissions'
import { missingStartKinds } from '@nexus/factory-domain/numbering/start'
import type { CompanyStanding } from '@nexus/factory-domain/org/start'
import { PRIVACY_MANAGE, PRIVACY_VIEW } from '@nexus/factory-domain/privacy/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PRODUCTION_SETTINGS_MANAGE, PRODUCTION_SETTINGS_VIEW } from '@nexus/factory-domain/production/settings/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { QUALITY_COMPLAINTS_VIEW } from '@nexus/factory-domain/quality/complaints/permissions'
import { SALES_INQUIRIES_VIEW } from '@nexus/factory-domain/sales/inquiries/permissions'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/inquiries/rules'
import { SALES_REPAIRS_VIEW } from '@nexus/factory-domain/sales/repairs/permissions'
import { SALES_SAMPLES_VIEW } from '@nexus/factory-domain/sales/samples/permissions'
import { SALES_SERVICE_VIEW } from '@nexus/factory-domain/sales/service/permissions'
import { DOCUMENT_TEMPLATES_MANAGE } from '@nexus/factory-domain/templates/permissions'
import { COMPANY_BANK_MANAGE, COMPANY_BANK_VIEW } from '@nexus/factory-domain/sales/deposits/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { FINAL_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { reachesWholeWarehouse } from '../../../modules/inventory/ledger/access'
import { openInvoices } from '../../../modules/receivables/store'
import { whoMay } from '../../auth/roles/who'
import { noticeInForce } from '../../privacy/read'
import { COMPANY, companyView } from '../org/org'
import { mailStatesOf } from '../settings/read'
import { officeContextOf } from '../setup/read'
import type { CompanyStartView } from './contract'

/** How many of each are named; the count says the rest. */
const NAMED = 5
const OPEN_WORK = ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD'] as const
const OPEN_BUYING = ['DRAFT', 'PENDING_APPROVAL', 'SENT', 'CONFIRMED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED'] as const
const OPEN_QUOTES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'] as const
const OPEN_RETURNS = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED'] as const
const ENDED_CASES = ['RESOLVED', 'CLOSED'] as const
const ENDED_SAMPLES = ['DECIDED', 'CANCELLED'] as const
const ENDED_REPAIRS = ['SHIPPED', 'CANCELLED'] as const
const OPEN_OUTSIDE = ['DRAFT', 'ISSUED', 'AT_WORKSHOP', 'PARTLY_RECEIVED', 'RECEIVED'] as const
const UNPAID_BILLS = ['RECEIVED', 'APPROVED', 'DISPUTED'] as const

export interface Standing {
  readonly what: CompanyStanding
  readonly count: number
  readonly names: string[]
}

/**
 * What still stands in a company: the work and the money that is not finished, the goods on its shelves, and what is set up at its
 * sites. Nothing of it may be lost from sight, so a company is put away only when this is empty. The names are told only to who may read
 * such a thing of every customer; the counts to who may put the company away.
 */
export async function standingOf(client: CommandTx, actor: Actor, companyId: string): Promise<Standing[]> {
  const reads = (right: Permission): boolean => reachesEveryParty(actor, right, { companyId })
  const own = { companyId }
  const out: Standing[] = []
  const add = (what: CompanyStanding, count: number, names: readonly string[], may: boolean): void => {
    if (count > 0) out.push({ what, count, names: may ? names.slice(0, NAMED) : [] })
  }
  const byNumber = { select: { number: true }, orderBy: { createdAt: 'asc' }, take: NAMED } as const
  const numbers = (rows: readonly { readonly number: string }[]): string[] => rows.map((row) => row.number)

  const orders = { ...own, status: { notIn: [...FINAL_STATUSES] } }
  add('orders', await client.salesOrder.count({ where: orders }), numbers(await client.salesOrder.findMany({ where: orders, ...byNumber })), reads(ORDERS_VIEW))
  // What a customer sent and nobody answered yet: an order from the portal, a request, a complaint, a case or a repair after the sale.
  const sent = { ...own, status: 'SENT' } as const
  add('customerOrders', await client.portalOrderRequest.count({ where: sent }), (await client.portalOrderRequest.findMany({ where: sent, ...byNumber })).flatMap((row) => row.number ?? []), reads(ORDERS_VIEW))
  const requests = { ...own, status: { in: [...OPEN_STATUSES] } }
  add('requests', await client.inquiry.count({ where: requests }), numbers(await client.inquiry.findMany({ where: requests, ...byNumber })), reads(SALES_INQUIRIES_VIEW))
  const quotes = { ...own, status: { in: [...OPEN_QUOTES] } }
  add('quotes', await client.quote.count({ where: quotes }), numbers(await client.quote.findMany({ where: quotes, ...byNumber })), reads(QUOTES_VIEW))
  const returns = { ...own, status: { in: [...OPEN_RETURNS] } }
  add('returns', await client.returnAuthorisation.count({ where: returns }), numbers(await client.returnAuthorisation.findMany({ where: returns, ...byNumber })), reads(SALES_RETURNS_VIEW))
  const complaints = { ...own, status: { not: 'CLOSED' } } as const
  add('complaints', await client.complaint.count({ where: complaints }), numbers(await client.complaint.findMany({ where: complaints, ...byNumber })), reads(QUALITY_COMPLAINTS_VIEW))
  const cases = { ...own, status: { notIn: [...ENDED_CASES] } }
  const repairs = { ...own, stage: { notIn: [...ENDED_REPAIRS] } }
  add(
    'afterSales',
    (await client.serviceCase.count({ where: cases })) + (await client.repairOrder.count({ where: repairs })),
    [...numbers(await client.serviceCase.findMany({ where: cases, ...byNumber })), ...numbers(await client.repairOrder.findMany({ where: repairs, ...byNumber }))],
    reads(SALES_SERVICE_VIEW) && reads(SALES_REPAIRS_VIEW),
  )
  // A sample that is made or that waits for a yes (the customer's or ours).
  const samples = { ...own, stage: { notIn: [...ENDED_SAMPLES] } }
  add('samples', await client.sampleRound.count({ where: samples }), numbers(await client.sampleRound.findMany({ where: samples, ...byNumber })), reads(SALES_SAMPLES_VIEW))
  const work = { ...own, status: { in: [...OPEN_WORK] } }
  add('workOrders', await client.workOrder.count({ where: work }), numbers(await client.workOrder.findMany({ where: work, ...byNumber })), reads(WORKORDERS_VIEW))
  const outside = { ...own, status: { in: [...OPEN_OUTSIDE] } }
  add('outsideWork', await client.subcontractOrder.count({ where: outside }), numbers(await client.subcontractOrder.findMany({ where: outside, ...byNumber })), reads(PURCHASING_VIEW))
  const buying = { ...own, status: { in: [...OPEN_BUYING] } }
  add('purchaseOrders', await client.purchaseOrder.count({ where: buying }), numbers(await client.purchaseOrder.findMany({ where: buying, ...byNumber })), reads(PURCHASING_VIEW))
  const bills = { ...own, status: { in: [...UNPAID_BILLS] } }
  add('supplierInvoices', await client.supplierInvoice.count({ where: bills }), numbers(await client.supplierInvoice.findMany({ where: bills, ...byNumber })), reads(PAYABLES_VIEW))
  const unpaid = await openInvoices(client, { companyId })
  add('invoices', unpaid.length, unpaid.map((row) => row.number), reads(INVOICES_VIEW))
  // A draft has no number yet: only how many.
  add('draftInvoices', await client.invoice.count({ where: { ...own, status: 'DRAFT' } }), [], reads(INVOICES_VIEW))
  const stock = await goodsOf(client, companyId)
  add('stock', stock.length, stock, reachesWholeWarehouse(actor, INVENTORY_STOCK_VIEW, { companyId }) && reads(INVENTORY_STOCK_VIEW))

  const workers = { ...own, status: 'ACTIVE' } as const
  add('workers', await client.worker.count({ where: workers }), (await client.worker.findMany({ where: workers, select: { displayName: true }, orderBy: { displayName: 'asc' }, take: NAMED })).map((row) => row.displayName), can(actor, 'workers.view', { companyId }))
  const devices = { ...own, status: { not: 'REVOKED' } } as const
  add('devices', await client.device.count({ where: devices }), (await client.device.findMany({ where: devices, select: { name: true }, orderBy: { name: 'asc' }, take: NAMED })).map((row) => row.name), can(actor, 'devices.view', { companyId }))
  const printers = { ...own, status: { not: 'ARCHIVED' } } as const
  add('printers', await client.printer.count({ where: printers }), (await client.printer.findMany({ where: printers, select: { name: true }, orderBy: { name: 'asc' }, take: NAMED })).map((row) => row.name), can(actor, PRINT_VIEW, { companyId }))
  const places = { ...own, status: 'ACTIVE' } as const
  const stations = await client.station.findMany({ where: places, select: { name: true }, orderBy: { name: 'asc' } })
  const lines = await client.line.findMany({ where: places, select: { name: true }, orderBy: { name: 'asc' } })
  add('stations', stations.length + lines.length, [...stations, ...lines].map((row) => row.name), true)
  return out
}

/** The articles with goods on a shelf of the company: what went in less what went out, place by place. */
async function goodsOf(client: CommandTx, companyId: string): Promise<string[]> {
  const rows = await client.$queryRaw<{ code: string }[]>`
    SELECT i.code FROM "Item" i
     WHERE i.id IN (
       SELECT "itemId" FROM (
         SELECT "itemId", "toLocationId" AS place, "baseQuantity" AS moved FROM "StockMove" WHERE "companyId" = ${companyId}::uuid AND "toLocationId" IS NOT NULL
         UNION ALL
         SELECT "itemId", "fromLocationId", -"baseQuantity" FROM "StockMove" WHERE "companyId" = ${companyId}::uuid AND "fromLocationId" IS NOT NULL
       ) moves GROUP BY "itemId", place HAVING sum(moved) <> 0)
     ORDER BY i.code`
  return rows.map((row) => row.code)
}

/** The sites whose floor records may not name a worker yet: nobody recorded the legal basis of the site. */
async function sitesWithoutBasis(client: CommandTx, sites: readonly { readonly id: string; readonly name: string }[]): Promise<string[]> {
  const on = await client.productionSettings.findMany({ where: { id: { in: sites.map((site) => site.id) }, monitoringBasis: { not: null } }, select: { id: true } })
  return sites.filter((site) => !on.some((row) => row.id === site.id)).map((site) => site.name)
}

/** What a new company may still lack, and the right that finishes it. */
const FINISHERS: ReadonlyArray<readonly [keyof CompanyStartView['who'], Permission]> = [
  ['numbers', NUMBERING_MANAGE],
  ['places', INVENTORY_LOCATIONS_MANAGE],
  ['looks', DOCUMENT_TEMPLATES_MANAGE],
  ['bank', COMPANY_BANK_MANAGE],
  ['notices', PRIVACY_MANAGE],
  ['basis', PRODUCTION_SETTINGS_MANAGE],
]

/** GET /org/companies/:companyId/start — what the company still needs, each part only for who may read it, and whether it can be put away. */
export async function companyStartOf(caller: CommandCaller, companyId: string): Promise<CompanyStartView> {
  const actor = actorOf(officeContextOf(caller))
  if (!isUuid(companyId) || !can(actor, COMPANIES_VIEW, { companyId })) throw new NotFoundError('Company not found.')
  return caller.withClient(async (client) => {
    const row = await client.company.findUnique({ where: { id: companyId }, select: { ...COMPANY, iban: true } })
    if (!row) throw new NotFoundError('Company not found.')
    const company = companyView(row)
    const sites = await client.site.findMany({ where: { companyId }, select: { id: true, name: true, kind: true, status: true }, orderBy: [{ code: 'asc' }] })
    const working = sites.filter((site) => site.status === 'ACTIVE' && site.kind !== 'OFFICE')
    const floor = working.length > 0
    const readsFloorRules = can(actor, PRODUCTION_SETTINGS_VIEW, { companyId })
    const series = await client.numberSeries.findMany({ where: { companyId }, select: { kind: true, status: true } })
    const active = new Set(series.filter((entry) => entry.status === 'ACTIVE').map((entry) => entry.kind as string))
    const manages = can(actor, COMPANIES_MANAGE, { companyId })
    const readsNotices = can(actor, PRIVACY_VIEW, { companyId })
    const said = async (kind: 'WORKER_FLOOR' | 'PORTAL_TERMS') => ({ set: (await noticeInForce(client, companyId, kind)) !== null, may: can(actor, PRIVACY_MANAGE, { companyId }) })
    const fields = (issues: readonly { readonly path: string }[]): string[] => [...new Set(issues.map((issue) => issue.path.replace('company/', '')))]
    const mayAway = manages && can(actor, SITES_MANAGE, { companyId })
    const others = manages ? FINISHERS.filter(([, right]) => !can(actor, right, { companyId })) : []
    const named = await whoMay(client, [...new Set(others.map(([, right]) => right))], companyId, new Date(), COMPANIES_VIEW)
    const who = Object.fromEntries(FINISHERS.map(([thing, right]) => [thing, others.some(([other]) => other === thing) ? [...(named.get(right) ?? [])].slice(0, 3) : []])) as CompanyStartView['who']

    return {
      company: { id: row.id, code: row.code, name: row.tradeName?.trim() || row.legalName, country: row.country, status: row.status, version: row.version },
      sites,
      takesOrders: row.status === 'ACTIVE' && active.has('QUOTE') && active.has('SALES_ORDER'),
      numbers: can(actor, NUMBERING_VIEW, { companyId }) ? { missing: missingStartKinds(series).length, may: can(actor, NUMBERING_MANAGE, { companyId }) } : null,
      papers: { missing: fields(legalProblems({ ...company, address: company.address })), may: manages },
      // The e-invoice through the Italian exchange is asked only of a company in Italy.
      invoices: { missing: inItaly(company) ? fields(company.invoicing.issues) : [] },
      bank: can(actor, COMPANY_BANK_VIEW, { companyId }) ? { set: row.iban !== null, may: can(actor, COMPANY_BANK_MANAGE, { companyId }) } : null,
      mail: can(actor, INTEGRATIONS_VIEW, { companyId }) ? (await mailStatesOf(client, [companyId])).get(companyId)! : null,
      letter: floor && readsNotices ? await said('WORKER_FLOOR') : null,
      portalTerms: readsNotices ? await said('PORTAL_TERMS') : null,
      dataPaper: floor && readsNotices ? { set: (await client.privacyDpia.count({ where: { companyId, status: 'STORED' } })) > 0, may: can(actor, PRIVACY_MANAGE, { companyId }) } : null,
      basis: floor && readsFloorRules ? { sites: await sitesWithoutBasis(client, working), may: can(actor, PRODUCTION_SETTINGS_MANAGE, { companyId }) } : null,
      unseen: [
        ...(can(actor, NUMBERING_VIEW, { companyId }) ? [] : ['numbers' as const]),
        ...(can(actor, COMPANY_BANK_VIEW, { companyId }) ? [] : ['bank' as const]),
        ...(can(actor, INTEGRATIONS_VIEW, { companyId }) ? [] : ['mail' as const]),
        ...(readsNotices ? [] : ['notices' as const]),
        ...(!floor || readsFloorRules ? [] : ['basis' as const]),
        ...(can(actor, 'workers.view', { companyId }) ? [] : ['people' as const]),
      ],
      who,
      workers: can(actor, 'workers.view', { companyId }) ? await client.worker.count({ where: { companyId, status: 'ACTIVE' } }) : null,
      putAway: {
        may: mayAway,
        last: row.status === 'ACTIVE' && (await client.company.count({ where: { status: 'ACTIVE' } })) <= 1,
        standing: mayAway && row.status === 'ACTIVE' ? await standingOf(client, actor, companyId) : [],
      },
    }
  })
}
