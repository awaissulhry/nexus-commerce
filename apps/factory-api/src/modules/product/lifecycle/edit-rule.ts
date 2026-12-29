import { withSaid } from '@nexus/factory-domain/product/release/said'
import type { FactoryClient } from '@nexus/factory-db'
import { ConflictError, NotFoundError, type Issue, saidOf } from '@nexus/factory-domain/core/errors'
import {
  editRefusal,
  editRuleFor,
  editRuleTable,
  type EditFacts,
  type EditKind,
  type EditRefusal,
  type EditRule,
  type EditRuleRow,
  type LifecycleRefusal,
  type RuleSource,
  type StyleLifecycle,
} from '@nexus/factory-domain/product/lifecycle/rules'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { EDIT_RULE_OVERRIDABLE } from '@nexus/factory-domain/product/lifecycle/rules'
import { PRODUCT_STYLES_EDIT_RULE_OVERRIDE } from '@nexus/factory-domain/product/styles/permissions'
import type { CommandTx } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { assertMayWrite } from '../materials/store'
// B-W2b-226: the change order that holds the style's draft (frozen while it waits for approval or is approved).
import { draftHolderOf } from '../changes/held'

/**
 * THE edit rule of a style (B-W2b-221; PRD-182; factory-domain product/lifecycle/rules): every product write asks it with
 * the kind of write, inside its command, after the style row is locked (W1's lockStyle / lockStyleRow, or command()'s record
 * guard on the Style), so a move of the style and the write take turns:
 *
 *   await requireEditRule(tx, styleId, 'SPEC')     // a 409 `refusal/<CODE>` in words, or nothing
 *
 * Callers (each a one-line forced edit in a W1 file, named in the step's notes): styles/styles.ts (update: DETAILS or SPEC by
 * the fields changed; garment numbering: SPEC), styles/colourways.ts (SPEC), styles/revisions.ts (a new revision:
 * NEW_REVISION), bom/revisions.ts (copy into a new draft: NEW_REVISION; release: RELEASE), bom/store.ts, routing/store.ts and
 * pieces/store.ts lockDraft (DRAFT), and this step's types/ (a style's type: SPEC). Later writes of a style (texts, pictures,
 * pattern files, GTINs, options: B-W2b-227, -236, -211's API) call it the same way.
 *
 * The rule: the ProductSettings row of the style's company, then the tenant-wide row (id = the tenant), then the default.
 */

export class EditRefusedError extends ConflictError {
  override name = 'EditRefusedError'
  override readonly issues: readonly Issue[]
  constructor(readonly refusal: EditRefusal | LifecycleRefusal) {
    super(refusal.message, saidOf(refusal).words?.it)
    this.issues = [{ path: `refusal/${refusal.code}`, ...saidOf(refusal) }]
  }
}

export const refuse = (refusal: EditRefusal | LifecycleRefusal): never => {
  throw new EditRefusedError(refusal)
}

type Reader = Pick<CommandTx, 'style' | 'styleRevision' | 'productSettings' | 'changeOrder'> | FactoryClient

const RULE_COLUMNS = {
  editRuleConcept: true,
  editRuleDevelopment: true,
  editRuleSampling: true,
  editRuleApproved: true,
  editRuleInProduction: true,
  editRulePhaseOut: true,
  editRuleDiscontinued: true,
} as const

/** The company's and the tenant-wide ProductSettings rows (edit rules only); null where none. */
export async function ruleRows(db: Reader, tenantId: string, companyId: string | null): Promise<{ company: EditRuleRow | null; tenant: EditRuleRow | null }> {
  const company = companyId === null ? null : await db.productSettings.findUnique({ where: { id: companyId }, select: RULE_COLUMNS })
  const tenant = await db.productSettings.findUnique({ where: { id: tenantId }, select: RULE_COLUMNS })
  return { company, tenant }
}

export interface StyleEditRule {
  readonly styleId: string
  readonly tenantId: string
  readonly companyId: string | null
  readonly facts: EditFacts
  readonly rule: EditRule
  readonly source: RuleSource
  readonly table: { state: StyleLifecycle; rule: EditRule; source: RuleSource }[]
}

/** The style's state, its open draft and the rule in force (a read, or inside a command after the style's lock). */
export async function editRuleOf(db: Reader, styleId: string): Promise<StyleEditRule> {
  const style = await db.style.findUnique({ where: { id: styleId }, select: { id: true, tenantId: true, companyId: true, code: true, lifecycle: true } })
  if (!style) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const draft = await db.styleRevision.findFirst({ where: { styleId, status: 'DRAFT' }, select: { id: true, revision: true }, orderBy: { revision: 'desc' } })
  const rows = await ruleRows(db, style.tenantId, style.companyId)
  const { rule, source } = editRuleFor(style.lifecycle, rows.company, rows.tenant)
  return {
    styleId,
    tenantId: style.tenantId,
    companyId: style.companyId,
    facts: { code: style.code, lifecycle: style.lifecycle, draftRevision: draft?.revision ?? null, draftHeldBy: draft ? await draftHolderOf(db, draft.id) : null },
    rule,
    source,
    table: editRuleTable(rows.company, rows.tenant),
  }
}

/**
 * Refuses `kind` of write to the style in words (409 `refusal/<CODE>`) when its lifecycle state's rule does not allow it.
 * B-W2b-226: `forChangeOrder` (its number) is passed only by a change order's own "Start the draft revision".
 */
export async function requireEditRule(tx: CommandTx, styleId: string, kind: EditKind, forChangeOrder?: string): Promise<void> {
  const { rule, facts } = await editRuleOf(tx, styleId)
  const refusal = editRefusal(rule, kind, forChangeOrder ? { ...facts, changeOrder: forChangeOrder } : facts)
  if (refusal) refuse(refusal)
}

/**
 * owr-s4-eb (BLOCKS.md E12; the override kit): the edit rule at the style's OWN entrances (its change, a new revision, a copy into a
 * new draft) — a stop of EDIT_RULE_OVERRIDABLE comes back as a check to pass with the act's other checks (platform/overrides
 * passChecks: "Change anyway" with a reason); any other stop refuses as requireEditRule does. Nothing: the rule lets it pass.
 */
export async function editRuleCheck(tx: CommandTx, styleId: string, kind: EditKind, forChangeOrder?: string): Promise<CheckResult | null> {
  const { rule, facts } = await editRuleOf(tx, styleId)
  const refusal = editRefusal(rule, kind, forChangeOrder ? { ...facts, changeOrder: forChangeOrder } : facts)
  if (!refusal) return null
  if (!EDIT_RULE_OVERRIDABLE.has(refusal.code)) refuse(refusal)
  return withSaid({ code: refusal.code, words: refusal.message, overridable: true })
}

/** owr-s4-eb: passing the edit rule with a reason is product.styles.editRule.override's (403 otherwise), before the command. */
export function assertMayOverrideEditRule(context: RequestContext, companyId: string | null, override: OverrideInput | null | undefined): void {
  if (override?.codes.some((code) => EDIT_RULE_OVERRIDABLE.has(code))) assertMayWrite(context, PRODUCT_STYLES_EDIT_RULE_OVERRIDE, companyId)
}
