import type { Issue } from '@nexus/factory-domain/core/errors'
import { NOT_STARTED_PASSABLE, type NotStartedCode } from '@nexus/factory-domain/sales/mtm/rules' // owr-s4-ov6a (A32)
import { overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { LineFinding } from './index'
import { findingSaid, type SaidFinding } from './said'

/**
 * owr-s4-ov4a (design/finish-audit-2026-12-03 BLOCKS A21, A41; S2 handed the rows over, lead d3 2026-12-04; the override kit) — the
 * line rules' stops a person passes with a reason, where a quote is sent or an office order is made or amended:
 *   BELOW_MINIMUM                    A21 "Accept small run": below a minimum order quantity whose action is BLOCK (the small-run
 *                                    surcharge, when the rule has one, stays). Who may do the act passes it (orders.manage, quotes.send).
 *   OPTIONS_REFUSED / OPTIONS_MISSING A41 "Use anyway" (a special request): the options break only the style's own rules — picks that
 *                                    do not go together (REQUIRES, EXCLUDES) or the count of a group (TOO_FEW, TOO_MANY); a value not
 *                                    offered, archived, chosen twice or a text that does not fit stays a stop. product.styles.manage.
 *   MTM_NOT_STARTED                  owr-s4-ov6a A32: a made-to-measure unit whose style is not flagged or whose template's rules are off
 *                                    (GATE-MTM) — at the quote's send, for product.mtm.switch.
 *   MTM_OUTSIDE_RANGE                owr-s4-ov6a A33: outside the certified range of the basic model — at the send, for
 *                                    compliance.gates.override (the reason and who passed it: the audit's `overridden`, the risk recorded).
 *   PRICE_TO_FOLLOW                  owr-s4-ov4c A19: an office order line no price list prices, saved with its price to follow (0,
 *                                    marked; orders/pricing.ts newLineDraft) — who may make or amend the order passes it.
 * Every other BLOCKS finding stays as today: another customer's private-label style (a wall) never passes. OUTSIDE_RELEASED_SCOPE is
 * a WARNING now (A23: the work order waits for the release instead).
 */
export const LINE_PASSABLE: ReadonlySet<string> = new Set(['BELOW_MINIMUM', 'OPTIONS_REFUSED', 'OPTIONS_MISSING', 'MTM_NOT_STARTED', 'MTM_OUTSIDE_RANGE', 'PRICE_TO_FOLLOW' /* owr-s4-ov4c */])

/** The option check's codes (factory-domain product/options CHECK_CODES) a special request may pass: the style's own rules. */
export const OPTION_RULES_PASSABLE: ReadonlySet<string> = new Set(['REQUIRES', 'EXCLUDES', 'TOO_FEW', 'TOO_MANY'])

/** The option check's codes a configurator finding carries (`details.codes`), none when it has none. */
const optionCodesOf = (finding: Pick<LineFinding, 'details'>): string[] => {
  const codes = finding.details.codes
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : []
}

/** A finding as the kit's check: passable by its code (the options: only when every broken rule is one of the style's own). */
export function lineCheckOf(finding: SaidFinding, mayPass: (code: string) => boolean = () => true): CheckResult {
  const options = finding.code === 'OPTIONS_REFUSED' || finding.code === 'OPTIONS_MISSING'
  const rulesOnly = !options || (optionCodesOf(finding).length > 0 && optionCodesOf(finding).every((code) => OPTION_RULES_PASSABLE.has(code)))
  // owr-s4-ov6a (A32): a made-to-measure unit not started passes only for its style's flag or GATE-MTM off (NOT_STARTED_PASSABLE).
  const startable = finding.code !== 'MTM_NOT_STARTED' || NOT_STARTED_PASSABLE.has(finding.details.notStarted as NotStartedCode)
  const said = findingSaid(finding)
  return { code: finding.code, words: finding.message, ...(said ? { said } : {}), overridable: LINE_PASSABLE.has(finding.code) && rulesOnly && startable && mayPass(finding.code) }
}

/**
 * The document's BLOCKS findings as a plan's problems (S2's manual order and amendment plans): a stop nobody passes keeps its path
 * as today (`body/lines`); a passable one not passed is `override/<CODE>` in its words (the act answers the kit's 409: platform/
 * overrides planRefusal); a passed one is dropped — the command passes it after the plan (passPlanOverrides with LINE_PASSABLE).
 */
export function lineProblems(findings: readonly LineFinding[], override: OverrideInput | null | undefined): Issue[] {
  // owr-s4-ov6a: an office order's made-to-measure stops stay as they are (they are passed on the quote: A32, A33).
  const checks = findings.filter((finding) => finding.severity === 'BLOCKS').map((finding) => lineCheckOf(finding, (code) => !code.startsWith('MTM_')))
  return overrideOutcome(checks, override).refused.map((check) => (check.overridable ? { path: `override/${check.code}`, message: check.words, ...(check.said ? { words: check.said } : {}) } : { path: 'body/lines', message: check.words }))
}
