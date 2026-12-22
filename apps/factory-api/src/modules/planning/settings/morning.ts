import { DEFAULT_PLANNING_SETTINGS, USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import type { CommandTools } from '../../../core/command'
import { readSettings, settingsValuesOf } from './store'

/**
 * The plan of every morning, switched on at a site inside another command (a new plant, platform/admin/org createSite; "Fill in the usual
 * things", platform/admin/setup, whose caller has asked planning.settings.manage there and shown the person the site). The run works out
 * what to buy and what to make from the orders; a site without it shows an empty "what to buy" until somebody runs the plan by hand.
 * The same row, history and event as the planning settings page. A site with a time of its own keeps it: false, nothing changed.
 */
export async function morningRunOnInCommand(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<boolean> {
  const { tx, now, context } = tools
  await tx.$queryRaw`SELECT "id" FROM "PlanningSettings" WHERE "id" = ${site.id}::uuid FOR UPDATE`
  const row = await readSettings(tx, site.id)
  const before = row ? settingsValuesOf(row) : null
  if (before && before.scheduledRunTime !== null) return false
  const own = { companyId: site.companyId, siteId: site.id }
  if (row) await tx.planningSettings.update({ where: { id: site.id }, data: { scheduledRunTime: USUAL_RUN_TIME, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  else await tx.planningSettings.create({ data: { id: site.id, ...own, scheduledRunTime: USUAL_RUN_TIME, createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null }, select: { id: true } })
  tools.audit({ recordType: 'PlanningSettings', recordId: site.id, ...own, before, after: { ...(before ?? DEFAULT_PLANNING_SETTINGS), scheduledRunTime: USUAL_RUN_TIME } })
  tools.emit({ type: 'planning.settings_changed', subject: site.id, ...own, payload: { siteId: site.id, created: row === null, changed: ['scheduledRunTime'] } })
  return true
}
