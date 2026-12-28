/** What the page Nexus Brain sends. A change is a request that this press also approves: it runs after some seconds and can be stopped until then. A stop runs at once. */
import type { AdsBrainProduct, AdsBrainStep } from '@nexus/shared/ads-brain'
import { requested, send, stopWith, takeBackApproval, type Sent } from '../../rules-automation/_searches/requests'
import type { Answer, RowSaid, Stop } from '../../rules-automation/_searches/useActs'
import { lockBodies, settingBody, startBody, startEveryBody, stepBody, stopBody, type Doing, type EveryStop, type LockKind, type PartRow } from './brainWords'

const BRAIN = '/api/advertising/automation/brain', CONTROL = `${BRAIN}/control`, KILL = `${BRAIN}/kill`, decide = (id: string) => `${BRAIN}/requests/${encodeURIComponent(id)}/decide`
interface Asked { approvalId: string; status: string; executeAfter?: string; approve?: { ok: boolean; code?: string; error?: string } }

/** Taken back before it ran, and then refused, so that no question is left behind. */
const drop = async (id: string): Promise<Sent<unknown>> => { const back = await takeBackApproval(id); return back.ok ? send(decide(id), { decision: 'reject', reason: 'Stopped on the page Nexus Brain' }) : back }
export const stopOne = stopWith(drop)

async function ask(path: string, body: object, once: string, row: string): Promise<{ said: RowSaid; stop?: Stop }> {
  const a = await send<Asked>(path, body, once)
  if (!a.ok) return { said: { ok: false, words: a.words } }
  if (a.data.status === 'executed') return { said: { ok: true, words: 'Done' } }
  const o = requested('own', a.data.approvalId, { ok: a.data.approve?.ok ?? false, executeAfter: a.data.executeAfter ?? null, error: a.data.approve?.error, code: a.data.approve?.code })
  // A request that was not approved must not wait for somebody who does not know it.
  if (!o.said.ok) await send(decide(a.data.approvalId), { decision: 'reject', reason: 'Not approved on the page Nexus Brain' })
  return { said: o.said, ...(o.queued[0] ? { stop: { ...o.queued[0], rows: [row] } } : {}) }
}
/** One after the other: two changes of one product stand on each other. A row with several bodies is good only when all of them are. */
async function each<R extends Doing>(rows: readonly R[], bodies: (r: R) => ReadonlyArray<{ path: string; body: object; once: string }>): Promise<Answer> {
  const out: Answer = { rows: {}, queued: [], codes: [] }
  for (const r of rows) for (const b of bodies(r)) { const a = await ask(b.path, b.body, b.once, r.id), had = out.rows[r.id]; if (!had || had.ok) out.rows[r.id] = a.said; if (a.stop) out.queued.push(a.stop) }
  return out
}
export const saveBrainSteps = (rows: readonly PartRow[], to: (r: PartRow) => AdsBrainStep) => each(rows, (r) => [{ path: CONTROL, body: stepBody(r, to(r)), once: `brain-step:${r.id}:${to(r)}` }])
export const stopParts = (rows: readonly PartRow[]) => each(rows, (r) => [{ path: KILL, body: stopBody(r), once: `brain-stop:${r.id}` }])
export const startParts = (rows: readonly PartRow[]) => each(rows, (r) => [{ path: KILL, body: startBody(r), once: `brain-start:${r.id}` }])
/** A stop for every product ends for all of them. */
export const startEvery = (rows: readonly EveryStop[]) => each(rows, (r) => [{ path: KILL, body: startEveryBody(r), once: `brain-start:${r.id}` }])

type Where = Pick<AdsBrainProduct, 'productId' | 'market'>
export interface SettingRow extends Doing { key: string; value: number | boolean }
export const setNumbers = (p: Where, rows: readonly SettingRow[]) => each(rows, (r) => [{ path: CONTROL, body: settingBody(p, r.key, r.value), once: `brain-set:${p.productId}:${p.market}:${r.key}:${String(r.value)}` }])
export interface LockRow extends Doing { op: 'lock' | 'unlock'; kind: LockKind; what: string }
export const setLocks = (p: Where, rows: readonly LockRow[]) => each(rows, (r) => lockBodies(p, r.op, r.kind, r.what).map((body) => ({ path: CONTROL, body, once: `brain-${r.op}:${p.productId}:${p.market}:${String(body.lever)}:${r.kind}:${r.what}` })))
/** One campaign: the Brain sets its bids (AUTO), only looks (WATCH), or leaves it out (OUT). */
export type CampaignStep = 'AUTO' | 'WATCH' | 'OUT'
export interface CampaignRow extends Doing { from: CampaignStep; to: CampaignStep }
export const setCampaigns = (p: Where, rows: readonly CampaignRow[]) => each(rows, (r) => {
  const own = (op: 'exclude' | 'include') => ({ path: CONTROL, body: { op, productId: p.productId, market: p.market, campaignId: r.id, why: 'Set on the page Nexus Brain', approve: true }, once: `brain-${op}:${r.id}` }), bids = (op: 'live' | 'shadow') => ({ path: `${BRAIN}/bid-brain/enrollment`, body: { campaignId: r.id, op, why: 'Set on the page Nexus Brain', approve: true }, once: `brain-campaign:${r.id}:${op}` })
  return r.to === 'OUT' ? [own('exclude')] : r.from === 'OUT' ? [own('include')] : [bids(r.to === 'AUTO' ? 'live' : 'shadow')]
})
/** A product comes to the Brain: every part starts with Watch. */
export const enroll = (rows: ReadonlyArray<Doing & Where>) => each(rows, (r) => [{ path: CONTROL, body: { op: 'enroll', productId: r.productId, market: r.market, why: 'Added on the page Nexus Brain', approve: true }, once: `brain-enroll:${r.id}` }])
/** It leaves the Brain. `give-back`: bids and places go back to what they were before the Brain set them; `shadow`: they stay. */
export const leave = (rows: ReadonlyArray<Doing & Where>, bids: 'give-back' | 'shadow') => each(rows, (r) => [{ path: CONTROL, body: { op: 'leave', productId: r.productId, market: r.market, bids, pauses: 'resume', why: 'Taken away on the page Nexus Brain', approve: true }, once: `brain-leave:${r.id}:${bids}` }])
