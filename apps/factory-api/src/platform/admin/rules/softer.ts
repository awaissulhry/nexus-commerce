import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { COMPANIES_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import type { RuleId } from '@nexus/factory-domain/org/rules'
import { followsGroup, ruleOfNews, RULE_TABLES, softerRules, type RuleTable, type SofterNews } from '@nexus/factory-domain/org/softer'
import type { CommandTx } from '../../../core/command'
import { liveAssignment } from '../../auth/roles/access'
import type { Draft, FanOutRule, RuleContext } from '../../notifications/fan-out'

/**
 * A rule of law, of safety or of money got softer: ONE line on the Owner's bell, whichever page it was changed on. Each part writes its change
 * into the history (before and after) with the event below, in one command; this reads that line and asks the domain (org/softer) what got
 * softer. So no part has to tell it, and a new way to change such a rule is heard too. The line says what is let through now, never an amount.
 *
 * Told: who holds the ready-made Owner role and reaches the company, for a rule for every company one that follows it (an own rule of a company
 * is not touched); for a rule about money only who sees that money; never who did it.
 */
const EVENTS = [
  'sales_settings.changed',
  'return_policy.changed',
  'payables_settings.changed',
  'purchasing_settings.leather_tolerance_changed',
  'write_off_tolerance.changed',
  'costing_settings.changed',
  'inventory.rules_changed',
  'quality.rules_changed',
  'quality.settings_changed',
  'quality.release_rule_changed',
  'quality.hold_rule_changed',
  'people_settings.privacy_changed',
  'production.floor_rules_changed',
  'plant_settings.changed',
] as const

/** The card of who may do what sends these beside `quality.rules_changed`, for the pages that wait for them: that one rings, once. */
const BESIDE: ReadonlySet<string> = new Set(['quality.release_rule_changed', 'quality.hold_rule_changed'])
const CARD_EVENT = 'quality.rules_changed'

/** A rule about money is told to who sees that money. */
const MONEY: Partial<Record<RuleId, Permission>> = { quoteMargin: 'money.margin', costKeeper: 'money.cost', adjustYes: 'money.cost', smallRest: 'money.price' }

const isTable = (value: string): value is RuleTable => (RULE_TABLES as readonly string[]).includes(value)

/** A row of one of these tables as it is now; the one for every company has the tenant's own id. */
async function rowOf(tx: CommandTx, table: RuleTable, id: string): Promise<unknown> {
  // The name is one of RULE_TABLES, never a word from outside.
  const rows = await tx.$queryRawUnsafe<{ row: unknown }[]>(`SELECT to_jsonb(r) AS row FROM "${table}" r WHERE r.id = $1::uuid`, id)
  return rows[0]?.row ?? null
}

/** Where a change holds: its company, or for a rule for every company all of them, the oldest first, each with its own row in the same table (null: none). */
async function placeOf(context: RuleContext, change: { readonly recordType: string; readonly companyId: string | null; readonly siteId: string | null }): Promise<{ readonly companies: readonly { readonly id: string; readonly own: unknown }[]; readonly label: string } | null> {
  if (change.companyId === null) {
    const tenant = await context.tx.tenant.findUnique({ where: { id: context.tenantId }, select: { name: true } })
    const active = (await context.tx.company.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })).map((company) => company.id)
    if (!tenant || active.length === 0 || !isTable(change.recordType)) return null
    // A company's own row has its id. The name is one of RULE_TABLES, never a word from outside.
    const own = new Map((await context.tx.$queryRawUnsafe<{ id: string; row: unknown }[]>(`SELECT r.id::text AS id, to_jsonb(r) AS row FROM "${change.recordType}" r WHERE r.id = ANY($1::uuid[])`, active)).map((row) => [row.id, row.row]))
    return { companies: active.map((id) => ({ id, own: own.get(id) ?? null })), label: tenant.name }
  }
  const company = await context.tx.company.findUnique({ where: { id: change.companyId }, select: { id: true, tradeName: true, legalName: true } })
  const site = change.siteId ? await context.tx.site.findUnique({ where: { id: change.siteId }, select: { name: true } }) : null
  return company ? { companies: [{ id: company.id, own: null }], label: site?.name ?? (company.tradeName?.trim() || company.legalName) } : null
}

export const SOFTER_RULE_NOTICES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'rules.softer',
    events: EVENTS,
    async drafts(context: RuleContext): Promise<Draft[]> {
      const { event, tx } = context
      if (!event) return []
      if (BESIDE.has(event.type) && (await tx.outboxEvent.findFirst({ where: { type: CARD_EVENT, subject: event.subject, correlationId: event.correlationId }, select: { id: true } }))) return []
      const lines = await tx.auditLog.findMany({
        where: { recordType: { in: [...RULE_TABLES] }, recordId: event.subject, requestId: event.correlationId },
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        take: 5,
        select: { recordType: true, recordId: true, companyId: true, siteId: true, actorId: true, before: true, after: true },
      })
      const found: SofterNews[] = []
      for (const line of lines) {
        if (!isTable(line.recordType)) continue
        const group = line.recordId === context.tenantId || line.siteId !== null ? null : await rowOf(tx, line.recordType, context.tenantId)
        found.push(...softerRules(line, group, await rowOf(tx, line.recordType, line.recordId)))
      }
      const softer = [...new Set(found)]
      const place = softer.length > 0 ? await placeOf(context, lines[0]!) : null
      if (place === null) return []
      const table = lines[0]!.recordType
      const owners = await tx.roleAssignment.findMany({ where: { ...liveAssignment(context.now), role: { audience: 'OFFICE', system: true, key: OWNER_TEMPLATE } }, select: { userId: true }, orderBy: { userId: 'asc' } })
      const drafts: Draft[] = []
      for (const userId of new Set(owners.map((row) => row.userId))) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW)) continue
        const reached = place.companies.filter(({ id }) => can(reader.actor, COMPANIES_VIEW, { companyId: id }))
        // The company this change is told on: one they reach, whose rule it is, and for a rule about money one whose money they see.
        const companyOf = (news: SofterNews): string | undefined => {
          const money = MONEY[ruleOfNews(news)]
          const follow = place.companies.filter(({ own }) => followsGroup(news, table, own))
          return reached.find((company) => (follow.length === 0 || follow.includes(company)) && (money === undefined || can(reader.actor, money, { companyId: company.id })))?.id
        }
        const seen = softer.filter((news) => companyOf(news) !== undefined)
        if (seen.length === 0) continue
        const companyId = companyOf(seen[0]!)!
        const actorId = lines[0]!.actorId
        drafts.push({
          userId,
          category: 'ALERT',
          record: { type: 'Company', id: companyId, label: place.label },
          companyId,
          anchor: seen.length === 1 ? `rule:${ruleOfNews(seen[0]!)}` : 'rule:changed',
          messageKey: (seen.length === 1 ? `notifications.rules.softer.${seen[0]}` : 'notifications.rules.softerMany') as MessageKey,
          params: { actorId, ...(seen.length === 1 ? {} : { count: seen.length }) },
          actorId,
        })
      }
      return drafts
    },
  },
])
