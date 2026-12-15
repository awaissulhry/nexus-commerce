/**
 * FBA v3 FB-17 — may Auto act with money right now? One small module (no service imports) so the runner can ask it again
 * just before Amazon's final confirms, and the Auto chain before each step (plan.md "Safety (binding)").
 *
 * Auto acts only when ALL hold: the server switch NEXUS_ENABLE_FBA_AUTO_LEVEL=1, no emergency stop / kill switch
 * (BrandSettings.fbaAutoKill), the business level AUTO (AutomationSwitch 'fba-send'), and — for a rule — the rule's
 * level AUTO. Anything unknown is a no.
 */
import prisma from '../../db.js'
import { engineEnv, engineMode } from '../automation/engine-switch.service.js'
import { fbaAutoLevelEnabled, isFbaAutoLevel, type FbaAutoLevel, FBA_AUTO_LEVEL_FLAG } from './common.js'

export interface FbaAutoGate { ok: boolean; words: string }

export async function fbaBusinessLevel(): Promise<FbaAutoLevel> {
  const env = await engineEnv('fba-send')
  const { mode } = await engineMode('fba-send', env.ceiling)
  return isFbaAutoLevel(mode) ? mode : 'OFF'
}

/** The gate for the business (and a rule, when named). `businessLevel` is injectable for tests. */
export async function fbaAutoGate(ruleId: string | null, businessLevel: () => Promise<FbaAutoLevel> = fbaBusinessLevel): Promise<FbaAutoGate> {
  if (!fbaAutoLevelEnabled()) return { ok: false, words: `Auto within limits is off on this server (${FBA_AUTO_LEVEL_FLAG} is not 1)` }
  const settings = await prisma.brandSettings.findFirst({ select: { fbaAutoKill: true } })
  if (settings?.fbaAutoKill) return { ok: false, words: 'Emergency stop: every FBA automation is stopped' }
  const level = await businessLevel()
  if (level !== 'AUTO') return { ok: false, words: `The business level is ${level}, not Auto within limits` }
  if (ruleId) {
    const rule = await prisma.fbaAutomationRule.findFirst({ where: { id: ruleId, deletedAt: null }, select: { level: true } })
    if (!rule) return { ok: false, words: 'The rule is gone' }
    if (rule.level !== 'AUTO') return { ok: false, words: `The rule's level is ${rule.level}, not Auto within limits` }
  }
  return { ok: true, words: 'Auto within limits' }
}
