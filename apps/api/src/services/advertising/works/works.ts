/**
 * The page What works.
 *   worksNow  what the judge found of the changes Nexus made alone (ads-auto-undo.service.ts), as lessons, and the ones that made it worse
 *   worksBack a person puts back changes that made it worse: the judge's own check and write, one by one. Only a value that nobody
 *             touched since goes back; the answer says for each why not. `look`: the check only. An old value past a limit of the person goes
 *             only with their yes to it (`yes`), and the look says which ones those are.
 */
import type { AdsWorkBack, AdsWorks, AdsWorkWorse } from '@nexus/shared/ads-works'
import prisma from '../../../db.js'
import { VERDICT_WORDS, planJudgedUndo, runJudgedUndo } from '../ads-auto-undo.service.js'
import { engineForActor, engineLabel } from '../ads-engine-actors.js'
import { asksFirst, type OldValue } from '../undo-own-limits.js'
import { helpOf } from '../today/kinds.js'
import { leverOf, lessonsOf, type Case } from './pure.js'

/** "rule “Down when dear”" is the judge's word for its maker; a page wants the name. */
const nameOf = (label: string | null, or: string): string => label?.replace(/^rule "(.*)"$/, '$1') || or
const DAY = 86_400_000, MOST = 20_000, SHOWN = 100
const acos = (v: unknown): number | null => (typeof v === 'number' ? Math.round(v * 1000) / 10 : null), ruleId = (actor: string): string | null => /^automation:(?:rule-)?([a-z0-9]{20,})$/i.exec(actor)?.[1] ?? null
interface Window { window?: { entity?: { before?: { acos?: unknown }; after?: { acos?: unknown } } | null } | null }

export async function worksNow(q: { days: number; markets?: readonly string[] | null }, now = new Date()): Promise<AdsWorks> {
  const rows = await prisma.adsAutoUndoJudgement.findMany({
    where: { final: true, verdict: { not: 'superseded' }, judgedAt: { gte: new Date(now.getTime() - q.days * DAY) }, ...(q.markets ? { marketplace: { in: [...q.markets] } } : {}) }, orderBy: { changedAt: 'desc' }, take: MOST,
    select: { id: true, actor: true, origin: true, originLabel: true, entityType: true, entityId: true, entityLabel: true, marketplace: true, lever: true, direction: true, fromValue: true, toValue: true, changedAt: true, verdict: true, outcome: true, action: true },
  })
  const cases: Case[] = rows.flatMap((r): Case[] => {
    const lever = leverOf(r.lever), help = helpOf(r), engine = engineForActor(r.actor)
    return lever && help ? [{ lever, help, up: r.direction === 'raise', market: r.marketplace, maker: r.origin === 'rule' ? { kind: 'rule', id: ruleId(r.actor), name: nameOf(r.originLabel, 'A rule') } : r.origin === 'claude-rule' ? { kind: 'claude', id: null, name: 'Claude' } : { kind: 'engine', id: engine, name: engine ? engineLabel(engine) : nameOf(r.originLabel, 'Nexus') } }] : []
  })
  const bad = rows.filter((r) => r.verdict === 'worse' && r.action !== 'undone' && leverOf(r.lever)).slice(0, SHOWN), of = (type: string) => bad.filter((r) => r.entityType === type).map((r) => r.entityId)
  const [evidence, targets, groups, campaigns, places] = await Promise.all([
    prisma.adsAutoUndoJudgement.findMany({ where: { id: { in: bad.map((r) => r.id) } }, select: { id: true, evidence: true } }), prisma.adTarget.findMany({ where: { id: { in: of('AD_TARGET') } }, select: { id: true, expressionValue: true, adGroup: { select: { campaign: { select: { id: true, name: true } } } } } }),
    prisma.adGroup.findMany({ where: { id: { in: of('AD_GROUP') } }, select: { id: true, name: true, campaign: { select: { id: true, name: true } } } }), prisma.campaign.findMany({ where: { id: { in: of('CAMPAIGN') } }, select: { id: true, name: true } }), prisma.marketplace.findMany({ where: { channel: 'AMAZON' }, select: { code: true, currency: true } }),
  ])
  const at = new Map<string, { name: string; campaign: { id: string; name: string } }>([...targets.map((t) => [t.id, { name: t.expressionValue, campaign: t.adGroup.campaign }] as const), ...groups.map((g) => [g.id, { name: g.name, campaign: g.campaign }] as const), ...campaigns.map((c) => [c.id, { name: c.name, campaign: c }] as const)]), why = new Map(evidence.map((e) => [e.id, (e.evidence as Window | null)?.window?.entity]))
  return {
    days: q.days, at: now.toISOString(), ...lessonsOf(cases),
    worse: bad.map((r): AdsWorkWorse => { const x = at.get(r.entityId), w = why.get(r.id); return { id: r.id, name: x?.name ?? r.entityLabel ?? 'Not there any more', campaign: x?.campaign ?? null, market: r.marketplace, currency: places.find((p) => p.code === r.marketplace)?.currency ?? null, lever: leverOf(r.lever)!, from: r.fromValue, to: r.toValue, at: r.changedAt.toISOString(), maker: r.origin === 'claude-rule' ? 'Claude' : nameOf(r.originLabel, 'Nexus'), acosWas: acos(w?.before?.acos), acosIs: acos(w?.after?.acos) } }),
  }
}

/** The judge's refusal without the words of its own request. */
const plain = (why: string): string => { const t = why.replace(/^(Not queued|Not undone): /, '').replace(/ — a superseded change is never undone\.?$/, '.').replace(/\(automation-detail [^)]*\)/g, '').trim(); return t.charAt(0).toUpperCase() + t.slice(1) }
export async function worksBack(ids: readonly string[], look: boolean, actor: `user:${string}`, key: string, yes = false): Promise<{ lines: AdsWorkBack[] }> {
  const lines: AdsWorkBack[] = []
  for (const id of new Set(ids)) {
    const p = await planJudgedUndo(id)
    if ('error' in p) { lines.push({ id, ok: false, from: null, to: null, raises: null, error: plain(p.error), actionLogId: null }); continue }
    const { restore, raises } = p.plan, line = { id, from: restore.fromValue, to: restore.toValue, raises: raises[0] ?? null }
    if (look) {
      const old = p.plan.intent.changes.flatMap((c): OldValue[] => (c.valueCents == null || c.field === 'placementBidding' ? [] : [{ entityType: restore.entityType, entityId: restore.entityId, field: c.field as OldValue['field'], cents: c.valueCents }])), past = await asksFirst(old, actor)
      lines.push({ ...line, ...(past ? { over: past.limits.map((l) => l.reason) } : {}), ok: true, error: null, actionLogId: null }); continue
    }
    const r = await runJudgedUndo(id, { actor, reason: `A person put it back: the judge found it ${VERDICT_WORDS.worse}`, manual: true, changeSetId: `works:${key}`, ownLimits: yes ? 'yes' : 'ask' }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
    lines.push('error' in r ? { ...line, ok: false, error: plain(r.error), actionLogId: null } : { ...line, ok: true, error: null, actionLogId: r.actionLogId })
  }
  return { lines }
}
