/**
 * A yes to ideas of Nexus (POST /advertising/today/ideas). An idea has no row of its own: it is counted new at each read, so its
 * change comes with the press, goes through the same code as before (applyRecommendation: the limits, the reasons and the change log
 * of every other change), and the idea is then put aside until the numbers show what the change did.
 */
import { z } from 'zod'
import prisma from '../../../db.js'
import { changedWords, type Changed } from '../yes-shown.js'
import { applyRecommendation } from '../ads-recommendations.service.js'
import { settleRecommendations } from '../ads-recommendation-mutes.service.js'
import { inPersonsWindow, stopFields, type QueuedWrite } from '../person-window.js'
import type { StopWindow } from '../stop-window.js'

export const IDEAS_BODY = z.object({
  ideas: z.array(z.object({ id: z.string().min(3).max(300), label: z.string().max(300).optional(), kind: z.enum(['bid', 'budget', 'harvest-negative', 'harvest-graduate', 'retail-pause']), payload: z.record(z.string(), z.unknown()), /** The bid or the budget that stood on the page, and the new one, in cents. */ shown: z.object({ now: z.number(), next: z.number().nullish() }).optional() })).min(1).max(200),
})
export type IdeaYes = z.infer<typeof IDEAS_BODY>['ideas'][number]
export interface IdeaAnswer { id: string; ok: boolean; error?: string; /** It is another value now than the page showed: nothing was sent. */ changed?: Changed; queued?: QueuedWrite[]; stopUntil?: string | null }

/** The first reason in what the parts of Nexus answer: they name it in more than one way. Pure. */
export function refusedWhy(result: unknown): string | null {
  const o = (result ?? {}) as Record<string, unknown>
  // A block says for each word what came of it, and names apart the words that sold and stay.
  for (const k of ['notSentReasons', 'errors', 'refusals', 'negativeOutcomes', 'protectedTerms']) {
    const first = Array.isArray(o[k]) ? (o[k] as unknown[]).find((x) => (x as { outcome?: string } | null)?.outcome !== 'acted') : null, said = typeof first === 'string' ? first : (first as { error?: string; reason?: string; why?: string; refusal?: { reason?: string } } | null | undefined)
    const why = typeof said === 'string' ? said : said?.refusal?.reason ?? said?.error ?? said?.reason ?? said?.why
    if (why) return why
  }
  return typeof o.error === 'string' ? o.error : null
}
/** Did anything of it go? Each part counts what it wrote under a name of its own. Pure. */
export function wentAny(result: unknown): boolean {
  const wrote = Object.entries((result ?? {}) as Record<string, unknown>).filter(([k]) => /^(applied|paused|lifted)$|(Added|Graduated)$/.test(k)).map(([, v]) => (typeof v === 'number' ? v : Array.isArray(v) ? v.length : 0))
  return wrote.some((n) => n > 0)
}

/**
 * An idea sets a fixed value: "0.35 → 0.42" said yes to while it stands at 1.50 would be a cut nobody asked for. And it is counted anew at
 * each read under the same id, so the new value it carries has to be the one that stood on the page. Null: it is as the page showed.
 */
async function movedSince(idea: IdeaYes): Promise<Changed | null> {
  const first = (Array.isArray(idea.payload.changes) ? idea.payload.changes[0] : null) as { targetId?: string; campaignId?: string; proposedBidCents?: number; proposedBudgetCents?: number } | null, saw = idea.shown?.now
  if (saw == null || !first) return null
  const bid = idea.kind === 'bid' && first.targetId ? await prisma.adTarget.findUnique({ where: { id: first.targetId }, select: { bidCents: true } }) : null, budget = idea.kind === 'budget' && first.campaignId ? await prisma.campaign.findUnique({ where: { id: first.campaignId }, select: { dailyBudget: true } }) : null
  const now = bid ? bid.bidCents : budget?.dailyBudget != null ? Math.round(Number(budget.dailyBudget) * 100) : null, next = Math.round(Number(first.proposedBidCents ?? first.proposedBudgetCents))
  const same = now === Math.round(saw) && (idea.shown?.next == null || Math.round(idea.shown.next) === next)
  return now == null || same || now === next || !Number.isFinite(next) ? null : { unit: bid ? 'bid' : 'budget', now, next, stamp: '' }
}

export async function yesToIdeas(ideas: readonly IdeaYes[], asked: { stopWindow?: StopWindow }, userId: string | undefined): Promise<IdeaAnswer[]> {
  const out: IdeaAnswer[] = []
  for (const idea of ideas) {
    try {
      const changed = await movedSince(idea)
      if (changed) { out.push({ id: `idea:${idea.id}`, ok: false, changed, error: changedWords(changed, null, false) }); continue }
      const { result, queued } = await inPersonsWindow(asked, () => applyRecommendation({ kind: idea.kind, payload: idea.payload, userId }))
      const went = queued.length > 0 || wentAny(result.result), why = went ? null : refusedWhy(result.result) ?? 'Nothing had to change: it is so already, or the limits hold it'
      out.push({ id: `idea:${idea.id}`, ok: !why, ...(why ? { error: why } : {}), ...stopFields(queued) })
    } catch (e) { out.push({ id: `idea:${idea.id}`, ok: false, error: e instanceof Error ? e.message : String(e) }) }
  }
  const good = ideas.filter((i) => out.find((o) => o.id === `idea:${i.id}`)?.ok)
  if (good.length) await settleRecommendations(good.map((i) => i.id), `yes:${userId ?? 'user:unknown'}`, new Map(good.flatMap((i) => (i.label ? [[i.id, i.label] as const] : []))))
  return out
}
