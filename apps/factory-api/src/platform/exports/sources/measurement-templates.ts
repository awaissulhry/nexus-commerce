import { EXPORT_LIMITS } from '@nexus/factory-domain/views/exports'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { TEMPLATE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { listTemplates, type TemplatesQuery } from '../../../modules/product/measures/templates'
import { barTerm, defineExportSource } from '../source'

/**
 * N33: Products › Libraries › Sizes & measurements › Measurement templates (`/products/sizes?view=templates`), the page's fourth
 * list: `products.sizes.4`. Before, its Export wrote the size scales (the page's own key). The address is the list's own
 * (apps/factory-web areas/products/sizes/depth model.ts depthFiltersOf): `?status=open|archived|all` (nothing: open), `?q=` and the
 * filter bar's `?f=`; a status asked there looks in every template. Read through the module's listTemplates (product.styles.view,
 * its companies), in one read. "Used by" is read template by template on the page, so the file leaves it out. No money, no person.
 */

type Row = Awaited<ReturnType<typeof listTemplates>>['templates'][number]
type Query = Pick<TemplatesQuery, 'status' | 'q' | 'f'>

const rowsOf = async (caller: Parameters<typeof listTemplates>[0], query: Query): Promise<Row[]> => (await listTemplates(caller, { ...query, limit: EXPORT_LIMITS.maxRows })).templates

export const measurementTemplates = defineExportSource<Query, Row & { readonly shownName: string }>({
  listKey: 'products.sizes.4',
  page: '/products/sizes',
  permission: PRODUCT_STYLES_VIEW,
  query(address) {
    const status = address.get('status')
    const f = barTerm(address, TEMPLATE_FILTERS)
    const stated = !!f && readTerm(TEMPLATE_FILTERS, f, () => true).asks.has('status')
    return { status: stated || status === 'all' ? 'ALL' : status === 'archived' ? 'ARCHIVED' : 'ACTIVE', q: address.get('q')?.trim().slice(0, 100) || undefined, f }
  },
  async read(caller, query, cursor, _limit, options) {
    if (cursor) return { rows: [], next: null }
    const rows = await rowsOf(caller, query)
    return { rows: rows.map((row) => ({ ...row, shownName: row.nameI18n[options?.locale ?? 'it']?.trim() || row.name })), next: null }
  },
  async count(caller, query) {
    return (await rowsOf(caller, query)).length
  },
  columns: {
    code: { value: (row) => `${row.code} · ${row.shownName}` },
    type: { value: (row, words) => words(`type.${row.productType}`) },
    points: { value: (row) => row.points },
    mtm: { value: (row, words) => words(row.rulesOn ? 'mtm.on' : 'mtm.off') },
    status: { value: (row, words) => words(`status.${row.status}`) },
  },
  words: {
    it: { 'type.JACKET': 'Giacca', 'type.TROUSERS': 'Pantaloni', 'type.SUIT': 'Tuta', 'type.GLOVES': 'Guanti', 'type.VEST': 'Gilet', 'type.OTHER': 'Altro', 'mtm.on': 'Attivo', 'mtm.off': 'Spento', 'status.ACTIVE': 'Attivo', 'status.ARCHIVED': 'Archiviato' },
    en: { 'type.JACKET': 'Jacket', 'type.TROUSERS': 'Trousers', 'type.SUIT': 'Suit', 'type.GLOVES': 'Gloves', 'type.VEST': 'Vest', 'type.OTHER': 'Other', 'mtm.on': 'On', 'mtm.off': 'Off', 'status.ACTIVE': 'Active', 'status.ARCHIVED': 'Archived' },
  },
})
