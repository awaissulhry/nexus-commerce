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
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { DOCUMENT_TEMPLATES_MANAGE } from '@nexus/factory-domain/templates/permissions'
import { COMPANY_BANK_MANAGE, COMPANY_BANK_VIEW } from '@nexus/factory-domain/sales/deposits/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { FINAL_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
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
const OPEN_QUOTES = ['PENDING_APPROVAL', 'APPROVED', 'SENT'] as const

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
  const quotes = { ...own, status: { in: [...OPEN_QUOTES] } }
  add('quotes', await client.quote.count({ where: quotes }), numbers(await client.quote.findMany({ where: quotes, ...byNumber })), reads(QUOTES_VIEW))
  const work = { ...own, status: { in: [...OPEN_WORK] } }
  add('workOrders', await client.workOrder.count({ where: work }), numbers(await client.workOrder.findMany({ where: work, ...byNumber })), reads(WORKORDERS_VIEW))
  const buying = { ...own, status: { in: [...OPEN_BUYING] } }
  add('purchaseOrders', await client.purchaseOrder.count({ where: buying }), numbers(await client.purchaseOrder.findMany({ where: buying, ...byNumber })), reads(PURCHASING_VIEW))
  const unpaid = await openInvoices(client, { companyId })
  add('invoices', unpaid.length, unpaid.map((row) => row.number), reads(INVOICES_VIEW))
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

/** What a new company may still lack, and the right that finishes it. */
const FINISHERS: ReadonlyArray<readonly [keyof CompanyStartView['who'], Permission]> = [
  ['numbers', NUMBERING_MANAGE],
  ['places', INVENTORY_LOCATIONS_MANAGE],
  ['looks', DOCUMENT_TEMPLATES_MANAGE],
  ['bank', COMPANY_BANK_MANAGE],
  ['notices', PRIVACY_MANAGE],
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
    const floor = sites.some((site) => site.status === 'ACTIVE' && site.kind !== 'OFFICE')
    const series = await client.numberSeries.findMany({ where: { companyId }, select: { kind: true, status: true } })
    const active = new Set(series.filter((entry) => entry.status === 'ACTIVE').map((entry) => entry.kind as string))
    const manages = can(actor, COMPANIES_MANAGE, { companyId })
    const readsNotices = can(actor, PRIVACY_VIEW, { companyId })
    const said = async (kind: 'WORKER_FLOOR' | 'PORTAL_TERMS') => ({ set: (await noticeInForce(client, companyId, kind)) !== null, may: can(actor, PRIVACY_MANAGE, { companyId }) })
    const fields = (issues: readonly { readonly path: string }[]): string[] => [...new Set(issues.map((issue) => issue.path.replace('company/', '')))]
    const mayAway = manages && can(actor, SITES_MANAGE, { companyId })
    const others = manages ? FINISHERS.filter(([, right]) => !can(actor, right, { companyId })) : []
    const named = await whoMay(client, [...new Set(others.map(([, right]) => right))], companyId, new Date())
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
