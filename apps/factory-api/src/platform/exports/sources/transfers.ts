import { isUuid } from '@nexus/factory-domain/core/ids'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import type { ListQuery, TransferRow } from '@nexus/factory-domain/inventory/transfers/contracts'
import { TRANSFER_LIMITS, TRANSFER_TILES, transferLifecycle } from '@nexus/factory-domain/inventory/transfers/rules'
import { listTransfers } from '../../../modules/inventory/transfers/transfers'
import { TRANSFER_FILTERS, withTransferStatus } from '@nexus/factory-domain/views/filters/lists/shipping'
import { FILTER_TERM } from '@nexus/factory-domain/views/filters/term'
import { barTermWith, defineExportSource } from '../source'

/**
 * Warehouse › In the warehouse › Transfers (SCR-360, `/warehouse/transfers`; B-W2b-326's list, B-W2b-383 follow-up XF8:06):
 * the export of the list as the screen shows it, through the module's own listTransfers (inventory.stock.view at either end,
 * newest first). The address is the list's own (apps/factory-web areas/warehouse/transfers model.ts addressOf): `?tile=
 * IN_TRANSIT|ARRIVING_TODAY|WITH_DIFFERENCES`, the filter bar `?f=` with the older `?status=`, `?from=` and `?to=` (site ids) read
 * into it, `?q=`. N33: the screen shows at most 200 transfers (it says "narrow the filters" beyond), the file has every one that
 * matches (it stopped at 200 and did not say so). Columns by the frame's
 * ids; the state is the screen's (in transit for a shipped one, closed for one received with nothing left to settle). Never
 * a quantity of goods, never a person.
 */

type Query = Omit<ListQuery, 'limit'>
type Row = TransferRow

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | undefined => ((values as readonly string[]).includes(value ?? '') ? (value as T) : undefined)
const siteOf = (value: string | null): string | undefined => (value && isUuid(value) ? value : undefined)

const siteText = (site: Row['from'], interCompany: boolean): string => [site.code, site.name && site.name !== site.code ? site.name : null, interCompany ? site.companyName : null].filter(Boolean).join(' · ')

export const transfers = defineExportSource<Query, Row>({
  listKey: 'warehouse.transfers',
  permission: INVENTORY_STOCK_VIEW,
  query(address) {
    const bar = new URLSearchParams({ [FILTER_TERM]: withTransferStatus(address.get(FILTER_TERM) ?? '', address.get('status')) })
    const q = address.get('q')?.trim().slice(0, TRANSFER_LIMITS.search)
    return {
      ...(oneOf(TRANSFER_TILES, address.get('tile')) ? { tile: oneOf(TRANSFER_TILES, address.get('tile')) } : {}),
      f: barTermWith(bar, TRANSFER_FILTERS, { from: siteOf(address.get('from')), to: siteOf(address.get('to')) }),
      ...(q ? { q } : {}),
    }
  },
  async read(caller, query, cursor, limit) {
    const list = await listTransfers(caller, { ...query, limit: Math.min(limit, TRANSFER_LIMITS.list) }, cursor ?? undefined)
    return { rows: list.rows, next: list.complete ? null : list.rows.at(-1)!.id }
  },
  columns: {
    number: { value: (row, words) => (row.interCompany ? `${row.number} · ${words('row.interCompany')}` : row.number) },
    from: { value: (row) => siteText(row.from, row.interCompany) },
    to: { value: (row) => siteText(row.to, row.interCompany) },
    // A late one (in transit, expected before today) says so beside its state; the expected day stays a date of the file.
    status: { value: (row, words) => (row.late ? `${words(`lifecycle.${transferLifecycle(row.status, row.differences, row.prepared)}`)} · ${words('row.late')}` : words(`lifecycle.${transferLifecycle(row.status, row.differences, row.prepared)}`)) },
    lines: { value: (row) => row.lines },
    shipOn: { value: (row) => (row.shipOn ? { day: row.shipOn } : null) },
    expectedOn: { value: (row) => (row.expectedOn ? { day: row.expectedOn } : null) },
    ddt: { value: (row) => row.ddtNumber },
    differences: { value: (row) => row.differences },
  },
  words: {
    it: {
      'row.interCompany': 'tra due aziende',
      'row.late': 'in ritardo',
      'lifecycle.DRAFT': 'Bozza',
      'lifecycle.PREPARED': 'DDT pronto, non partito',
      'lifecycle.IN_TRANSIT': 'In viaggio',
      'lifecycle.PARTLY_RECEIVED': 'Ricevuto in parte',
      'lifecycle.RECEIVED': 'Ricevuto',
      'lifecycle.CLOSED': 'Chiuso',
      'lifecycle.CANCELLED': 'Annullato',
    },
    en: {
      'row.interCompany': 'between two companies',
      'row.late': 'late',
      'lifecycle.DRAFT': 'Draft',
      'lifecycle.PREPARED': 'DDT ready, not left',
      'lifecycle.IN_TRANSIT': 'In transit',
      'lifecycle.PARTLY_RECEIVED': 'Partly received',
      'lifecycle.RECEIVED': 'Received',
      'lifecycle.CLOSED': 'Closed',
      'lifecycle.CANCELLED': 'Cancelled',
    },
  },
})
