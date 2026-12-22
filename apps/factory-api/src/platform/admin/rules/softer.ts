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
 * Told: who holds the ready-made Owner role and reaches the company; for a rule about money only who sees that money; never who did it.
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

/** Where a change holds: its own company, or for the row of every company each company in use, with that company's own row of the same table. */
interface Place {
  readonly companyId: string
  readonly own: unknown
}
async function placesOf(context: RuleContext, change: { readonly recordType: RuleTable; readonly companyId: string | null; readonly siteId: string | null }): Promise<{ readonly label: string; readonly places: readonly Place[] } | null> {
  const { tx } = context
  if (change.companyId === null) {
    const tenant = await tx.tenant.findUnique({ where: { id: context.tenantId }, select: { name: true } })
    const companies = await tx.company.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
    if (!tenant || companies.length === 0) return null
    const places: Place[] = []
    for (const { id } of companies) places.push({ companyId: id, own: await rowOf(tx, change.recordType, id) })
    return { label: tenant.name, places }
  }
  const company = await tx.company.findUnique({ where: { id: change.companyId }, select: { id: true, tradeName: true, legalName: true } })
  const site = change.siteId ? await tx.site.findUnique({ where: { id: change.siteId }, select: { name: true } }) : null
  return company ? { label: site?.name ?? (company.tradeName?.trim() || company.legalName), places: [{ companyId: company.id, own: null }] } : null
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
      const told = lines[0]
      const place = softer.length > 0 && told && isTable(told.recordType) ? await placesOf(context, { ...told, recordType: told.recordType }) : null
      if (!told || place === null) return []
      const owners = await tx.roleAssignment.findMany({ where: { ...liveAssignment(context.now), role: { audience: 'OFFICE', system: true, key: OWNER_TEMPLATE } }, select: { userId: true }, orderBy: { userId: 'asc' } })
      const drafts: Draft[] = []
      for (const userId of new Set(owners.map((row) => row.userId))) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW)) continue
        // An answer for every company is news to the Owner of each company it holds for, also of the second or the third alone.
        const mine = place.places.filter(({ companyId }) => can(reader.actor, COMPANIES_VIEW, { companyId }))
        const reaches = (news: SofterNews): string | undefined => {
          const money = MONEY[ruleOfNews(news)]
          return mine.find(({ companyId, own }) => followsGroup(news, own) && (money === undefined || can(reader.actor, money, { companyId })))?.companyId
        }
        const seen = softer.filter((news) => reaches(news) !== undefined)
        if (seen.length === 0) continue
        const companyId = reaches(seen[0]!)!
        const actorId = told.actorId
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
