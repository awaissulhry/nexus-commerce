/**
 * "Stop the second" (POST /api/advertising/insight/clashes/stop): of campaigns that show the same product in one search one stays, and
 * the others stop there. One press is one request in Approvals that the same person approves: it runs after its seconds, it can be
 * stopped until then, and every part of it stands in the change log.
 *
 *   block  only this exact search is blocked in the ad groups of the others. Only for a wide keyword: a block on its own exact words
 *          would kill the keyword.
 *   low    the keywords of the others get the lowest bid of Ads settings. They stay on, and a person can try them again.
 *
 * Nothing is taken from the page but the choice: the search, the campaigns and the ad groups are read again here. The writes are the
 * tools Claude and the page Negative targeting use, with their own checks (protected words, limits, a campaign Nexus may not write in).
 */
import { z } from 'zod'
import type { AdsClash } from '@nexus/shared/ads-insight'
import prisma from '../../../db.js'
import { decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import { requestApproval } from '../../agents/approval-gate.service.js'
import { callTool, ToolAccessError, type UserPrincipal } from '../../agents/call-tool.js'
import { PLAN_TOOL } from '../../agents/tool-types.js'
import { marketOfClash, readClashes } from './clashes.js'

export const CLASH_MOST = 100
const TITLE = 'Same product, same search: stop the second'
export const STOP_BODY = z.object({ items: z.array(z.object({ id: z.string().min(6).max(400), stay: z.string().min(1).max(64), how: z.enum(['block', 'low']) })).min(1).max(CLASH_MOST) })
export type StopItem = z.infer<typeof STOP_BODY>['items'][number]
export const DROP_BODY = z.object({ approvalId: z.string().min(1).max(64) })

export interface ClashSaid { id: string; ok: boolean; why?: string; /** Changes that go to Amazon. */ changes: number }
interface Request { tool: string; args: Record<string, unknown> }
/** What one answer sends, or why nothing goes. Pure. */
export function requestsFor(c: AdsClash | undefined, item: StopItem): { requests: Request[]; changes: number } | { why: string } {
  if (!c) return { why: 'It is not there any more: these campaigns do not meet in this search now' }
  if (c.clear === 'unknown') return { why: 'No numbers yet: nobody knows which one is better' }
  if (!c.product) return { why: 'Nexus does not know which product these ads show' }
  const running = c.sides.filter((s) => s.runs), others = running.filter((s) => s.campaign.id !== item.stay)
  if (others.length === running.length) return { why: 'The campaign that stays has to run' }
  if (item.how === 'block' && c.match === 'EXACT') return { why: 'This is an exact keyword: a block would kill it. Set the lowest bid instead' }
  const why = `${TITLE} (“${c.word}”)`.slice(0, 300)
  if (item.how === 'low') { const bids = others.flatMap((s) => s.targets).map((targetId) => ({ targetId, stop: true as const })); return { requests: [{ tool: 'bulk-ad-bid-change', args: { bids, why } }], changes: bids.length } }
  const negatives = others.flatMap((s) => s.groups).map((adGroupId) => ({ adGroupId, text: c.word, matchType: 'NEGATIVE_EXACT' as const }))
  return { requests: [{ tool: 'add-negative-targets', args: { negatives, why } }], changes: negatives.length }
}

export type StopAnswer = { http: 200 | 202 | 400; body: { said: ClashSaid[]; changeSetId: string | null; executeAfter: string | null; approve: { ok: boolean; error?: string; code?: string } | null; error?: string } }
export async function stopClashes(items: readonly StopItem[], person: UserPrincipal): Promise<StopAnswer> {
  const markets = [...new Set(items.flatMap((i) => marketOfClash(i.id) ?? []))], now = await readClashes({ markets }), by = new Map(now.clashes.map((c) => [c.id, c])), said: ClashSaid[] = [], going: Request[] = []
  for (const item of items) {
    const plan = requestsFor(by.get(item.id), item)
    if ('why' in plan) { said.push({ id: item.id, ok: false, why: plan.why, changes: 0 }); continue }
    try {
      // Each tool says no before anything is asked: then this search is left out, and the others go.
      const no = (await Promise.all(plan.requests.map((r) => callTool(person, r.tool, r.args)))).find((r) => !r.raw.ok)
      if (no) { said.push({ id: item.id, ok: false, why: no.raw.error ?? 'Nexus said no', changes: 0 }); continue }
    } catch (error) {
      if (!(error instanceof ToolAccessError)) throw error
      said.push({ id: item.id, ok: false, why: error.message, changes: 0 }); continue
    }
    said.push({ id: item.id, ok: true, changes: plan.changes }); going.push(...plan.requests)
  }
  const none = { said, changeSetId: null, executeAfter: null, approve: null }
  if (!going.length) return { http: 400, body: { ...none, error: said.length === 1 ? said[0]!.why ?? 'Nothing can go' : 'Nothing can go: each line says why' } }
  const asked = going.length === 1 ? await requestApproval(going[0]!.tool, going[0]!.args, person) : await requestApproval(PLAN_TOOL, { title: TITLE, steps: going }, person)
  if (asked.ok && asked.mode === 'executed') return { http: 200, body: none }
  if (!asked.ok || asked.mode !== 'queued' || !asked.approvalId) return { http: 400, body: { ...none, said: said.map((s) => ({ ...s, ok: false, why: s.why ?? asked.error ?? 'It was refused' })), error: asked.error ?? 'It was refused' } }
  const out = await decideFleetApproval({ id: asked.approvalId, decision: 'approve', actor: person, reason: TITLE })
  return { http: 202, body: { said, changeSetId: asked.approvalId, executeAfter: out.executeAfter ?? null, approve: { ok: out.ok, ...(out.error ? { error: out.error } : {}), ...(out.code ? { code: out.code } : {}) } } }
}

/** After a stop the request waits for a yes again: nobody asked for a question, so it is closed. Only a request of this page. */
export async function dropClashStop(approvalId: string, person: UserPrincipal): Promise<{ ok: boolean; error?: string }> {
  const own = await prisma.agentApproval.findUnique({ where: { id: approvalId }, select: { toolName: true, args: true } }), args = own?.args as { title?: unknown; why?: unknown } | null | undefined
  if (!own || !(args?.title === TITLE || (typeof args?.why === 'string' && args.why.startsWith(TITLE)))) return { ok: false, error: 'No request of this page waits with this id' }
  const out = await decideFleetApproval({ id: approvalId, decision: 'reject', actor: person, reason: 'Stopped by the person before it ran' })
  return { ok: out.ok, ...(out.error ? { error: out.error } : {}) }
}
