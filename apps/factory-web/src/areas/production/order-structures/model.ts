import { ruleFor, ruleLive, type StructureRuleFacts } from '@nexus/factory-domain/production/structures/rules'
import type { OrderStructure, RulePreview, RuleRow, StructureRoute, StructureRouteBody, StructureRow, StructureFrom } from './api'

/**
 * owb-ss8 (S3 web B; design plan § 5zj C ORDER STRUCTURES; prototype rules.js) — Production › Order structures and the order's and the
 * customer's parts, without a screen. Pure.
 *
 * THREE things, no more: a STRUCTURE (a named way to handle an order: steps "as the product says" in v1, its team(s), its office people;
 * the production manager), a RULE (one sentence "When an order line is from ⟨customer | any⟩ and is ⟨category | any⟩ → ⟨structure⟩"; the
 * owner and sales), and ONE ORDER by hand with a reason ("Back to the rules" undoes it). ONE list read from the top: the first rule that
 * fits wins; the last line is fixed, "Everything else → the normal way". It cannot go wrong in silence: a rule that a broader rule above
 * takes whole says "Never used" (one press moves it up), a rule whose structure is closed says so, two rules for exactly the same orders
 * are refused. An order keeps its structure at the first print. Words are keys of the catalogue `order-structures`.
 */

export const ORDER_STRUCTURES_NS = 'order-structures'

export interface Words {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}
const words = (key: string, params?: Words['params']): Words => (params ? { key, params } : { key })

// S4 ProductType: the category of a rule is the style's product type today (ProductType enum); S4's product types replace this list.
// owr-s3-fin2 (audit row 23; core.js:201 KIND_WORD, rules.js:99, :111): the design's order — the race suit first (Try an order starts
// on it), then jacket and gloves; the types the design has not (trousers, vest, other) after them. Hoodie and T-shirt are no ProductType.
export const CATEGORIES = ['SUIT', 'JACKET', 'GLOVES', 'TROUSERS', 'VEST', 'OTHER'] as const

/** A category's words: its own key when known, else the code as the server sent it (a new type from S4). */
export const categoryKeyOf = (category: string): string => ((CATEGORIES as readonly string[]).includes(category) ? `category.${category}` : '')

// ── the rules list ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The open rules in their order (the list read from the top) and the closed ones (kept, can open again). */
export function rulesOf(rules: readonly RuleRow[]): { readonly open: readonly RuleRow[]; readonly closed: readonly RuleRow[] } {
  const sorted = [...rules].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
  return { open: sorted.filter((rule) => !rule.closed), closed: sorted.filter((rule) => rule.closed) }
}

/** A rule's number in the list (1 = read first); 0 when it is not an open rule. */
export const ruleNoOf = (open: readonly RuleRow[], ruleId: string): number => open.findIndex((rule) => rule.id === ruleId) + 1

/** A rule's mark: its structure is closed · never used (a rule above takes all its orders) · it fits n open orders now. */
export type RuleMark = { readonly kind: 'closedStructure' } | { readonly kind: 'dead'; readonly above: number } | { readonly kind: 'fits'; readonly count: number }

export function ruleMarkOf(open: readonly RuleRow[], rule: RuleRow): RuleMark {
  if (rule.structure.closed) return { kind: 'closedStructure' }
  if (rule.dead) return { kind: 'dead', above: rule.deadBecause ? ruleNoOf(open, rule.deadBecause.ruleId) : 0 }
  return { kind: 'fits', count: rule.fitsNow.count }
}

/** Up (−1: read sooner) or down (+1): the new order of the open rules' ids; unchanged at an end. */
export function moveRuleIds(open: readonly RuleRow[], ruleId: string, delta: -1 | 1): readonly string[] | null {
  const ids = open.map((rule) => rule.id)
  const at = ids.indexOf(ruleId)
  const to = at + delta
  if (at < 0 || to < 0 || to >= ids.length) return null
  const next = [...ids]
  next[at] = ids[to]!
  next[to] = ruleId
  return next
}

/** "Move it up": a never-used rule goes right above the rule that takes all its orders. */
export function aboveIds(open: readonly RuleRow[], ruleId: string, aboveId: string): readonly string[] | null {
  const ids = open.map((rule) => rule.id).filter((id) => id !== ruleId)
  const at = ids.indexOf(aboveId)
  if (at < 0 || !open.some((rule) => rule.id === ruleId)) return null
  return [...ids.slice(0, at), ruleId, ...ids.slice(at)]
}

/** q takes every order that r could take: q is as broad or broader on both parts. */
const covers = (q: { partyId: string | null; category: string | null }, r: { partyId: string | null; category: string | null }): boolean => (!q.partyId || q.partyId === r.partyId) && (!q.category || q.category === r.category)

const keyOfRule = (rule: RuleRow) => ({ partyId: rule.party?.id ?? null, category: rule.category })

/** Where a new rule goes: above the first open rule (with an open structure) that would take all its orders, else last (1-based). */
export function placeOf(open: readonly RuleRow[], draft: { partyId: string | null; category: string | null }, without: string | null = null): number {
  const list = open.filter((rule) => rule.id !== without)
  const at = list.findIndex((rule) => !rule.structure.closed && rule.active && covers(keyOfRule(rule), draft))
  return (at < 0 ? list.length : at) + 1
}

/** The open rule for exactly the same orders (refused: two rules for the same orders are never both used). */
export function sameRuleOf(open: readonly RuleRow[], draft: { id: string | null; partyId: string | null; category: string | null }): RuleRow | null {
  return open.find((rule) => rule.id !== draft.id && (rule.party?.id ?? null) === draft.partyId && rule.category === draft.category) ?? null
}

// ── the rule window ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RuleDraft {
  readonly id: string | null
  readonly version: number
  readonly partyId: string | null
  readonly category: string | null
  readonly structureId: string | null
  readonly note: string
}

export const RULE_NOTE_MAX = 120

export function newRuleDraftOf(preset: { partyId?: string | null; category?: string | null; structureId?: string | null } = {}): RuleDraft {
  return { id: null, version: 0, partyId: preset.partyId ?? null, category: preset.category ?? null, structureId: preset.structureId ?? null, note: '' }
}

export function ruleDraftOf(rule: RuleRow): RuleDraft {
  return { id: rule.id, version: rule.version, partyId: rule.party?.id ?? null, category: rule.category, structureId: rule.structure.id, note: rule.note ?? '' }
}

export function ruleHeldOf(draft: RuleDraft, open: readonly RuleRow[], structures: readonly StructureRow[]): Words | null {
  const structure = structures.find((each) => each.id === draft.structureId)
  if (!structure) return words('rule.held.structure')
  if (structure.closed) return words('rule.held.closed')
  const same = sameRuleOf(open, draft)
  if (same) return words('rule.held.same', { n: ruleNoOf(open, same.id) })
  return draft.note.trim().length > RULE_NOTE_MAX ? words('held.long', { count: RULE_NOTE_MAX }) : null
}

export function ruleBodyOf(draft: RuleDraft): { partyId: string | null; category: string | null; structureId: string; note?: string } {
  const note = draft.note.trim()
  return { partyId: draft.partyId, category: draft.category, structureId: draft.structureId ?? '', ...(note ? { note } : {}) }
}

// ── the structure window ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface StructureDraft {
  readonly id: string | null
  readonly version: number
  readonly name: string
  /** owr-s3-5 (R6 B6): "1 · The route" — as the product says, a ready-made route, or its own (the route builder). */
  readonly route: RouteDraft
  /** The first team is in charge when several work together. */
  readonly teamIds: readonly string[]
  readonly peopleIds: readonly string[]
  readonly note: string
}

/** A step of a structure's route as drafted: the department, and the minutes as typed (decimal text; null: not typed). */
export interface RouteStepDraft {
  readonly departmentId: string
  readonly minutes: string | null
}

/** The route as drafted (prototype planModal: As the product says · a ready-made route · Its own route). */
export type RouteDraft = { readonly kind: 'PRODUCT' } | { readonly kind: 'TEMPLATE'; readonly templateId: string; readonly name: string; readonly steps: readonly RouteStepDraft[] } | { readonly kind: 'OWN'; readonly steps: readonly RouteStepDraft[] }

export const AS_PRODUCT: RouteDraft = Object.freeze({ kind: 'PRODUCT' })

/** The draft of a structure's route as read (absent from an older server: as the product says). */
export function routeDraftOf(route: StructureRoute | undefined): RouteDraft {
  if (!route || route.kind === 'PRODUCT') return AS_PRODUCT
  if (route.kind === 'TEMPLATE' && route.template) return { kind: 'TEMPLATE', templateId: route.template.id, name: route.template.name, steps: route.steps }
  return { kind: 'OWN', steps: route.steps }
}

/** The route as a structure write sends it. */
export function routeBodyOf(route: RouteDraft): StructureRouteBody {
  if (route.kind === 'PRODUCT') return { kind: 'PRODUCT' }
  if (route.kind === 'TEMPLATE') return { kind: 'TEMPLATE', templateId: route.templateId }
  return { kind: 'OWN', steps: route.steps.map((step) => ({ departmentId: step.departmentId, ...(step.minutes ? { minutes: step.minutes } : {}) })) }
}

/** Which chip of "1 · The route" is pressed: As the product says, one ready-made route, or Its own route. */
export const routeChipOf = (route: RouteDraft): 'PRODUCT' | 'OWN' | `TEMPLATE:${string}` => (route.kind === 'TEMPLATE' ? `TEMPLATE:${route.templateId}` : route.kind)

/**
 * The route in a structure's summary (prototype planSum): its steps' names ("Cutting → Sewing → Packing") when every department is named,
 * else a ready-made route's name, else "its own route · n steps"; as the product says: "route as the product says".
 */
export function routeWordsOf(route: StructureRoute | undefined, nameOf?: (departmentId: string) => string | null): Words {
  if (!route || route.kind === 'PRODUCT' || route.steps.length === 0) return words('sum.route')
  const names = nameOf ? route.steps.map((step) => nameOf(step.departmentId)) : []
  if (names.length > 0 && names.every((name): name is string => !!name)) return words('sum.steps', { steps: names.join(' → ') })
  if (route.kind === 'TEMPLATE' && route.template) return words('sum.template', { name: route.template.name })
  return words('sum.own', { count: route.steps.length })
}

/** The steps of the route as drafted (none: each line follows its product's route). */
export const routeStepsOf = (route: RouteDraft): readonly RouteStepDraft[] => (route.kind === 'PRODUCT' ? [] : route.steps)

export const STRUCTURE_NAME_MAX = 60
export const STRUCTURE_NOTE_MAX = 140

export const newStructureDraftOf = (): StructureDraft => ({ id: null, version: 0, name: '', route: AS_PRODUCT, teamIds: [], peopleIds: [], note: '' })
export function structureDraftOf(row: StructureRow, copy = false): StructureDraft {
  return { id: copy ? null : row.id, version: copy ? 0 : row.version, name: row.name, route: routeDraftOf(row.route), teamIds: row.teams.map((team) => team.id), peopleIds: row.people.map((person) => person.userId), note: row.note ?? '' }
}

const toggle = (list: readonly string[], id: string): readonly string[] => (list.includes(id) ? list.filter((each) => each !== id) : [...list, id])
export const toggleTeam = (draft: StructureDraft, teamId: string): StructureDraft => ({ ...draft, teamIds: toggle(draft.teamIds, teamId) })
export const togglePerson = (draft: StructureDraft, userId: string): StructureDraft => ({ ...draft, peopleIds: toggle(draft.peopleIds, userId) })

/** What the team part says: no team (given by hand, as today) · this team at Confirm · these teams together, the first in charge. */
export function teamsNoteOf(draft: Pick<StructureDraft, 'teamIds'>): Words {
  return words(draft.teamIds.length === 0 ? 'structure.teams.none' : draft.teamIds.length === 1 ? 'structure.teams.one' : 'structure.teams.many')
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim()

export function structureHeldOf(draft: StructureDraft, others: readonly StructureRow[]): Words | null {
  const name = draft.name.trim()
  if (!name) return words('structure.held.name')
  if (name.length > STRUCTURE_NAME_MAX) return words('held.long', { count: STRUCTURE_NAME_MAX })
  if (others.some((row) => row.id !== draft.id && !row.closed && fold(row.name) === fold(name))) return words('structure.held.taken')
  return draft.note.trim().length > STRUCTURE_NOTE_MAX ? words('held.long', { count: STRUCTURE_NOTE_MAX }) : null
}

export function structureBodyOf(draft: StructureDraft): { name: string; teamIds: string[]; peopleUserIds: string[]; note?: string; route: StructureRouteBody } {
  const note = draft.note.trim()
  return { name: draft.name.trim(), teamIds: [...draft.teamIds], peopleUserIds: [...draft.peopleIds], ...(note ? { note } : {}), route: routeBodyOf(draft.route) }
}

// ── "What this rule does now" (owr-s3-5 step 3; walk 122, PL-walks G5; prototype rules.js ruleModal) ─────────────────────────────

/** How many changed lines the window lists before "and n more" (the prototype's 5). */
export const PREVIEW_ROWS = 5

/**
 * The preview as the window says it: the open orders it fits (the first four numbers, "…" after), the lines that change their structure
 * (the first five; a null name is the normal way), and how many more. Null: not read yet (or no structure chosen).
 */
export function previewOf(preview: RulePreview | null | undefined): { readonly fits: number; readonly lines: number; readonly orders: readonly string[]; readonly moreOrders: boolean; readonly changes: RulePreview['changes']; readonly moreChanges: number } | null {
  if (!preview) return null
  return {
    fits: preview.fits.count,
    lines: preview.fits.lines,
    orders: preview.fits.orders.slice(0, 4).map((order) => order.number),
    moreOrders: preview.fits.count > 4,
    changes: preview.changes.slice(0, PREVIEW_ROWS),
    moreChanges: Math.max(0, preview.changes.length - PREVIEW_ROWS),
  }
}

// ── the page's head ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The answer line on top (prototype rulesPage answerLine): "3 structures and 3 rules. 1 open order follows a rule[, 1 by hand]; 1 goes the
 * normal way." — the open orders a rule gives now are the rules' `fitsNow` orders (each once); by hand and the normal way when the server
 * counts them (null: not said).
 */
export function headOf(
  structures: readonly StructureRow[],
  rules: readonly RuleRow[],
  neverUsed: number,
  counts: { readonly byHand?: number | null; readonly normalNow?: number | null } = {},
): { readonly structures: number; readonly rules: number; readonly neverUsed: number; readonly byRule: number; readonly byHand: number | null; readonly normalNow: number | null } {
  const open = rulesOf(rules).open
  const byRule = new Set(open.flatMap((rule) => rule.fitsNow.orders.map((order) => order.id))).size
  return { structures: structures.filter((row) => !row.closed).length, rules: open.length, neverUsed, byRule, byHand: counts.byHand ?? null, normalNow: counts.normalNow ?? null }
}

// ── one rule's row: the structure's summary, the parts a rule above takes, Try an order ────────────────────────────────────────

/** A rule as the domain's rules read it (packages/factory-domain production/structures/rules: the ONE reading, also the server's). */
export const factsOf = (rule: RuleRow): StructureRuleFacts => ({
  id: rule.id,
  sortOrder: rule.sortOrder,
  partyId: rule.party?.id ?? null,
  category: rule.category,
  structureId: rule.structure.id,
  active: rule.active,
  closed: rule.closed,
  structureClosed: rule.structure.closed,
})

/** What a structure gives, for its one-line summary ("route as the product says · Team Tilde + Team Lena · Sam, Dina"); v1: the route is the product's. */
export function summaryOf(row: Pick<StructureRow, 'teams' | 'people'> | null | undefined): { readonly teams: readonly string[]; readonly people: readonly string[] } {
  return { teams: (row?.teams ?? []).map((team) => team.name), people: (row?.people ?? []).map((person) => person.name) }
}

/** One part of a rule's orders that a rule ABOVE takes first (prototype ruleParts): that rule, and whose orders of which category. */
export interface RulePart {
  readonly ruleId: string
  readonly partyId: string | null
  readonly category: string | null
}

/**
 * A used rule that is not "Never used" but that rules above take a PART of: every customer × category it is written for is read with
 * the rules as they are (the same reading as Try); a rule above that wins takes that part. In list order, each rule once.
 */
export function rulePartsOf(open: readonly RuleRow[], rule: RuleRow, customerIds: readonly string[], categories: readonly string[] = CATEGORIES): readonly RulePart[] {
  const facts = open.map(factsOf)
  const self = factsOf(rule)
  if (!ruleLive(self) || rule.dead) return []
  const at = open.findIndex((each) => each.id === rule.id)
  const took: string[] = []
  for (const partyId of self.partyId ? [self.partyId] : customerIds)
    for (const category of self.category ? [self.category] : categories) {
      const winner = ruleFor({ partyId, category }, facts)
      if (winner && winner.id !== rule.id && open.findIndex((each) => each.id === winner.id) < at && !took.includes(winner.id)) took.push(winner.id)
    }
  return took
    .map((id) => open.find((each) => each.id === id)!)
    .sort((a, b) => open.indexOf(a) - open.indexOf(b))
    .map((above) => ({ ruleId: above.id, partyId: above.party?.id ?? self.partyId, category: above.category ?? self.category }))
}

/** Why a rule does not win a try (prototype rulesPage trace): off · its structure closed · another customer · another category · a rule above fits first. */
export type TryReason = 'wins' | 'off' | 'closed' | 'customer' | 'category' | 'above'

/**
 * "Try an order": a customer and a category → the rule that wins (the first used rule that fits; none: the normal way) and, for EVERY
 * open rule in its order, why it wins or does not. Nothing is saved; the page reads it from the rules it shows.
 */
export function tryOf(open: readonly RuleRow[], terms: { readonly partyId: string | null; readonly category: string | null }): { readonly winner: RuleRow | null; readonly rows: readonly { readonly rule: RuleRow; readonly reason: TryReason }[] } {
  const facts = open.map(factsOf)
  const hit = ruleFor(terms, facts)
  const winner = hit ? (open.find((rule) => rule.id === hit.id) ?? null) : null
  const rows = open.map((rule, index) => {
    const fact = facts[index]!
    const reason: TryReason = winner?.id === rule.id ? 'wins' : !rule.active ? 'off' : fact.structureClosed ? 'closed' : fact.partyId && fact.partyId !== terms.partyId ? 'customer' : fact.category && fact.category !== terms.category ? 'category' : 'above'
    return { rule, reason }
  })
  return { winner, rows }
}

// ── one order: the part "Order structure" and "Another structure for this order…" ───────────────────────────────────────────

export const FROM_TONE: Readonly<Record<StructureFrom, 'info' | 'warning' | 'neutral'>> = { RULE: 'info', ORDER: 'warning', NORMAL: 'neutral', BEFORE: 'neutral' }

/** The order's work started (a first print, or past Confirmed: nothing changes its structure); an older answer: its first print. */
export const startedOf = (read: Pick<OrderStructure, 'printed' | 'started'>): boolean => read.started ?? read.printed

/** Its lines as the part and the window read them: a line of an order in work that kept nothing "started before the rules" (prototype from 'before'). */
export function linesOf(read: OrderStructure): OrderStructure['lines'] {
  const started = startedOf(read)
  return read.lines.map((line) => (started && !line.kept && line.from === 'NORMAL' ? { ...line, from: 'BEFORE' as const } : line))
}

export type OrderPartButton = 'CHANGE' | 'READ' | null

export interface OrderPartModel {
  /** Every line has the same structure from the same source: one sentence, no line list. */
  readonly one: boolean
  /** How many structures the lines follow (the normal way counts as one). */
  readonly count: number
  readonly lines: OrderStructure['lines']
  /** The work started: "Kept since the work started.", the rules are only read (owb-ss-lm4d: also an order past Confirmed without a print). */
  readonly started: boolean
  /** CHANGE: "Another structure for this order…" (with the right, before the first print); READ: "How the rules read it" (else); none without lines. */
  readonly button: OrderPartButton
  /** "Back to the rules" (an order chosen by hand, before the print, with the right). */
  readonly back: boolean
}

/** The tag of one line's source (prototype FROM_WORD): By a rule · By hand, for this order · No rule fits. */
export const fromTagOf = (line: Pick<OrderStructure['lines'][number], 'from'>): string => (line.from === 'RULE' ? 'from.rule' : line.from === 'ORDER' ? 'from.order' : line.from === 'BEFORE' ? 'from.before' : 'from.normal')

/**
 * The words of one line's source inside a sentence (prototype structSec word): by rule n (its when) · by a rule (its when: a kept rule
 * that is no open rule now) · chosen by hand for this order: why · no rule fits this order.
 */
export function fromWordsOf(line: Pick<OrderStructure['lines'][number], 'from' | 'why'>, ruleNo: number, when: string | null = null): Words {
  if (line.from === 'RULE') return ruleNo > 0 ? (when ? words('fromIn.ruleWhen', { n: ruleNo, when }) : words('fromIn.ruleN', { n: ruleNo })) : when ? words('fromIn.ruleWhenOnly', { when }) : words('fromIn.rule')
  if (line.from === 'ORDER') return line.why ? words('fromIn.orderWhy', { why: line.why }) : words('fromIn.order')
  return words(line.from === 'BEFORE' ? 'fromIn.before' : 'fromIn.normal')
}

/**
 * owr-a-f8a (W16; prototype rules.js:173-182 structSec `noTeam`) — "Its structure names Team Noor." A CONFIRMED order, its work not started,
 * with no team yet, whose lines' structures name teams: the names of the teams those structures name, each team once, in the lines'
 * order. null: no such case, or a read is missing (the order's head from an older server, the structures without the right, the order's
 * teams: 403 / failed) — never a guess.
 * owr-a-f8b (the lead's answer (d) on f8a) — `before`: the note's second sentence "This order was confirmed before the rule, so it has no
 * team yet." only while that fact holds — the order NEVER had a team (the teams read's `version` 1: 1 + its rows ever written + its rows
 * ended, factory-api order-teams/read.ts orderTeamsVersion). The server gives the structure's teams at Confirm (structures/handlers.ts
 * structuresAtConfirm) and re-plans later only an order whose last team came from a rule (structures/replan.ts): an order that never had
 * one was confirmed before the rule. An order whose team was taken off (version > 1) says "It has no team yet." instead.
 * DIFFERS FROM P (named; P says "confirmed before the rule" on every such order).
 * owr-a-f8c (the lead's f8b follow-up 1) — only a team Confirm gives counts: the structures read says it per team (`takesOrders`: of the
 * structure's company, ACTIVE, taking orders — factory-api structures/facts.ts structureRows, as structures/handlers.ts structurePlanOf
 * reads them). A closed team, or one taking no orders, is never named here; a structure naming only such teams gives no note (absent from
 * an older server: the team counts). The one residual left (no web fact for it): the few seconds between Confirm and the worker's
 * structuresAtConfirm read "before the rule" too.
 */
export function noTeamNoteOf(read: OrderStructure, structures: readonly StructureRow[] | null, teams: { readonly rows: readonly unknown[]; readonly version: number } | null): { readonly teams: readonly string[]; readonly before: boolean } | null {
  if (!structures || !teams || read.order?.status !== 'CONFIRMED' || startedOf(read) || teams.rows.length > 0) return null
  const named = new Map<string, string>()
  for (const line of read.lines) {
    const row = line.structure ? structures.find((each) => each.id === line.structure?.id) : undefined
    for (const team of row?.teams ?? []) if (team.takesOrders !== false && !named.has(team.id)) named.set(team.id, team.name)
  }
  return named.size > 0 ? { teams: [...named.values()], before: teams.version === 1 } : null
}

export function orderPartOf(read: OrderStructure): OrderPartModel {
  const lines = linesOf(read)
  const started = startedOf(read)
  const kinds = new Set(lines.map((line) => `${line.structure?.id ?? ''}|${line.from}`))
  const one = lines.length > 0 && kinds.size === 1
  const may = read.may.change && !started
  return { one, count: new Set(lines.map((line) => line.structure?.id ?? '')).size, lines, started, button: lines.length === 0 ? null : may ? 'CHANGE' : 'READ', back: may && read.byHand !== null }
}

/**
 * "How the rules read it" (prototype oplanModal): the order's lines grouped by category, in the order they first show — one rule
 * reading per group (the order's customer and that category). null when the server sends no categories (an older answer).
 */
export function lineGroupsOf(read: OrderStructure): readonly { readonly category: string | null; readonly lines: OrderStructure['lines'] }[] | null {
  if (!read.order || read.lines.some((line) => line.category === undefined)) return null
  const groups: { category: string | null; lines: OrderStructure['lines'][number][] }[] = []
  for (const line of read.lines) {
    const category = line.category ?? null
    const group = groups.find((each) => each.category === category)
    if (group) group.lines.push(line)
    else groups.push({ category, lines: [line] })
  }
  return groups
}

/** The order window's draft: a structure, the normal way (null), or nothing chosen yet (undefined); the why is needed. */
export interface OrderDraft {
  readonly structureId: string | null | undefined
  readonly why: string
}

export const ORDER_WHY_MAX = 140

export function orderDraftOf(read: OrderStructure): OrderDraft {
  return read.byHand ? { structureId: read.byHand.structureId, why: read.byHand.why } : { structureId: undefined, why: '' }
}

export function orderHeldOf(draft: OrderDraft, structures: readonly StructureRow[]): Words | null {
  if (draft.structureId === undefined) return words('order.held.pick')
  if (draft.structureId !== null && !structures.some((row) => row.id === draft.structureId && !row.closed)) return words('rule.held.closed')
  const why = draft.why.trim()
  if (!why) return words('order.held.why')
  return why.length > ORDER_WHY_MAX ? words('held.long', { count: ORDER_WHY_MAX }) : null
}

/** A failed call as a key of the catalogue. */
/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07): the page's reads — GET /production/order-structures, …/changes, …/customer-routes and GET
 * /production/structure-rules — are for holders of production.structures.manage OR production.structures.rules (factory-api
 * production/structures/manifest.ts `either`: signed-in, and the handler refuses the holder of neither). Anyone else (a planner) sees
 * the page's own "forbidden" words at once and the page asks nothing (before: 4 reads, each answered 403). Null: read.
 */
export const structuresHeld = (permissions: readonly string[]): string | null =>
  permissions.includes('production.structures.manage') || permissions.includes('production.structures.rules') ? null : 'error.forbidden'

export function problemKeyOf(error: unknown, write: boolean): string {
  const kind = typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : ''
  if (kind === 'forbidden' || kind === 'step_up') return 'error.forbidden'
  if (kind === 'unavailable') return 'error.offline'
  if (kind === 'not_found') return 'error.notFound'
  if (write && kind === 'conflict') return 'error.conflict'
  if (write && kind === 'invalid') return 'error.invalid'
  return write ? 'error.write' : 'error.read'
}
