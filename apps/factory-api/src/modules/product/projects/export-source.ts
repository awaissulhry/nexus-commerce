import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { EXPORT_LIMITS } from '@nexus/factory-domain/views/exports'
import { PROJECT_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { barTermWith, defineExportSource, partyTerm } from '../../../platform/exports/source'
import { listProjects, PROJECT_SORTS, type ProjectListQuery, type ProjectListRow } from './list'

/**
 * Products › Development › Projects (`/products/projects`; threads plan TH-5, B-TH-070, PROJ.list-F07): the list as it shows, through
 * its own read (threads.read over each project's company and outside company: a person limited to brand A exports brand A's and
 * office-only projects only — screen = file, W30). The address is the page's: `?view=` (mine, the default and no term; active, party,
 * onHold, closed, all; or the API's own MINE … ALL), `?party=` (or `?office=1`, `?outside=none`), `?lead=`, `?season=`, `?target=`,
 * `?q=`, the filter bar's `?f=` (N33), and `?company=`, `?sort=` of an older link. The columns are the list's; no
 * money, no count of anyone's messages (only the reader's own new marks stay on the screen, never in a file).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const WORDS = {
  it: { 'status.ACTIVE': 'Attivo', 'status.ON_HOLD': 'In pausa', 'status.CLOSED': 'Chiuso', officeOnly: 'Solo interno' },
  en: { 'status.ACTIVE': 'Active', 'status.ON_HOLD': 'On hold', 'status.CLOSED': 'Closed', officeOnly: 'Office only' },
} as const

/** The page's views, and the API's own (an older link), each with its order as the page shows it. */
const VIEWS: Readonly<Record<string, Pick<ProjectListQuery, 'view' | 'sort'>>> = {
  mine: { view: 'MINE' },
  active: { view: 'ACTIVE' },
  party: { view: 'ACTIVE', sort: 'PARTY' },
  onHold: { view: 'ON_HOLD' },
  closed: { view: 'CLOSED', sort: 'RECENT' },
  all: { view: 'ALL' },
  MINE: { view: 'MINE' },
  ACTIVE: { view: 'ACTIVE' },
  ON_HOLD: { view: 'ON_HOLD' },
  CLOSED: { view: 'CLOSED', sort: 'RECENT' },
  ALL: { view: 'ALL' },
}
const TARGETS: Readonly<Record<string, string>> = { OVERDUE: 'late', THIS_MONTH: 'this-month' }

const pick = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined => ((allowed as readonly string[]).includes(value ?? '') ? (value as T) : undefined)

export const projectsExport = defineExportSource<ProjectListQuery, ProjectListRow>({
  listKey: 'products.projects',
  permission: THREADS_READ,
  page: '/products/projects',
  query(address) {
    const company = address.get('company')
    const lead = address.get('lead') ?? address.get('leadId')
    const season = (address.get('season') ?? address.get('seasonCode'))?.trim()
    const q = (address.get('q') ?? '').trim().slice(0, 100)
    const party = partyTerm(address)
    const office = address.get('office') === '1' || address.get('outside') === 'none'
    const sort = pick(address.get('sort'), PROJECT_SORTS)
    return {
      ...(VIEWS[address.get('view') ?? 'mine'] ?? VIEWS.mine),
      ...(company && UUID.test(company) ? { companyId: company } : {}),
      ...(q ? { q } : {}),
      ...(sort ? { sort } : {}),
      f: barTermWith(address, PROJECT_FILTERS, {
        customer: office ? undefined : party,
        internal: office ? 'yes' : undefined,
        lead: lead && UUID.test(lead) ? lead : undefined,
        season: season?.slice(0, 40),
        due: TARGETS[address.get('target') ?? ''],
      }),
    }
  },
  async read(caller, query, cursor, limit) {
    const page = await listProjects(caller, { ...query, ...(cursor ? { cursor } : {}), limit: Math.min(Math.max(limit, 1), 200) }, EXPORT_LIMITS.maxRows)
    return { rows: page.rows, next: page.next }
  },
  idOf: (row) => row.id,
  columns: {
    number: { value: (row) => row.number },
    name: { value: (row) => row.name },
    outsideCompany: { value: (row, words) => row.party?.name ?? words('officeOnly') },
    lead: { value: (row) => row.lead.name },
    status: { value: (row, words) => words(`status.${row.status}`) },
    targetDate: { value: (row) => row.targetDate },
    season: { value: (row) => row.seasonCode },
    lastMessage: { value: (row) => row.lastMessageAt },
    linked: { value: (row) => row.linked },
  },
  words: WORDS,
})
