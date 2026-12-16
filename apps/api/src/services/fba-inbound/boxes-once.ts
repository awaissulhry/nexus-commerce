/**
 * The same boxes never go to Amazon twice (plan mcp-tools PR 9). Two places send them: the packing station (packing.service
 * `sendPacking`) and the job (runner BOXES step). Both write what they send in the plan's step log BEFORE they send it, and
 * both ask this file first:
 *
 *   CLEAR     nothing stands in the way
 *   SENT      the last thing Amazon took is exactly these boxes: refused
 *   GOING     a send is under way now: wait
 *   UNCLEAR   a send left and no clear answer came back (no answer, a 5xx, a process that died): Amazon is READ first. It has
 *             the boxes → kept as sent. It does not → nothing goes for FBA_BOXES_WAIT_MS (Amazon may still be working on
 *             them), then they go again.
 */
import { createHash } from 'node:crypto'
import type { FbaPlanStepEntry } from '@nexus/shared/fba-send'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { FBA_LEASE_MS } from './contract.js'

/** How long after an unclear send Amazon may still show the boxes late. */
export const FBA_BOXES_WAIT_MS = 5 * 60_000
export const FBA_BOXES_UNCLEAR_WORDS = 'Amazon gave no clear answer to the last send of the boxes, so it may have them. Send the boxes again: Nexus reads Amazon first and never sends them twice.'

type Payload = { packageGroupings: amazon.PackageGroupingInput[] }

/** One text per real box, sorted: the order of the boxes, and "2 equal boxes" or two rows, make no difference. */
function perBox(boxes: ReadonlyArray<{ quantity?: number }>, text: (box: any) => string): string[] {
  return boxes.flatMap((box) => Array.from({ length: box.quantity ?? 1 }, () => text(box))).sort()
}
const size = (box: Pick<amazon.ShipmentBox, 'dimensions' | 'weight'>) => {
  const cm = box.dimensions?.unitOfMeasurement === 'IN' ? 2.54 : 1
  const kg = box.weight?.unit === 'LB' ? 0.45359237 : 1
  return [box.dimensions?.length, box.dimensions?.width, box.dimensions?.height].map((side) => ((side ?? 0) * cm).toFixed(1)).join('x') + `@${((box.weight?.value ?? 0) * kg).toFixed(2)}`
}
const content = (box: { items?: Array<{ msku: string; quantity: number }> }) => (box.items ?? []).map((i) => `${i.msku}*${i.quantity}`).sort().join('+')

/** What exactly goes to Amazon, as a short hash: the group, size, weight, contents, owners and how they are counted. */
export function boxesFingerprint(payload: Payload): string {
  const groups = payload.packageGroupings.map((group) => [group.packingGroupId ?? group.shipmentId ?? '', perBox(group.boxes, (box: amazon.BoxInput) => JSON.stringify([
    size(box), box.contentInformationSource, (box.items ?? []).map((i) => [i.msku, i.quantity, i.prepOwner, i.labelOwner].join('*')).sort(),
  ]))]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  return createHash('sha256').update(JSON.stringify(groups)).digest('hex').slice(0, 24)
}

export interface BoxesStanding { state: 'CLEAR' | 'SENT' | 'GOING' | 'UNCLEAR'; entry: FbaPlanStepEntry | null; mayBeLate: boolean }
/** Where the last send of boxes stands. `fingerprint` null = only ask whether one is still open. */
export function boxesStanding(steps: unknown, fingerprint: string | null, now: Date): BoxesStanding {
  const last = (Array.isArray(steps) ? (steps as FbaPlanStepEntry[]) : [])
    // A failed step that never sent anything (a box rule said no) does not hide the send before it.
    .filter((e) => e.call === 'setPackingInformation' && !(e.result === 'FAILED' && !e.operationId && !e.boxes)).at(-1) ?? null
  const at = (state: BoxesStanding['state'], mayBeLate = false): BoxesStanding => ({ state, entry: last, mayBeLate })
  if (!last || last.result === 'FAILED') return at('CLEAR')
  if (last.operationId || last.result === 'SUCCESS') return at(fingerprint !== null && last.boxes === fingerprint ? 'SENT' : 'CLEAR')
  const age = now.getTime() - Date.parse(last.startedAt)
  if (!last.unclear && age < FBA_LEASE_MS) return at('GOING')
  return at('UNCLEAR', age < FBA_BOXES_WAIT_MS)
}

/** Does Amazon hold exactly these boxes for the plan now? A read. */
export async function amazonHasBoxes(accountId: string, amazonPlanId: string, payload: Payload): Promise<boolean> {
  const there = await amazon.allPages(async (token) => {
    const page = await amazon.listInboundPlanBoxes(accountId, amazonPlanId, token)
    return { items: page.boxes, nextToken: page.nextToken }
  })
  const ours = payload.packageGroupings.flatMap((group) => group.boxes)
  // Boxes counted by hand or by barcode go without contents: then only size and weight can be compared.
  const bare = ours.some((box) => !box.items?.length)
  const text = (box: any) => `${size(box)}${bare ? '' : `|${content(box)}`}`
  return JSON.stringify(perBox(there, text)) === JSON.stringify(perBox(ours, text))
}

export function isGatewayRefusal(error: unknown): error is Error & { outcome: string; code: string; retryAfterMs: number | null } {
  return error instanceof Error && error.name === 'GatewayRefusal' && typeof (error as { outcome?: unknown }).outcome === 'string'
}
/** Nothing reached Amazon: the switch is off, or the gateway refused before sending. */
export function notSent(error: unknown): boolean {
  return error instanceof amazon.InboundWritesOff || isGatewayRefusal(error) || error instanceof amazon.FakeAmazonRefused
    || (error instanceof Error && (error as { code?: unknown }).code === 'amazon_account_unavailable')
}
/** Amazon certainly did not take it: not sent, slowed down (429), or a plain no (4xx). Everything else is unclear, also a 202
 *  without its operation id and a 408. */
export const notTaken = (error: unknown): boolean => notSent(error) || (error instanceof amazon.AmazonInboundError && error.status >= 400 && error.status < 500 && error.status !== 408)
