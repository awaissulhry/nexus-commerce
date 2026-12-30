import { type BothWords, inWords } from '../../core/errors'
import { STYLE_FIELDS, type StyleField } from '../styles/rules'

/**
 * A style's lifecycle and the edit rule of each state (B-W2b-221; features PRD-007, PRD-182; design products.settings
 * psettings.lifecycle "Per state: edit freely · needs a new revision · needs a change order · blocked"), pure. Beside W1's
 * record state `Style.status` (DRAFT, ACTIVE, ARCHIVED, which every W1 path reads), `Style.lifecycle` says where the style is
 * in its life:
 *
 *   CONCEPT → DEVELOPMENT → SAMPLING → APPROVED → IN_PRODUCTION → PHASE_OUT → DISCONTINUED
 *
 * one command per move (apps/factory-api modules/product/lifecycle). The moves (`LIFECYCLE_MOVES`):
 *   - forward before production: any later state up to APPROVED (a simple style needs no samples: "one style needs none");
 *   - IN_PRODUCTION only from APPROVED, and only with a RELEASED revision (the database holds the same: Style_w2b4_depth);
 *   - PHASE_OUT from IN_PRODUCTION; DISCONTINUED from every state (a dropped idea, a style taken off the range);
 *   - back, with the reason: DEVELOPMENT → CONCEPT, SAMPLING → DEVELOPMENT, APPROVED → DEVELOPMENT or SAMPLING (the sample
 *     failed), PHASE_OUT → IN_PRODUCTION (demand came back), DISCONTINUED → DEVELOPMENT (reworked) or IN_PRODUCTION (made
 *     again, with its released revision). A style in production never goes back to development: its spec changes through
 *     a new revision under its edit rule.
 * The replacing style (`Style.replacedById`) is named only while PHASE_OUT or DISCONTINUED; a move out of them clears it.
 *
 * The edit rule per state (factory-db ProductEditRule; the ProductSettings row of the style's company, then the tenant-wide
 * row, then `DEFAULT_EDIT_RULES`). Every product write asks it with the kind of write (`EDIT_KINDS`):
 *
 *   kind           FREE   NEW_REVISION        CHANGE_ORDER        BLOCKED
 *   DETAILS        yes    yes                 yes                 no      the style's words (name, names, description, season)
 *   SPEC           yes    with a draft open   with a draft open   no      every other field of the style, its colourways, type
 *   NEW_REVISION   yes    yes                 no (a change order) no      start or copy into a new draft revision
 *   DRAFT          yes    yes                 yes                 no      a write to an open draft (BOM, routing, pieces)
 *   RELEASE        yes    yes                 yes                 no      release a draft
 *
 * "With a draft open": the style's own fields that define what is made change only while a new revision is being prepared,
 * so the change goes out with it (W1 freezes the spec on the work order: a typo needs no change order). A released revision
 * never changes (W1's database guard). Under CHANGE_ORDER a new revision is started from a change order (B-W2b-226,
 * modules/product/changes: its "Start the draft revision" passes the change order as a fact); under every rule the draft a
 * change order proposes is frozen while that order waits for approval or is approved (DRAFT_UNDER_CHANGE_ORDER).
 */

export const STYLE_LIFECYCLES = ['CONCEPT', 'DEVELOPMENT', 'SAMPLING', 'APPROVED', 'IN_PRODUCTION', 'PHASE_OUT', 'DISCONTINUED'] as const
export type StyleLifecycle = (typeof STYLE_LIFECYCLES)[number]

export const EDIT_RULES = ['FREE', 'NEW_REVISION', 'CHANGE_ORDER', 'BLOCKED'] as const
export type EditRule = (typeof EDIT_RULES)[number]

export const EDIT_KINDS = ['DETAILS', 'SPEC', 'NEW_REVISION', 'DRAFT', 'RELEASE'] as const
export type EditKind = (typeof EDIT_KINDS)[number]

/** Where a rule in force comes from: the company's row, the tenant-wide row, or the product module's default. */
export const RULE_SOURCES = ['COMPANY', 'TENANT', 'DEFAULT'] as const
export type RuleSource = (typeof RULE_SOURCES)[number]

/**
 * The rules with no setting anywhere: free until approved, then a change goes through a new revision (what W1 does with a
 * released revision), and nothing changes once discontinued. A factory sets its own in Product settings.
 */
export const DEFAULT_EDIT_RULES: Readonly<Record<StyleLifecycle, EditRule>> = Object.freeze({
  CONCEPT: 'FREE',
  DEVELOPMENT: 'FREE',
  SAMPLING: 'FREE',
  APPROVED: 'NEW_REVISION',
  IN_PRODUCTION: 'NEW_REVISION',
  PHASE_OUT: 'NEW_REVISION',
  DISCONTINUED: 'BLOCKED',
})

/** The ProductSettings column of each state's rule. */
export const EDIT_RULE_COLUMNS = Object.freeze({
  CONCEPT: 'editRuleConcept',
  DEVELOPMENT: 'editRuleDevelopment',
  SAMPLING: 'editRuleSampling',
  APPROVED: 'editRuleApproved',
  IN_PRODUCTION: 'editRuleInProduction',
  PHASE_OUT: 'editRulePhaseOut',
  DISCONTINUED: 'editRuleDiscontinued',
} as const satisfies Record<StyleLifecycle, string>)
export type EditRuleColumn = (typeof EDIT_RULE_COLUMNS)[StyleLifecycle]

/** A ProductSettings row as far as the edit rules go (null fields are not set on it). */
export type EditRuleRow = { readonly [Column in EditRuleColumn]?: EditRule | null }

/** The state in words, lower case ("in production"). */
export const LIFECYCLE_WORDS: Readonly<Record<StyleLifecycle, string>> = Object.freeze({
  CONCEPT: 'a concept',
  DEVELOPMENT: 'in development',
  SAMPLING: 'in sampling',
  APPROVED: 'approved',
  IN_PRODUCTION: 'in production',
  PHASE_OUT: 'being phased out',
  DISCONTINUED: 'discontinued',
})

export const EDIT_RULE_WORDS: Readonly<Record<EditRule, string>> = Object.freeze({
  FREE: 'edit freely',
  NEW_REVISION: 'needs a new version',
  CHANGE_ORDER: 'needs a change order',
  BLOCKED: 'blocked',
})

// ---- the moves ----------------------------------------------------------------------------------------------------------

/** Every allowed move: a state → the states it may go to. */
export const LIFECYCLE_MOVES: Readonly<Record<StyleLifecycle, readonly StyleLifecycle[]>> = Object.freeze({
  CONCEPT: ['DEVELOPMENT', 'SAMPLING', 'APPROVED', 'DISCONTINUED'],
  DEVELOPMENT: ['CONCEPT', 'SAMPLING', 'APPROVED', 'DISCONTINUED'],
  SAMPLING: ['DEVELOPMENT', 'APPROVED', 'DISCONTINUED'],
  APPROVED: ['DEVELOPMENT', 'SAMPLING', 'IN_PRODUCTION', 'DISCONTINUED'],
  IN_PRODUCTION: ['PHASE_OUT', 'DISCONTINUED'],
  PHASE_OUT: ['IN_PRODUCTION', 'DISCONTINUED'],
  DISCONTINUED: ['DEVELOPMENT', 'IN_PRODUCTION'],
})

const order = (state: StyleLifecycle): number => STYLE_LIFECYCLES.indexOf(state)

/** A move back (to an earlier state) needs the reason. */
export const isBackward = (from: StyleLifecycle, to: StyleLifecycle): boolean => order(to) < order(from)

/** The states that may name the style that replaces it. */
export const REPLACEABLE_STATES: readonly StyleLifecycle[] = Object.freeze(['PHASE_OUT', 'DISCONTINUED'])
export const mayNameReplacement = (state: StyleLifecycle): boolean => REPLACEABLE_STATES.includes(state)

export const LIFECYCLE_REFUSALS = [
  'SAME_STATE',
  'MOVE_NOT_ALLOWED',
  'NEEDS_RELEASED_REVISION',
  'REASON_NEEDED',
  'STYLE_ARCHIVED',
  'REPLACEMENT_NOT_HERE',
  'REPLACEMENT_SELF',
  'REPLACEMENT_UNUSABLE',
  'REPLACEMENT_CIRCLE',
] as const
export type LifecycleRefusalCode = (typeof LIFECYCLE_REFUSALS)[number]
export interface LifecycleRefusal {
  readonly code: LifecycleRefusalCode
  readonly message: string
  readonly words?: BothWords | undefined
}

/** What a move's check reads. */
export interface MoveFacts {
  readonly code: string
  /** W1's record state. */
  readonly status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
  readonly from: StyleLifecycle
  /** The style has a RELEASED revision. */
  readonly releasedRevision: boolean
  /** The reason given (trimmed; empty = none). */
  readonly reason?: string | null | undefined
}

/** Why the style may not move to `to` now, in words, or null. */
export function moveRefusal(facts: MoveFacts, to: StyleLifecycle): LifecycleRefusal | null {
  const { code, from } = facts
  if (facts.status === 'ARCHIVED') return { code: 'STYLE_ARCHIVED', ...inWords(`Style ${code} is archived: reactivate it before moving it through its lifecycle.`, `Il modello ${code} è archiviato: prima riattivalo, poi cambia il suo stato.`) }
  if (from === to) return { code: 'SAME_STATE', ...inWords(`Style ${code} is already ${LIFECYCLE_WORDS[to]}.`, `Il modello ${code} è già in questo stato.`) }
  if (!LIFECYCLE_MOVES[from].includes(to)) {
    const allowed = LIFECYCLE_MOVES[from].map((state) => LIFECYCLE_WORDS[state]).join(', ')
    const why = to === 'IN_PRODUCTION' ? ' A style goes into production once it is approved.' : from === 'IN_PRODUCTION' ? ' A style in production changes through a new version, not by going back.' : ''
    return { code: 'MOVE_NOT_ALLOWED', ...inWords(`Style ${code} is ${LIFECYCLE_WORDS[from]}: it can be moved to ${allowed}, not ${LIFECYCLE_WORDS[to]}.${why}`, `Il modello ${code} non può passare a questo stato da quello di ora: scegli uno di quelli offerti.`) }
  }
  if (to === 'IN_PRODUCTION' && !facts.releasedRevision) {
    return { code: 'NEEDS_RELEASED_REVISION', ...inWords(`Style ${code} has no released version: release its BOM and routing before it goes into production.`, `Il modello ${code} non ha una versione rilasciata: prima rilascia la distinta e il ciclo, poi va in produzione.`) }
  }
  if (isBackward(from, to) && !facts.reason?.trim()) {
    return { code: 'REASON_NEEDED', ...inWords(`Moving style ${code} back from ${LIFECYCLE_WORDS[from]} to ${LIFECYCLE_WORDS[to]}: say why.`, `Riporti indietro lo stato del modello ${code}: scrivi perché.`) }
  }
  return null
}

/** What naming a replacing style reads. */
export interface ReplacementFacts {
  readonly code: string
  /** The state the style is in (or moves to). */
  readonly state: StyleLifecycle
  readonly styleId: string
  /** The style named, or null when it is cleared. */
  readonly replacement: {
    readonly id: string
    readonly code: string
    readonly status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
    readonly lifecycle: StyleLifecycle
    /** The replacing style may be made by the style's company (it is of that company, or tenant-wide). */
    readonly fitsCompany: boolean
    /** The styles the replacement is replaced by, in turn (its chain up), to find a circle. */
    readonly chain: readonly string[]
  } | null
}

/** Why the replacing style may not be named, in words, or null. Clearing it is always allowed. */
export function replacementRefusal(facts: ReplacementFacts): LifecycleRefusal | null {
  const { code, replacement } = facts
  if (replacement === null) return null
  if (!mayNameReplacement(facts.state)) {
    return { code: 'REPLACEMENT_NOT_HERE', ...inWords(`Style ${code} is ${LIFECYCLE_WORDS[facts.state]}: a replacing style is named once it is being phased out or discontinued.`, `Il modello che sostituisce ${code} si sceglie solo quando ${code} va in esaurimento o fuori produzione.`) }
  }
  if (replacement.id === facts.styleId) return { code: 'REPLACEMENT_SELF', ...inWords(`Style ${code} cannot replace itself.`, `Il modello ${code} non può sostituire se stesso.`) }
  if (replacement.status === 'ARCHIVED' || replacement.lifecycle === 'DISCONTINUED' || !replacement.fitsCompany) {
    const why = !replacement.fitsCompany ? "belongs to another company than the style's" : replacement.status === 'ARCHIVED' ? 'is archived' : 'is discontinued'
    return { code: 'REPLACEMENT_UNUSABLE', ...inWords(`Style ${replacement.code} ${why}: it cannot replace ${code}.`, `Il modello ${replacement.code} non può sostituire ${code}: è archiviato, fuori produzione o di un’altra società.`) }
  }
  if (replacement.chain.includes(facts.styleId)) return { code: 'REPLACEMENT_CIRCLE', ...inWords(`Style ${replacement.code} is itself replaced by ${code} (directly or through others): no circle of replacements.`, `Il modello ${replacement.code} è a sua volta sostituito da ${code}: due modelli non si sostituiscono a vicenda.`) }
  return null
}

// ---- the edit rule ------------------------------------------------------------------------------------------------------

/** The rule in force for a state: the company's row, then the tenant-wide row, then the default. */
export function editRuleFor(state: StyleLifecycle, company: EditRuleRow | null, tenant: EditRuleRow | null): { rule: EditRule; source: RuleSource } {
  const column = EDIT_RULE_COLUMNS[state]
  const own = company?.[column] ?? null
  if (own !== null) return { rule: own, source: 'COMPANY' }
  const wide = tenant?.[column] ?? null
  if (wide !== null) return { rule: wide, source: 'TENANT' }
  return { rule: DEFAULT_EDIT_RULES[state], source: 'DEFAULT' }
}

/** Every state's rule in force (the visible table of psettings.lifecycle). */
export function editRuleTable(company: EditRuleRow | null, tenant: EditRuleRow | null): { state: StyleLifecycle; rule: EditRule; source: RuleSource }[] {
  return STYLE_LIFECYCLES.map((state) => ({ state, ...editRuleFor(state, company, tenant) }))
}

/** The style's fields that are its words, not what is made: a typo in them needs no new revision. */
export const DETAIL_FIELDS: readonly StyleField[] = Object.freeze(['name', 'nameI18n', 'description', 'season'])

/** The kind of a change of the style's own fields: DETAILS when only its words change, else SPEC. */
export const editKindOfFields = (fields: readonly string[]): EditKind => (fields.every((field) => (DETAIL_FIELDS as readonly string[]).includes(field)) ? 'DETAILS' : 'SPEC')

/** Every style field that is spec (the rest of STYLE_FIELDS). */
export const SPEC_FIELDS: readonly StyleField[] = Object.freeze(STYLE_FIELDS.filter((field) => !DETAIL_FIELDS.includes(field)))

export const EDIT_REFUSALS = ['EDIT_BLOCKED', 'NEEDS_NEW_REVISION', 'NEEDS_CHANGE_ORDER',
  // B-W2b-226: the draft revision a submitted or approved change order proposes is frozen (the approver approves what it holds).
  'DRAFT_UNDER_CHANGE_ORDER'] as const
export type EditRefusalCode = (typeof EDIT_REFUSALS)[number]
export interface EditRefusal {
  readonly code: EditRefusalCode
  readonly message: string
  readonly words?: BothWords | undefined
}

/** What the edit rule's check reads about the style. */
export interface EditFacts {
  readonly code: string
  readonly lifecycle: StyleLifecycle
  /** The style has an open DRAFT revision (its number), or null. */
  readonly draftRevision: number | null
  /** B-W2b-226: the write is done for this change order (its number): a new revision under the CHANGE_ORDER rule passes. */
  readonly changeOrder?: string | null
  /** B-W2b-226: the open draft is the proposed revision of a change order waiting for approval or approved. */
  readonly draftHeldBy?: { readonly number: string; readonly status: 'SUBMITTED' | 'APPROVED' } | null
}

const WHAT: Readonly<Record<EditKind, string>> = Object.freeze({
  DETAILS: 'its name and description',
  SPEC: 'its spec',
  NEW_REVISION: 'a new version',
  DRAFT: 'its draft version',
  RELEASE: 'a release',
})

/**
 * Why `kind` of write is refused under the style's rule, in words, or null (the table in the head of this file). The words
 * say what to do: start a revision, ask an administrator, or move the style.
 */
export function editRefusal(rule: EditRule, kind: EditKind, facts: EditFacts): EditRefusal | null {
  const state = LIFECYCLE_WORDS[facts.lifecycle]
  // B-W2b-226: under every rule, the draft of a change order that waits for approval or is approved does not change.
  if ((kind === 'DRAFT' || kind === 'SPEC') && facts.draftHeldBy) {
    const held = facts.draftHeldBy
    const draft = facts.draftRevision === null ? 'The draft version' : `Version ${facts.draftRevision}`
    const next = held.status === 'SUBMITTED' ? 'Wait for the decision, or cancel the change order,' : 'Release it, or cancel the change order,'
    return {
      code: 'DRAFT_UNDER_CHANGE_ORDER',
      ...inWords(`${draft} of style ${facts.code} is the change proposed by change order ${held.number}, which is ${held.status === 'SUBMITTED' ? 'waiting for approval' : 'approved'}: it does not change now. ${next} to change it again.`, `Questa versione del modello ${facts.code} è la modifica proposta dall’ordine di modifica ${held.number}, che ${held.status === 'SUBMITTED' ? 'aspetta l’approvazione' : 'è approvato'}: ora non cambia. Per cambiarla rimanda l’ordine in bozza.`),
    }
  }
  if (rule === 'FREE') return null
  if (rule === 'BLOCKED') {
    return { code: 'EDIT_BLOCKED', ...inWords(`Style ${facts.code} is ${state}: nothing of it changes in this state (its edit rule is "blocked"). Move it to another state first.`, `Il modello ${facts.code} in questo stato non cambia più (la sua regola di modifica è «bloccato»). Prima passalo a un altro stato.`) }
  }
  if (kind === 'DETAILS' || kind === 'DRAFT' || kind === 'RELEASE') return null
  if (kind === 'SPEC') {
    if (facts.draftRevision !== null) return null
    return rule === 'NEW_REVISION'
      ? { code: 'NEEDS_NEW_REVISION', ...inWords(`Style ${facts.code} is ${state}: its spec changes only with a new version. Start a new version first; the change goes out with it.`, `Il modello ${facts.code} in questo stato cambia solo con una versione nuova. Inizia prima la versione nuova; la modifica esce con lei.`) }
      : { code: 'NEEDS_CHANGE_ORDER', ...inWords(`Style ${facts.code} is ${state}: its spec changes only through a change order approved by someone other than its author, with a new version.`, `Il modello ${facts.code} in questo stato cambia solo con un ordine di modifica, approvato da chi non l’ha scritto, e con una versione nuova.`) }
  }
  // NEW_REVISION (B-W2b-226: under CHANGE_ORDER, the change order's own "Start the draft revision" passes its number)
  if (rule === 'NEW_REVISION' || facts.changeOrder) return null
  return {
    code: 'NEEDS_CHANGE_ORDER',
    ...inWords(`Style ${facts.code} is ${state}: ${WHAT[kind]} is started from a change order, approved by someone other than its author. Write one in Products › Changes (New change order) and start its draft version there.`, `Nel modello ${facts.code} in questo stato si comincia da un ordine di modifica, approvato da chi non l’ha scritto. Scrivine uno in Prodotti › Modifiche (Nuovo ordine di modifica) e inizia lì la bozza.`),
  }
}

/**
 * owr-s4-eb (BLOCKS.md E12; the Owner 2026-12-04: everything in manufacturing may be overridden): the edit rule's stops a holder of
 * product.styles.editRule.override may pass with a reason ("Change anyway"), at the style's own entrances only — the style's change,
 * a new revision, a copy into a new draft. Under BLOCKED the draft's own edits stay refused (the way out: move the style's state).
 * DRAFT_UNDER_CHANGE_ORDER (E13) is passed by the change order's own "Send back to draft"; NEEDS_NEW_REVISION stays.
 */
export const EDIT_RULE_OVERRIDABLE: ReadonlySet<string> = new Set(['NEEDS_CHANGE_ORDER', 'EDIT_BLOCKED'])

/** What each kind of write may do now under the rule (the style's read shows it). */
export function editAllowance(rule: EditRule, facts: EditFacts): Record<EditKind, EditRefusal | null> {
  return Object.fromEntries(EDIT_KINDS.map((kind) => [kind, editRefusal(rule, kind, facts)])) as Record<EditKind, EditRefusal | null>
}
