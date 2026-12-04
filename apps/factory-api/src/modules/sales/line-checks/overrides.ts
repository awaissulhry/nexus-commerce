import type { Issue } from '@nexus/factory-domain/core/errors'
import { overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { LineFinding } from './index'

/**
 * owr-s4-ov4a (design/finish-audit-2026-12-03 BLOCKS A21, A41; S2 handed the rows over, lead d3 2026-12-04; the override kit) — the
 * line rules' stops a person passes with a reason, where a quote is sent or an office order is made or amended:
 *   BELOW_MINIMUM                    A21 "Accept small run": below a minimum order quantity whose action is BLOCK (the small-run
 *                                    surcharge, when the rule has one, stays). Who may do the act passes it (orders.manage, quotes.send).
 *   OPTIONS_REFUSED / OPTIONS_MISSING A41 "Use anyway" (a special request): the options break only the style's own rules — picks that
 *                                    do not go together (REQUIRES, EXCLUDES) or the count of a group (TOO_FEW, TOO_MANY); a value not
 *                                    offered, archived, chosen twice or a text that does not fit stays a stop. product.styles.manage.
 * Every other BLOCKS finding stays as today: another customer's private-label style (a wall) never passes. OUTSIDE_RELEASED_SCOPE is
 * a WARNING now (A23: the work order waits for the release instead).
 */
export const LINE_PASSABLE: ReadonlySet<string> = new Set(['BELOW_MINIMUM', 'OPTIONS_REFUSED', 'OPTIONS_MISSING'])

/** The option check's codes (factory-domain product/options CHECK_CODES) a special request may pass: the style's own rules. */
export const OPTION_RULES_PASSABLE: ReadonlySet<string> = new Set(['REQUIRES', 'EXCLUDES', 'TOO_FEW', 'TOO_MANY'])

/** The option check's codes a configurator finding carries (`details.codes`), none when it has none. */
const optionCodesOf = (finding: Pick<LineFinding, 'details'>): string[] => {
  const codes = finding.details.codes
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : []
}

/** A finding as the kit's check: passable by its code (the options: only when every broken rule is one of the style's own). */
export function lineCheckOf(finding: Pick<LineFinding, 'code' | 'message' | 'details'>, mayPass: (code: string) => boolean = () => true): CheckResult {
  const options = finding.code === 'OPTIONS_REFUSED' || finding.code === 'OPTIONS_MISSING'
  const rulesOnly = !options || (optionCodesOf(finding).length > 0 && optionCodesOf(finding).every((code) => OPTION_RULES_PASSABLE.has(code)))
  return { code: finding.code, words: finding.message, overridable: LINE_PASSABLE.has(finding.code) && rulesOnly && mayPass(finding.code) }
}

/**
 * The document's BLOCKS findings as a plan's problems (S2's manual order and amendment plans): a stop nobody passes keeps its path
 * as today (`body/lines`); a passable one not passed is `override/<CODE>` in its words (the act answers the kit's 409: platform/
 * overrides planRefusal); a passed one is dropped — the command passes it after the plan (passPlanOverrides with LINE_PASSABLE).
 */
export function lineProblems(findings: readonly LineFinding[], override: OverrideInput | null | undefined): Issue[] {
  const checks = findings.filter((finding) => finding.severity === 'BLOCKS').map((finding) => lineCheckOf(finding))
  return overrideOutcome(checks, override).refused.map((check) => (check.overridable ? { path: `override/${check.code}`, message: check.words } : { path: 'body/lines', message: check.words }))
}
