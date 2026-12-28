/**
 * Outbound › Shipping rules › "Re-run on open shipments", pure. The server says what would change (GET /api/fulfillment/shipments/rules-rerun,
 * apps/api services/shipping-rules/rerun.service.ts): each open shipment with from → to and why. A person ticks; only those are written, and
 * each only while it is still what the window showed.
 */
import { needsPermission } from '../../../_lib/heldWords'
import { channelWords } from '../../_lib/outboundWords'
import { shipmentStatusWords } from '../../_lib/statusWords'
import { CARRIER_WORD, errorWords, money, type Notice } from './rulesModel'

/** What the rule also asks for beside carrier and service. */
export interface RerunExtras { signature?: true; insuredCents?: number; pack?: string; note?: string; rule: string }
export interface RerunPlace { carrierCode: string; serviceCode: string | null; serviceName: string | null; warehouse: { id: string; code: string } | null; extras: RerunExtras | null }
export interface RerunRow {
  shipmentId: string; version: number; orderId: string; orderRef: string; channel: string; marketplace: string | null; status: string
  from: RerunPlace; to: RerunPlace; rule: string | null; warehouseWhy: { method: string; rule: string | null } | null; alsoHolds?: true; askFirst?: string
}
export interface RerunPreview { rows: RerunRow[]; looked: number; same: number; left: { byHand: number; ownCourier: number; held: number }; more: boolean }
export interface RerunResult { changed: string[]; skipped: Array<{ shipmentId: string; reason: string }> }

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const parcels = (count: number) => n(count, 'shipment', 'shipments')

/** "Sendcloud, the cheapest service" / "Sendcloud · GLS Business Parcel". */
export function serviceWords(p: Pick<RerunPlace, 'carrierCode' | 'serviceCode' | 'serviceName'>): string {
  const carrier = CARRIER_WORD[p.carrierCode] ?? p.carrierCode, service = p.serviceName ?? p.serviceCode
  return service ? `${carrier} · ${service}` : p.carrierCode === 'MANUAL' ? carrier : `${carrier}, the cheapest service`
}
export function extrasWords(x: RerunExtras | null): string {
  const parts = [x?.signature && 'signature', x?.insuredCents && `insured up to ${money(x.insuredCents)}`, x?.pack && `packed in “${x.pack}”`, x?.note && `the words “${x.note}”`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'nothing extra'
}
export interface RerunChange { label: string; from: string; to: string }
/** Only what would change, each with from and to. */
export function rerunChanges(row: Pick<RerunRow, 'from' | 'to'>): RerunChange[] {
  const all: RerunChange[] = [
    { label: 'Service', from: serviceWords(row.from), to: serviceWords(row.to) },
    { label: 'Warehouse', from: row.from.warehouse?.code ?? 'none', to: row.to.warehouse?.code ?? 'none' },
    { label: 'Extras', from: extrasWords(row.from.extras), to: extrasWords(row.to.extras) },
  ]
  return all.filter((c) => c.from !== c.to)
}

const WAREHOUSE_WHY: Record<string, string> = {
  hold: 'its stock is held there', scored: 'it is the nearest warehouse', 'shared-stock': 'its stock comes from there', default: 'it is the default warehouse', fallback: 'it is the default warehouse',
}
/** Why, in one line: the shipping rule, the routing rule, and that a hold is not part of a re-run. */
export function rerunWhy(row: Pick<RerunRow, 'from' | 'to' | 'rule' | 'warehouseWhy' | 'alsoHolds'>): string {
  const other = rerunChanges(row).some((c) => c.label !== 'Warehouse')
  return [
    other ? (row.rule ? `Rule “${row.rule}”` : 'No rule matches it now: the default carrier') : null,
    row.warehouseWhy ? (row.warehouseWhy.rule ? `routing rule “${row.warehouseWhy.rule}”` : WAREHOUSE_WHY[row.warehouseWhy.method] ?? 'the routing says so') : null,
    row.alsoHolds ? 'the rule also holds for review, but a re-run holds nothing: look at it yourself' : null,
  ].filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase())
}
/** "eBay IT · Picked" */
export const rerunWhere = (row: Pick<RerunRow, 'channel' | 'marketplace' | 'status'>): string => `${channelWords(row.channel, row.marketplace)} · ${shipmentStatusWords(row.status).label}`

/** The rows that start with a tick: every one that waits for nobody. */
export const firstTicks = (rows: readonly RerunRow[]): Set<string> => new Set(rows.filter((r) => !r.askFirst).map((r) => r.shipmentId))

/** "12 open shipments looked at. 3 would change, 9 stay as they are." and what is left alone, always said. */
export function rerunSummary(p: RerunPreview): string[] {
  const left = [
    p.left.byHand ? `${p.left.byHand} with a service that a person chose` : null, p.left.ownCourier ? `${p.left.ownCourier} with your own courier` : null, p.left.held ? `${p.left.held} on hold` : null,
  ].filter(Boolean)
  return [
    p.looked === 0 ? 'No open shipment waits for a label.' : `${n(p.looked, 'open shipment was', 'open shipments were')} looked at${p.more ? ', the oldest first; there are more' : ''}. ${p.rows.length === 0 ? 'None would change.' : `${p.rows.length} would change, ${p.same} ${p.same === 1 ? 'stays' : 'stay'} as ${p.same === 1 ? 'it is' : 'they are'}.`}`,
    ...(left.length ? [`Left alone: ${left.join(', ')}.`] : []),
  ]
}
export const RERUN_WORDS = {
  title: 'Re-run the rules on open shipments',
  subtitle: 'What the rules of today would choose. Nothing changes until you press the button.',
  never: 'A shipment with a label is never changed.',
  readFailed: 'The open shipments could not be read',
  unsure: { title: 'Nexus did not answer', description: 'Some shipments may be changed already. Look again: the list shows what is left.' },
  forbidden: needsPermission('Manage outbound', 'change open shipments'),
}
export const rerunButton = (ticked: number): string => (ticked ? `Change ${parcels(ticked)}` : 'Change shipments')

export const rerunBody = (rows: readonly RerunRow[], ticked: ReadonlySet<string>) => ({
  items: rows.filter((r) => ticked.has(r.shipmentId)).map((r) => ({
    shipmentId: r.shipmentId, version: r.version, to: { carrierCode: r.to.carrierCode, serviceCode: r.to.serviceCode, warehouseId: r.to.warehouse?.id ?? null, extras: r.to.extras },
  })),
})
/** One key for one set of shipments as they were seen: a press after a lost answer reads the first answer. */
export const rerunKey = (rows: readonly RerunRow[], ticked: ReadonlySet<string>): string =>
  `rules-rerun:${rows.filter((r) => ticked.has(r.shipmentId)).map((r) => `${r.shipmentId}@${r.version}`).sort().join(',')}`

export const rerunDone = (changed: number): Notice => ({ tone: 'success', title: `${parcels(changed)} changed`, description: 'The new service and its price stand under Shipments › Label to buy.' })
/** The shipments that stayed as they are, by their order number, with the server's reason. */
export const rerunLeft = (rows: readonly RerunRow[], result: RerunResult): Array<{ id: string; ref: string; reason: string }> =>
  result.skipped.map((x) => ({ id: x.shipmentId, ref: rows.find((r) => r.shipmentId === x.shipmentId)?.orderRef ?? 'A shipment', reason: x.reason }))
export const rerunProblem = (status: number | null, body: { error?: unknown } | null): string => (status === 403 ? RERUN_WORDS.forbidden : errorWords(status, body, 'read'))
