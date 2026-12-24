/**
 * Messages › Automatic — the big switch, the rules with their numbers of 30 days, and the runs: what goes out next, what was
 * sent, what was not sent and why. READ ONLY. The engine (planner, runner) is not here.
 */
import type { AutomationMode, AutomationView, RuleKind, RuleScope, RuleView, RunView, SavedTexts } from '@nexus/shared/messages'
import { RULE_KIND_WORDS } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { shownName } from '../thread-rules.js'

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
export function readScope(value: unknown): RuleScope {
  const s = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return { all: s.all === true, types: list(s.types), familyIds: list(s.familyIds), lineIds: list(s.lineIds), productIds: list(s.productIds), never: list(s.never) }
}
const RUN_LIMIT = 50
const RUN_SELECT = {
  id: true, kind: true, orderId: true, threadId: true, state: true, plannedFor: true, reason: true, reasonWords: true, answer: true, answerSize: true, updatedAt: true, orderItemId: true, rule: { select: { name: true } },
  order: { select: { channelOrderId: true, channel: true, marketplace: true, customerName: true, items: { select: { id: true, sku: true, product: { select: { name: true, categoryAttributes: true, variantAttributes: true, parent: { select: { name: true } } } } } } } },
} as const
const STATE_WORDS: Record<RunView['state'], string> = { PLANNED: 'Planned', DRAFT: 'Waits for you', SENT: 'No answer yet', SKIPPED: 'Not asked', REFUSED: 'Refused' }

export async function readAutomation(now = new Date()): Promise<AutomationView> {
  const since = new Date(now.getTime() - 30 * 86_400_000)
  const runs = (states: RunView['state'][], order: 'asc' | 'desc') => prisma.messageRuleRun.findMany({ where: { state: { in: states }, ...(order === 'desc' ? { updatedAt: { gte: since } } : {}) }, orderBy: order === 'asc' ? [{ plannedFor: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }], take: RUN_LIMIT, select: RUN_SELECT })
  const [settings, rules, next, sent, notSent, sentCounts, answered, changed] = await Promise.all([
    prisma.messageSettings.findFirst({ select: { automation: true, pausedAt: true, pausedBy: true, sendYesAt: true } }),
    prisma.messageRule.findMany({ where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    runs(['PLANNED', 'DRAFT'], 'asc'), runs(['SENT'], 'desc'), runs(['SKIPPED', 'REFUSED'], 'desc'),
    prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: { state: 'SENT', updatedAt: { gte: since } }, _count: { _all: true } }),
    prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: { state: 'SENT', updatedAt: { gte: since }, answeredAt: { not: null } }, _count: { _all: true } }),
    prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: { state: 'SENT', updatedAt: { gte: since }, answer: 'OTHER' }, _count: { _all: true } }),
  ])
  const countOf = (rows: { ruleId: string | null; _count: { _all: number } }[], id: string) => rows.find((row) => row.ruleId === id)?._count._all ?? 0
  const view = (run: (typeof next)[number]): RunView => {
    const item = run.order.items.find((i) => i.id === run.orderItemId) ?? run.order.items[0]
    const size = item?.product ? sizeOfVariant(item.product) : null
    const state = run.state as RunView['state']
    return {
      id: run.id, kind: run.kind as RuleKind, rule: run.rule?.name ?? RULE_KIND_WORDS[run.kind as RuleKind] ?? run.kind, orderId: run.orderId, orderNumber: run.order.channelOrderId, threadId: run.threadId, channel: run.order.channel, marketplace: run.order.marketplace,
      buyer: shownName(run.order.customerName) ?? 'Buyer', product: item ? [item.product?.parent?.name ?? item.product?.name ?? item.sku, size].filter(Boolean).join(' · ') : null, state, at: (state === 'PLANNED' || state === 'DRAFT' ? run.plannedFor : run.updatedAt)?.toISOString() ?? null,
      words: state === 'SENT' && run.answer === 'OTHER' ? (run.answerSize ? `Wants ${run.answerSize}` : 'Wants another size') : state === 'SENT' && run.answer === 'RIGHT' ? 'Size is right' : STATE_WORDS[state], reason: run.reasonWords, answer: run.answer as RunView['answer'], answerSize: run.answerSize,
    }
  }
  return {
    state: { mode: (settings?.automation ?? 'OFF') as AutomationMode, pausedAt: settings?.pausedAt?.toISOString() ?? null, pausedBy: settings?.pausedBy ?? null, sendYesAt: settings?.sendYesAt?.toISOString() ?? null },
    rules: rules.map((rule): RuleView => ({
      id: rule.id, kind: rule.kind as RuleKind, name: rule.name, isOn: rule.isOn, mode: rule.mode as RuleView['mode'], channels: rule.channels, markets: rule.markets, startsAt: rule.startsAt as RuleView['startsAt'], delayMinutes: rule.delayMinutes, scope: readScope(rule.scope), twoSizes: rule.twoSizes,
      waitHours: rule.waitHours, onSilence: rule.onSilence as RuleView['onSilence'], skipWhen: rule.skipWhen, sendFrom: rule.sendFrom, sendTo: rule.sendTo, dailyCap: rule.dailyCap, version: rule.version,
      numbers: { sent: countOf(sentCounts, rule.id), answered: countOf(answered, rule.id), changed: rule.kind === 'SIZE_CHECK' ? countOf(changed, rule.id) : null },
    })),
    runs: { next: next.map(view), sent: sent.map(view), notSent: notSent.map(view) },
  }
}

/** The own texts of one rule as they are stored: which level, which target, which languages. */
export async function readRuleTexts(ruleId: string): Promise<{ id: string; level: string; targetId: string; texts: SavedTexts; never: boolean }[] | null> {
  if (!(await prisma.messageRule.findFirst({ where: { id: ruleId, deletedAt: null }, select: { id: true } }))) return null
  const rows = await prisma.messageRuleText.findMany({ where: { ruleId }, orderBy: [{ level: 'asc' }, { targetId: 'asc' }] })
  return rows.map((row) => ({ id: row.id, level: row.level, targetId: row.targetId, texts: (row.texts ?? {}) as SavedTexts, never: row.never }))
}
