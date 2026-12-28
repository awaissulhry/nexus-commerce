/**
 * The notice of a replenishment rule ("Notify operators"): what a rule did by itself reaches the people who may run Replenishment.
 *
 * Until 28 December 2026 a notice was only a line in the server log. Now, after each run of the evaluator:
 *   the bell   one entry a day for each person and rule, with every SKU of that day; it is unread again when a SKU comes to it
 *   the mail   once a day for each rule, and only to a person who switched it on for himself or herself (Settings › My account ›
 *              My alerts, or Rules › Automation). Born off. It goes through the one mail service, so nothing leaves the server
 *              while mails are switched off there (NEXUS_ENABLE_OUTBOUND_EMAILS)
 *
 * A rule in dry run says nothing here: what it would do stands under "Runs". Nothing here changes stock, orders or suggestions.
 */
import prisma from '../../db.js'
import { FEATURES } from '@nexus/shared/permissions'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { sendEmail } from '../email/transport.js'
import { businessPlace, dayAndHour } from '../numbers/period.js'
import { RULE_NOTICE_ALERT } from '../settings/my-alerts.service.js'

export const RULE_NOTICE_TYPE = 'replenishment-rule'
const HREF = '/fulfillment/replenishment/rules'

export interface RuleHit { ruleId: string; sku: string; message: string | null }

/** The notices of one evaluation, as the evaluator's action results say them: only what was really done, never a dry run. Pure. */
export function hitsOf(results: ReadonlyArray<{ ruleId: string; actionResults: ReadonlyArray<{ type: string; ok: boolean; output?: unknown }> }>, context: unknown): RuleHit[] {
  const sku = (context as { product?: { sku?: unknown } } | null)?.product?.sku
  if (typeof sku !== 'string' || !sku) return []
  return results.flatMap((r) => (r.actionResults ?? []).flatMap((a) => {
    const out = a.output as { delivered?: unknown; message?: unknown } | undefined
    return a.type === 'notify' && a.ok && out?.delivered === true ? [{ ruleId: r.ruleId, sku, message: typeof out.message === 'string' ? out.message : null }] : []
  }))
}

/** "3 SKUs: A, B, C" / "12 SKUs: A, B, … and 7 more". Pure. */
export function skuWords(skus: readonly string[], shown = 5): string {
  const head = skus.slice(0, shown).join(', ')
  return `${skus.length} ${skus.length === 1 ? 'SKU' : 'SKUs'}: ${head}${skus.length > shown ? ` and ${skus.length - shown} more` : ''}`
}

/** The people of this business who may run Replenishment. */
async function operators(workspaceId: string) {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId, status: 'active', user: { status: 'active' }, roles: { some: { role: { OR: [{ key: 'OWNER' }, { permissions: { has: FEATURES.replenishmentRun } }] } } } },
    select: { userId: true, user: { select: { email: true } } }, orderBy: { createdAt: 'asc' },
  })
  return rows.map((r) => ({ id: r.userId, email: (r.user.email ?? '').trim() }))
}

const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function linkOf(workspaceId: string): string | null {
  const base = (process.env.NEXUS_WEB_URL ?? '').replace(/\/$/, '')
  return base ? `${base}${process.env.NEXUS_WORKSPACES_ENABLED === '1' ? `/w/${encodeURIComponent(workspaceId)}` : ''}${HREF}` : null
}

export async function sendRuleNotices(hits: readonly RuleHit[], now = new Date()): Promise<{ bell: number; mails: number }> {
  const done = { bell: 0, mails: 0 }
  if (!hits.length) return done
  const workspaceId = workspaceIdForQuery()
  const [people, rules, place] = await Promise.all([
    operators(workspaceId),
    prisma.automationRule.findMany({ where: { id: { in: [...new Set(hits.map((h) => h.ruleId))] }, domain: 'replenishment' }, select: { id: true, name: true } }),
    businessPlace(),
  ])
  if (!people.length) return done
  const wants = new Set((await prisma.notificationPreference.findMany({ where: { userId: { in: people.map((p) => p.id) }, eventType: RULE_NOTICE_ALERT, email: true }, select: { userId: true } })).map((r) => r.userId))
  const { day } = dayAndHour(now, place.timeZone)
  for (const rule of rules) {
    const mine = hits.filter((h) => h.ruleId === rule.id)
    const skus = [...new Set(mine.map((h) => h.sku))]
    // The message a person wrote for the rule; the one Nexus fills in ("Rule: <name>") says only its name again.
    const said = mine.map((h) => h.message?.trim()).find((m) => m && m !== `Rule: ${rule.name}` && m !== `Rule ${rule.id} matched`) ?? null
    const bodyOf = (list: readonly string[]) => `${said ? `${said} ` : ''}${skuWords(list)}`
    const title = `Rule "${rule.name}"`
    // The id says person, rule and day: two runs at the same moment make one entry, and one mail.
    const idOf = (userId: string) => `rule-notice:${rule.id}:${day}:${userId}`
    const made = new Set((await prisma.notification.createManyAndReturn({
      data: people.map((p) => ({ id: idOf(p.id), userId: p.id, type: RULE_NOTICE_TYPE, severity: 'info', title, body: bodyOf(skus), entityType: 'AutomationRule', entityId: rule.id, href: HREF, meta: { day, skus } })),
      skipDuplicates: true, select: { id: true },
    })).map((r) => r.id))
    done.bell += made.size
    for (const row of await prisma.notification.findMany({ where: { id: { in: people.map((p) => idOf(p.id)).filter((id) => !made.has(id)) } }, select: { id: true, meta: true } })) {
      const had = (row.meta as { skus?: unknown } | null)?.skus
      const before = Array.isArray(had) ? had.map(String) : []
      const all = [...new Set([...before, ...skus])]
      if (all.length === before.length) continue
      await prisma.notification.update({ where: { id: row.id }, data: { body: bodyOf(all), meta: { day, skus: all }, readAt: null } })
      done.bell++
    }
    const link = linkOf(workspaceId)
    for (const p of people) {
      if (!made.has(idOf(p.id)) || !wants.has(p.id) || !p.email) continue
      const foot = 'You get this mail once a day for each rule, because you switched it on. Switch it off in Nexus: My account, My alerts.'
      // One message each: nobody sees another person's address. The bell has the notice also when the mail service says no.
      const sent = await sendEmail({
        to: p.email, subject: title.slice(0, 180), tag: 'replenishment-rule', idempotencyKey: idOf(p.id),
        text: `${title}\n\n${bodyOf(skus)}${link ? `\n\n${link}` : ''}\n\n${foot}`,
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere;max-width:520px;margin:0 auto;padding:24px"><h1 style="font-size:18px;margin:0 0 12px">${safe(title)}</h1><p>${safe(bodyOf(skus))}</p>${link ? `<p><a href="${safe(link)}">Open the rules</a></p>` : ''}<p style="font-size:12px;color:#475569">${safe(foot)}</p></div>`,
      }).catch((error) => ({ ok: false, dryRun: false, error: String(error) }))
      if (sent.ok && !sent.dryRun) done.mails++
      else if (!sent.ok) logger.warn('[rule-notice] a mail did not leave', { ruleId: rule.id, error: String(sent.error ?? '').slice(0, 200) })
    }
  }
  return done
}
