import { isUuid } from '@nexus/factory-domain/core/ids'
import { isOneSize } from '@nexus/factory-domain/product/sheet/paper'
import { STYLE_FAMILIES, type ListStylesQuery } from '@nexus/factory-domain/product/styles/contracts'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { PPE_CATEGORIES } from '@nexus/factory-domain/product/styles/rules'
import { decimalText } from '@nexus/factory-domain/views/exports'
import { STYLE_FILTERS, type StyleListState } from '@nexus/factory-domain/views/filters/lists/products'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { releasableStyles } from '../../../modules/product/release/summary'
import { listStyles } from '../../../modules/product/styles/styles'
import { barTermWith, defineExportSource } from '../source'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Products (SCR-040, `/products/styles`): the export of the list as the screen shows it. The address is the list's own (apps/factory-web
 * areas/products/styles/list StylesPage filtersOf): `?view=open|drafts|waiting|active|archived|all` (nothing: open = draft and active
 * products), `?type=` (a product type of the factory), `?ppe=`, `?brand=` (one customer), `?family=`, `?q=` and (N33) the filter bar's
 * `?f=`, into which the older terms are read as the screen does. Read through the module's listStyles (product.styles.view, its
 * companies and customers), which also counts the view before the run. The columns are the table's, under its ids; the agreed price
 * needs the price grain, the margin the margin grain.
 */

type Listed = Awaited<ReturnType<typeof listStyles>>['styles'][number]
/** `ready`: the one word the list reads beside its rows (a draft with nothing before its release). */
type Row = Listed & { readonly ready: boolean }
type Query = Omit<ListStylesQuery, 'cursor' | 'limit'>

/** A view that is one state of the Status column (web list-model.ts STYLE_BAR). */
const STATE_OF_VIEW: Readonly<Record<string, StyleListState>> = { drafts: 'DRAFT', waiting: 'READY', active: 'ACTIVE', archived: 'ARCHIVED' }

const one = (values: readonly string[], value: string | null): string | undefined => (value !== null && values.includes(value) ? value : undefined)

const with_ = (template: string, values: Readonly<Record<string, string | number>>): string => template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all))

export const styles = defineExportSource<Query, Row>({
  listKey: 'products.styles',
  permission: PRODUCT_STYLES_VIEW,
  query(address) {
    const view = address.get('view') ?? 'open'
    const [type, brand] = [address.get('type'), address.get('brand')?.trim()]
    const f = barTermWith(address, STYLE_FILTERS, {
      customer: brand,
      type: type && isUuid(type) ? type : undefined,
      status: STATE_OF_VIEW[view],
      ppe: one(PPE_CATEGORIES, address.get('ppe')),
      family: brand ? undefined : one(STYLE_FAMILIES, address.get('family')),
    })
    // A state asked looks in every row, not only in the open ones the list starts with.
    const everyRow = view === 'all' || readTerm(STYLE_FILTERS, f, () => true).asks.has('status')
    return { status: everyRow ? 'ALL' : 'OPEN', productType: undefined, ppeCategory: undefined, q: address.get('q')?.trim().slice(0, 100) || undefined, f }
  },
  async read(caller, query, cursor, limit) {
    const page = await listStyles(caller, { ...query, cursor: cursor ?? undefined, limit })
    const drafts = page.styles.filter((row) => row.status === 'DRAFT').map((row) => row.id)
    const ready = drafts.length > 0 ? await caller.withClient((client) => releasableStyles(client, drafts)) : new Set<string>()
    return { rows: page.styles.map((row) => ({ ...row, ready: ready.has(row.id) })), next: page.nextCursor }
  },
  async count(caller, query) {
    return (await listStyles(caller, { ...query, limit: 1 })).count
  },
  columns: {
    product: { value: (row) => `${row.code} · ${row.name}` },
    type: { value: (row, words) => `${row.typeName?.trim() || words(`productType.${row.productType}`)} · ${row.brand ? with_(words('madeFor'), { customer: row.brand.name }) : words('ourRange')}` },
    status: { value: (row, words) => words(row.ready ? 'status.READY' : `status.${row.status}`) },
    revision: {
      value: (row, words) => {
        const chips = [
          ...(row.releasedRevision !== null ? [with_(words('rev.released'), { revision: row.releasedRevision })] : []),
          ...(row.draftRevision !== null ? [with_(words('rev.draft'), { revision: row.draftRevision })] : []),
        ]
        return chips.length > 0 ? chips.join(' · ') : words('noRevision')
      },
    },
    sizes: {
      value: (row, words) => {
        if (row.sizes.length === 0) return row.mtmAllowed ? words('mtm') : null
        if (row.sizes.length === 1) return isOneSize(row.sizes[0]!) ? words('oneSize') : { size: sizeShown(row.sizes[0]!) }
        const range = `${sizeShown(row.sizes[0]!)}–${sizeShown(row.sizes[row.sizes.length - 1]!)}`
        return row.baseSize ? with_(words('sizesBase'), { range, base: sizeShown(row.baseSize) }) : range
      },
    },
    protection: { value: (row, words) => (!row.protectionSaid ? words('protection.notSaid') : row.ppeCategory === 'NOT_PPE' ? null : row.ppeClass ? with_(words('protection.ce'), { class: row.ppeClass }) : words('protection.noClass')) },
    orders: { value: (row) => row.orders },
    price: {
      grain: 'price',
      value: (row, words) => {
        if (!row.agreedRange) return null
        const { low, high, currency } = row.agreedRange
        const [from, to] = [low, high].map((value) => decimalText(value, words('locale') === 'it' ? 'it' : 'en'))
        return `${from === to ? from : `${from} – ${to}`} ${currency}`
      },
    },
    margin: { grain: 'margin', value: (row) => (row.marginPct == null ? null : { decimal: row.marginPct }) },
  },
  words: {
    it: {
      locale: 'it',
      'productType.JACKET': 'Giacca',
      'productType.TROUSERS': 'Pantaloni',
      'productType.SUIT': 'Tuta',
      'productType.GLOVES': 'Guanti',
      'productType.VEST': 'Gilet',
      'productType.OTHER': 'Altro',
      ourRange: 'La nostra gamma',
      madeFor: 'Fatto per {customer}',
      'status.DRAFT': 'Bozza',
      'status.READY': 'Pronto per il rilascio',
      'status.ACTIVE': 'Attivo',
      'status.ARCHIVED': 'Archiviato',
      'rev.released': 'Versione {revision} rilasciata',
      'rev.draft': 'Versione {revision} bozza',
      noRevision: 'Nessuna versione',
      mtm: 'Su misura',
      oneSize: 'Taglia unica',
      sizesBase: '{range}, base {base}',
      'protection.ce': 'CE {class}',
      'protection.noClass': 'Nessuna classe',
      'protection.notSaid': 'Non ancora detto',
    },
    en: {
      locale: 'en',
      'productType.JACKET': 'Jacket',
      'productType.TROUSERS': 'Trousers',
      'productType.SUIT': 'Race suit',
      'productType.GLOVES': 'Gloves',
      'productType.VEST': 'Vest',
      'productType.OTHER': 'Other',
      ourRange: 'Our range',
      madeFor: 'Made for {customer}',
      'status.DRAFT': 'Draft',
      'status.READY': 'Ready for release',
      'status.ACTIVE': 'Active',
      'status.ARCHIVED': 'Archived',
      'rev.released': 'Version {revision} released',
      'rev.draft': 'Version {revision} draft',
      noRevision: 'No version',
      mtm: 'Made to measure',
      oneSize: 'One size',
      sizesBase: '{range}, base {base}',
      'protection.ce': 'CE {class}',
      'protection.noClass': 'No class',
      'protection.notSaid': 'Not said yet',
    },
  },
})
