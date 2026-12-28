/**
 * Outbound › Tracking to channels › one upload: what is told to the channel and what it answered, and another carrier name for it.
 *
 *   readAnswer(id)            GET  /api/fulfillment/outbound/tracking-uploads/:id/answer    stored facts; no call to a channel
 *   sendCarrierName(…)        POST /api/fulfillment/outbound/tracking-uploads/:id/carrier   keyed: the name on the parcel, then the same retry
 *                                                                                          as "Retry". It only queues.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { whenWords } from '../../../_lib/whenWords'
import type { Notice } from './trackingModel'

export interface TrackingAnswer {
  id: string; status: string
  sent: { orderNumber: string | null; trackingNumber: string | null; carrier: string | null; link: string | null; shippedAt: string | null; lines: Array<{ sku: string; quantity: number }> }
  answer: { at: string | null; error: string | null; code: string | null; facts: Array<{ label: string; value: string }> }
  tries: Array<{ at: string; ok: boolean; status: number | null; words: string | null }>
  carrierNow: string | null
  carriers: Array<{ key: string; label: string; channelName: string }>
}
export type AnswerRead = { data: TrackingAnswer } | { error: string }

export async function readAnswer(id: string, signal?: AbortSignal): Promise<AnswerRead> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/tracking-uploads/${encodeURIComponent(id)}/answer`, { cache: 'no-store', signal })
    const body = await res.json().catch(() => null) as (TrackingAnswer & { error?: string }) | null
    return res.ok && body ? { data: body } : { error: body?.error ?? `Nexus answered ${res.status}.` }
  } catch (e) {
    if (signal?.aborted) throw e
    return { error: 'Nexus did not answer.' }
  }
}

export interface FactRow { label: string; value: string }
const NONE = '—'
/** "What Nexus tells eBay": the message as it stands on the parcel now. */
export function sentRows(a: TrackingAnswer, channel: string, now: number): FactRow[] {
  return [
    { label: 'Order', value: a.sent.orderNumber ?? NONE },
    { label: `Carrier name for ${channel}`, value: a.sent.carrier ?? `None that ${channel} knows` },
    { label: 'Tracking number', value: a.sent.trackingNumber ?? NONE },
    { label: 'Tracking page', value: a.sent.link ?? NONE },
    { label: 'Shipped', value: a.sent.shippedAt ? whenWords(a.sent.shippedAt, { now }) : NONE },
    { label: 'Products', value: a.sent.lines.length ? a.sent.lines.map((l) => `${l.sku} × ${l.quantity}`).join(', ') : NONE },
  ]
}
/** "What eBay answered": its yes with the numbers it gave, its no in its own words, or that it said nothing so far. */
export function answerRows(a: TrackingAnswer, channel: string, now: number): FactRow[] {
  const at = a.answer.at ? whenWords(a.answer.at, { now }) : NONE
  if (a.status === 'SUCCESS') return [{ label: 'Accepted', value: at }, ...a.answer.facts]
  if (!a.answer.error) return [{ label: 'Answer', value: `${channel} has not answered: nothing was sent, or it is on its way.` }]
  return [{ label: 'Last try', value: at }, { label: 'Answer', value: a.answer.error }, ...(a.answer.code ? [{ label: 'Code', value: a.answer.code }] : [])]
}
export const tryWords = (t: TrackingAnswer['tries'][number], now: number): string =>
  [whenWords(t.at, { now }), t.ok ? 'accepted' : t.status ? `refused · code ${t.status}` : 'no answer', t.status ? t.words : null].filter(Boolean).join(' · ')

// ── Another carrier name ──

export const OTHER_CARRIER = 'OTHER'
/** Why "Send with this name" is held; null = it can be pressed. */
export function carrierHeld(o: { busy: boolean; read: AnswerRead | null; carrier: string; other: string }): string | null {
  if (o.busy) return 'Sending…'
  if (!o.read || 'error' in o.read) return 'The carriers are not read yet.'
  if (!o.carrier) return 'Choose the carrier.'
  if (o.carrier === OTHER_CARRIER) return !o.other.trim() ? 'Type the name of the carrier.' : o.other.trim() === o.read.data.carrierNow ? SAME_NAME : null
  return o.carrier === o.read.data.carrierNow ? SAME_NAME : null
}
const SAME_NAME = 'The channel gets this name already. Choose another one.'
export const carrierNow = (a: TrackingAnswer): string => a.carriers.find((c) => c.key === a.carrierNow)?.label ?? a.carrierNow ?? 'none'
export function carrierAsides(channel: string, carrier: string): string[] {
  return [
    ...(channel === 'ETSY' ? ['Etsy keeps the first tracking it gets: check the number and the name before you send.'] : []),
    ...(channel === 'AMAZON' && carrier === OTHER_CARRIER ? ['Amazon counts a name that is not on its list against your Valid Tracking Rate.'] : []),
  ]
}

export type CarrierOutcome = { kind: 'done'; notice: Notice } | { kind: 'refused'; words: string } | { kind: 'unsure' }
export function carrierOutcome(status: number | null, body: { carrier?: string; queued?: boolean; reason?: string; error?: string } | null, order: string, channel: string): CarrierOutcome {
  if (status === null || status >= 500) return { kind: 'unsure' }
  if (status >= 400) return { kind: 'refused', words: body?.error ?? `Nexus answered ${status}.` }
  return body?.queued
    ? { kind: 'done', notice: { tone: 'success', title: `${order} goes to ${channel} again`, description: `With the carrier name ${body.carrier ?? 'you chose'}, within 2 minutes.` } }
    : { kind: 'done', notice: { tone: 'warning', title: `The carrier of ${order} is changed, but nothing was queued`, description: 'The upload moved meanwhile. Look at it in the list.' } }
}
export async function sendCarrierName(id: string, body: { carrier: string; carrierOther?: string; seen: string | null }): Promise<{ status: number | null; body: { carrier?: string; queued?: boolean; reason?: string; error?: string } | null }> {
  try {
    const r = await sendCommand<{ carrier?: string; queued?: boolean; reason?: string; error?: string }>(
      commandKeyFor(`tracking-carrier:${id}:${body.seen ?? ''}:${body.carrier}:${body.carrierOther ?? ''}`), `${getBackendUrl()}/api/fulfillment/outbound/tracking-uploads/${encodeURIComponent(id)}/carrier`,
      { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    return { status: r.response.status, body: r.body }
  } catch {
    return { status: null, body: null }
  }
}
