/** What the page Nexus Brain sends. A step is a request that this press also approves: it runs after some seconds and can be stopped until then. A stop runs at once. */
import type { AdsBrainStep } from '@nexus/shared/ads-brain'
import { requested, send, stopWith, takeBackApproval, type Sent } from '../../rules-automation/_searches/requests'
import type { Answer, RowSaid, Stop } from '../../rules-automation/_searches/useActs'
import { startBody, stepBody, stopBody, type PartRow } from './brainWords'

const CONTROL = '/api/advertising/automation/brain/control', KILL = '/api/advertising/automation/brain/kill', decide = (id: string) => `/api/advertising/automation/brain/requests/${encodeURIComponent(id)}/decide`
interface Asked { approvalId: string; status: string; executeAfter?: string; error?: string; approve?: { ok: boolean; code?: string; error?: string } }

/** Taken back before it ran, and then refused, so that no question is left behind. */
const drop = async (id: string): Promise<Sent<unknown>> => { const back = await takeBackApproval(id); return back.ok ? send(decide(id), { decision: 'reject', reason: 'Stopped on the page Nexus Brain' }) : back }
export const stopOne = stopWith(drop)

async function each(rows: readonly PartRow[], one: (r: PartRow) => Promise<{ said: RowSaid; stop?: Stop; code?: string }>): Promise<Answer> {
  const out: Answer = { rows: {}, queued: [], codes: [] }
  // One after the other: two changes of one product stand on each other.
  for (const r of rows) { const a = await one(r); out.rows[r.id] = a.said; if (a.stop) out.queued.push(a.stop); if (a.code) out.codes.push(a.code) }
  return out
}
const ask = async (path: string, body: object, once: string, r: PartRow) => {
  const a = await send<Asked>(path, body, once)
  if (!a.ok) return { said: { ok: false, words: a.words } }
  if (a.data.status === 'executed') return { said: { ok: true, words: 'Done' } }
  const o = requested('own', a.data.approvalId, { ok: a.data.approve?.ok ?? false, executeAfter: a.data.executeAfter ?? null, error: a.data.approve?.error, code: a.data.approve?.code })
  // A request that was not approved must not wait for somebody who does not know it.
  if (!o.said.ok) await send(decide(a.data.approvalId), { decision: 'reject', reason: 'Not approved on the page Nexus Brain' })
  return { said: o.said, ...(o.queued[0] ? { stop: { ...o.queued[0], rows: [r.id] } } : {}) }
}
export const setSteps = (rows: readonly PartRow[], to: (r: PartRow) => AdsBrainStep) => each(rows, (r) => ask(CONTROL, stepBody(r, to(r)), `brain-step:${r.id}:${to(r)}`, r))
export const stopParts = (rows: readonly PartRow[]) => each(rows, (r) => ask(KILL, stopBody(r), `brain-stop:${r.id}`, r))
export const startParts = (rows: readonly PartRow[]) => each(rows, (r) => ask(KILL, startBody(r), `brain-start:${r.id}`, r))
/** A product comes to the Brain: every part starts with Watch. Or it leaves: nothing of the Brain is left, your locks stay. */
export const enroll = (productId: string, market: string) => send<Asked>(CONTROL, { op: 'enroll', productId, market, why: 'Added on the page Nexus Brain', approve: true }, `brain-enroll:${productId}:${market}`)
export const leave = (productId: string, market: string, bids: 'give-back' | 'shadow') => send<Asked>(CONTROL, { op: 'leave', productId, market, bids, pauses: 'resume', why: 'Taken away on the page Nexus Brain', approve: true }, `brain-leave:${productId}:${market}:${bids}`)
