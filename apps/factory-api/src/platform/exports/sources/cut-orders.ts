import { can } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { CUTTING_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { actorOf } from '../../../core/context'
import { officeOf } from '../../../modules/production/cutorders/access'
import { listCutOrders, type CutOrderView } from '../../../modules/production/cutorders/read'
import { CUT_VIEWS } from '../../../modules/production/cutting/contract'
import { cutsList, type CutsQuery } from '../../../modules/production/cutting/office'
import { barTerm, defineExportSource, /* B-PR-09 */ partyTerm } from '../source'

/**
 * Production › Cutting room › Cutting (`/production/cutting`, SCR-238): the export of the ONE list the screen shows — the cut orders
 * (B-W2b-112) and then the work orders' leather cuts (W2a). N33: the cuts were left out of this file, and it was not registered; its
 * columns are the grid's own now, and the filter bar (`?f=`) narrows it as it narrows the screen. The address is the page's:
 * `?view=open|waiting|cutting|cut|held|all` (nothing: open), `?q=` (at most 60 characters), `?party=`, `?siteId=`. Read through the
 * modules' own listCutOrders and cutsList (production.cutting.view over its companies and sites), page by page. No money; no person.
 * B-PR-09 (the brand wall): both lists' own walls (B-PR-04b: a cut order only when every customer it cuts for is reached) and the
 * screen's customer filter (a malformed one is refused).
 */

type CutView = (typeof CUT_VIEWS)[number]
type Order = Awaited<ReturnType<typeof listCutOrders>>['rows'][number]
type Cut = Awaited<ReturnType<typeof cutsList>>['cuts'][number]
/** A row as the screen names it (`CO:<id>` / `WO:<work order>`), with the number it starts with. */
export type CuttingExportRow = { readonly key: string; readonly number: string; readonly customer: string | null } & ({ readonly order: Order; readonly cut: null } | { readonly order: null; readonly cut: Cut })

/** The cut orders a view reads, as the screen asks for them (areas/production/cutting/orders/model orderViewOf): nothing holds a cut order. */
const ORDER_VIEW: Readonly<Record<CutView, CutOrderView | null>> = { open: 'open', waiting: 'waiting', cutting: 'cutting', cut: 'cut', held: null, all: 'all' }
/** The cursor of the second part of the file: the cuts, so many already written. */
const CUTS = 'cuts:'

export const cutOrders = defineExportSource<Omit<CutsQuery, 'limit'>, CuttingExportRow>({
  listKey: 'production.cutting',
  permission: PRODUCTION_CUTTING_VIEW,
  query(address) {
    const view = address.get('view') ?? ''
    const siteId = address.get('siteId') ?? ''
    const q = (address.get('q') ?? '').slice(0, 60).trim() || undefined
    const partyId = partyTerm(address) // B-PR-09
    const f = barTerm(address, CUTTING_FILTERS) // N33
    return {
      view: (CUT_VIEWS as readonly string[]).includes(view) ? (view as CutView) : 'open',
      ...(/^[0-9a-f-]{36}$/.test(siteId) ? { siteId } : {}),
      ...(q ? { q } : {}),
      ...(partyId ? { partyId } : {}), // B-PR-09
      ...(f ? { f } : {}),
    }
  },
  async read(caller, query, cursor, limit) {
    // The customer as the screen's column says it: by name with parties.view, else by code.
    const names = can(actorOf(officeOf(caller)), PARTIES_VIEW)
    const said = (customer: { readonly code: string; readonly name: string }) => (names ? customer.name : customer.code)
    const { view, ...terms } = query
    const orderView = ORDER_VIEW[view]
    if (orderView && !cursor?.startsWith(CUTS)) {
      const page = await listCutOrders(caller, { ...terms, view: orderView, ...(cursor ? { cursor } : {}), limit })
      return { rows: page.rows.map((order) => ({ key: `CO:${order.id}`, number: order.number, customer: order.customers.map(said).join(', ') || null, order, cut: null })), next: page.nextCursor ?? `${CUTS}0` }
    }
    const skip = Number(cursor?.slice(CUTS.length) ?? 0)
    const page = await cutsList(caller, { ...query, limit }, skip)
    return { rows: page.cuts.map((cut) => ({ key: `WO:${cut.workOrder.id}`, number: cut.workOrder.number, customer: cut.customer ? said(cut.customer) : null, order: null, cut })), next: page.more ? `${CUTS}${skip + page.cuts.length}` : null }
  },
  idOf: (row) => row.key,
  columns: {
    cut: { value: (row) => (row.order ? `${row.number} (${row.order.workOrders.map((order) => order.number).join(', ')})` : `${row.number} · ${row.cut.style.code}`) },
    kind: { value: (row, words) => words(`kind.${row.order?.kind ?? 'LEATHER'}`) },
    customer: { value: (row) => row.customer },
    material: {
      value: (row) =>
        (row.order ? [{ code: row.order.material.item.code, colour: row.order.material.colour?.code ?? null }] : row.cut.materials.map((material) => ({ code: material.code, colour: material.colourCode })))
          .map((material) => [material.code, material.colour].filter(Boolean).join(' · '))
          .join(', ') || null,
    },
    lot: { value: (row) => row.cut?.lots.map((lot) => (lot.dyeBatch ? `${lot.code} (${lot.dyeBatch})` : lot.code)).join(', ') || null },
    state: { value: (row, words) => (row.order ? words(`status.${row.order.status}`) : words(`state.${row.cut.state}`)) },
    pieces: { value: (row) => (row.order ? row.order.garments : `${row.cut.pieces.cut} / ${row.cut.pieces.planned}`) },
    hides: { value: (row) => (row.order ? row.order.plies : row.cut.hides.count) },
    yield: { value: (row) => (row.cut?.yield.yieldPct ? { decimal: row.cut.yield.yieldPct } : null) },
    table: { value: (row) => (row.order ? (row.order.station?.code ?? null) : row.cut.stations.map((station) => station.code).join(', ') || null) },
    date: {
      value: (row) => {
        const at = row.order ? (row.order.cutAt ?? row.order.releasedAt ?? row.order.createdAt) : row.cut.lastCutAt
        return at ? { at } : null
      },
    },
  },
  words: {
    it: {
      lang: 'it',
      'kind.LEATHER': 'Pelle',
      'kind.FABRIC': 'Tessuto',
      'status.PLANNED': 'Pianificato',
      'status.RELEASED': 'Rilasciato',
      'status.IN_PROGRESS': 'In taglio',
      'status.CUT': 'Tagliato',
      'status.RECONCILED': 'Riconciliato',
      'status.CANCELLED': 'Annullato',
      'state.WAITING': 'Da tagliare',
      'state.CUTTING': 'In taglio',
      'state.CUT': 'Tagliato',
      'state.HELD': 'Bloccato',
    },
    en: {
      lang: 'en',
      'kind.LEATHER': 'Leather',
      'kind.FABRIC': 'Fabric',
      'status.PLANNED': 'Planned',
      'status.RELEASED': 'Released',
      'status.IN_PROGRESS': 'Cutting',
      'status.CUT': 'Cut',
      'status.RECONCILED': 'Reconciled',
      'status.CANCELLED': 'Cancelled',
      'state.WAITING': 'Waiting to cut',
      'state.CUTTING': 'Cutting',
      'state.CUT': 'Cut',
      'state.HELD': 'On hold',
    },
  },
})
