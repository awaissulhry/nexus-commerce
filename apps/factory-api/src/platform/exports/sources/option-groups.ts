import type { ListGroupsQuery } from '@nexus/factory-domain/product/options/contracts'
import { OPTION_GROUP_KINDS } from '@nexus/factory-domain/product/options/rules'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { listGroups } from '../../../modules/product/options/groups'
import { OPTION_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { barTermWith, defineExportSource } from '../source'

/**
 * Products › Libraries › Options & rules (SCR-114, `/products/options`; B-W2b-242): the export of the option groups as the
 * screen shows them, through B-W2b-229's listGroups (product.styles.view, the groups the person sees). The address is the
 * list's own (apps/factory-web areas/products/options model.ts filtersOf + listQueryOf): `?view=active|all|archived`,
 * `?kind=` (a word that is no kind is not applied, as on the screen), `?q=`, `?outside=1` (the tile), `?style=<id>` (the
 * Style studio's link: the groups that style offers now) and (N33) the filter bar's `?f=`, which the older terms join; a
 * status asked there looks in every group. One read: the library holds no cursor. No money.
 */

type GroupRow = Awaited<ReturnType<typeof listGroups>>['groups'][number]
/** A group with its picks in the file's language ("0–1", "0–qualsiasi"). */
type Row = GroupRow & { readonly picksText: string }
type Query = Pick<ListGroupsQuery, 'status' | 'q' | 'f'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const rowsOf = async (caller: Parameters<typeof listGroups>[0], query: Query): Promise<GroupRow[]> => (await listGroups(caller, query as ListGroupsQuery)).groups

export const optionGroups = defineExportSource<Query, Row>({
  listKey: 'products.options',
  permission: PRODUCT_STYLES_VIEW,
  query(address) {
    const view = address.get('view')
    const kind = address.get('kind') ?? ''
    const style = address.get('style')?.trim() ?? ''
    const f = barTermWith(address, OPTION_FILTERS, {
      kind: (OPTION_GROUP_KINDS as readonly string[]).includes(kind) ? kind : undefined,
      product: UUID.test(style) ? style : undefined,
      outside: address.get('outside') === '1' ? 'yes' : undefined,
    })
    const stated = readTerm(OPTION_FILTERS, f, () => true).asks.has('status')
    return { status: stated || view === 'all' ? 'ALL' : view === 'archived' ? 'ARCHIVED' : 'ACTIVE', q: address.get('q')?.trim().slice(0, 100) || undefined, f }
  },
  async read(caller, query, cursor, _limit, options) {
    // One page: every group of the view (the library's read holds no cursor).
    if (cursor) return { rows: [], next: null }
    const rows = await rowsOf(caller, query)
    return { rows: rows.map((row) => ({ ...row, picksText: options?.locale === 'en' ? row.picks.en : row.picks.it })), next: null }
  },
  async count(caller, query) {
    return (await rowsOf(caller, query)).length
  },
  columns: {
    group: { value: (row) => `${row.code} · ${row.name}` },
    kind: { value: (row, words) => words(`kind.${row.kind}`) },
    options: { value: (row) => row.values },
    picks: { value: (row) => row.picksText },
    styles: { value: (row) => row.styles },
    rules: { value: (row) => row.rules },
    status: { value: (row, words) => words(`status.${row.status}`) },
  },
  words: {
    it: { 'kind.SINGLE': 'Una scelta', 'kind.MULTI': 'Più scelte', 'kind.FREE_TEXT': 'Testo libero', 'status.ACTIVE': 'Attivo', 'status.ARCHIVED': 'Archiviato' },
    en: { 'kind.SINGLE': 'One choice', 'kind.MULTI': 'Several choices', 'kind.FREE_TEXT': 'Typed text', 'status.ACTIVE': 'Active', 'status.ARCHIVED': 'Archived' },
  },
})
