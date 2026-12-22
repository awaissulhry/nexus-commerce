import type { Department } from '../../../../../lib/department/model'
import type { RouteStep } from '../route/api'
import { problemKeyOf, type DeptLook, type Words } from '../route/model'
import type { ProductStepOut, RouteBody, RouteSource, RouteTemplate, StepOut } from './api'

/**
 * owb-pd6 step 6.2 (S4; design plan § 5w; prototype prod.js routeBuilder, rbErrors, rbAdd, rbDrop, rbMove, rbUp, rbDown, rbDel,
 * rbCopy, rbSaveTpl, rbSave) — the route builder's pure side. ONE window is the ONE place a route changes: the product's route, a
 * model or customer route, one order line's exception. The route is free: any order, a department may be there twice. Two rules
 * hold Save (two steps or more · the last step is Packing; a closed department may not be added new); no quality check is a note.
 * The builder's own: a new route needs a name (and its customer when it is only for one), a line needs its reason, minutes are a
 * number. No React, no API.
 */

/** owr-s3-5 (S3, shared ask to S4): + `structure` — the route of an order structure (Production › Order structures "Build the route…"): no name, no reason; the host keeps the steps. */
export type BuilderMode = 'product' | 'route' | 'new' | 'line' | 'structure'

export interface BuilderStep {
  /** The row's own key (a department may be there twice). */
  readonly key: string
  /** The product route's routing step: kept, its depth survives the save. Absent: a new step. */
  readonly stepId?: string
  /** '' when the step came without a department (an old step): it must be taken out. */
  readonly departmentId: string
  /** As typed ('' = none). */
  readonly minutes: string
  /** Added (or copied) in this window: a closed department may not come in new. */
  readonly fresh: boolean
}

export interface BuilderState {
  readonly mode: BuilderMode
  readonly steps: readonly BuilderStep[]
  /** A model or customer route's name. */
  readonly name: string
  /** MODEL: a model, for any customer (sales picks it); CUSTOMER: only for one customer (used by itself on its orders). */
  readonly forWhom: 'MODEL' | 'CUSTOMER'
  readonly partyId: string | null
  /** A line's exception: why this order is different (required). */
  readonly reason: string
  /** The next row key's number. */
  readonly next: number
}

/** A step the builder starts from. */
export interface StartStep {
  readonly stepId?: string
  readonly departmentId: string | null | undefined
  readonly minutes: string | null | undefined
}

export const NAME_MAX = 80
export const REASON_MAX = 500
/** owb-pd8 (pd2 LINE_EXCEPTION_STEPS_MAX): a line's own route has at most 50 steps (the wave's guard). */
export const LINE_STEPS_MAX = 50
export const TEMPLATE_NAME_MAX = 80
const MINUTES = /^\d{1,5}(?:\.\d{1,3})?$/

/** A decimal of the server as the field shows it: "12.500" → "12.5", null → "". */
export function minutesInputOf(value: string | null | undefined): string {
  const text = value?.trim() ?? ''
  if (!/^\d+(?:\.\d+)?$/.test(text)) return ''
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

/** What the field holds, as the server reads it: undefined for none, null for a value that is not minutes. */
export function minutesOut(text: string): string | undefined | null {
  const value = text.trim().replace(',', '.')
  if (value === '') return undefined
  return MINUTES.test(value) ? value : null
}

export function startBuilder(mode: BuilderMode, steps: readonly StartStep[], extras: { name?: string; forWhom?: 'MODEL' | 'CUSTOMER'; partyId?: string | null; fresh?: boolean } = {}): BuilderState {
  return {
    mode,
    steps: steps.map((step, index) => ({ key: `s${index}`, ...(mode === 'product' && step.stepId ? { stepId: step.stepId } : {}), departmentId: step.departmentId ?? '', minutes: minutesInputOf(step.minutes), fresh: extras.fresh === true })),
    name: extras.name ?? '',
    forWhom: extras.forWhom ?? 'MODEL',
    partyId: extras.partyId ?? null,
    reason: '',
    next: steps.length,
  }
}

// ---- changing the route ---------------------------------------------------------------------------------------------------------

/** A department's kind (PACKING, INSPECTION …); null: not known. */
export type KindOf = (departmentId: string) => string | null
export const kindOfLooks =
  (looks: readonly DeptLook[]): KindOf =>
  (departmentId) =>
    looks.find((look) => look.id === departmentId)?.kind ?? null

/** Where + puts a department: at the end, but before a last Packing step (unless it is Packing itself). */
export function endIndexFor(state: BuilderState, departmentId: string, kindOf: KindOf): number {
  const last = state.steps[state.steps.length - 1]
  return last && kindOf(departmentId) !== 'PACKING' && kindOf(last.departmentId) === 'PACKING' ? state.steps.length - 1 : state.steps.length
}

/** A department into the route: at `at` (a drop on a row), else where + puts it. */
export function addStep(state: BuilderState, departmentId: string, kindOf: KindOf, at?: number): BuilderState {
  const index = Math.max(0, Math.min(state.steps.length, at ?? endIndexFor(state, departmentId, kindOf)))
  const step: BuilderStep = { key: `s${state.next}`, departmentId, minutes: '', fresh: true }
  return { ...state, steps: [...state.steps.slice(0, index), step, ...state.steps.slice(index)], next: state.next + 1 }
}

/** A step to another place (drag, ↑ / ↓, Alt+↑ / Alt+↓); out of range: nothing. */
export function moveStep(state: BuilderState, from: number, to: number): BuilderState {
  if (from < 0 || from >= state.steps.length || to < 0 || to >= state.steps.length || from === to) return state
  const steps = [...state.steps]
  const [moved] = steps.splice(from, 1)
  steps.splice(to, 0, moved!)
  return { ...state, steps }
}

/** The order the sortable list hands back (its keys); a list that does not hold exactly the route's keys changes nothing. */
export function reorderSteps(state: BuilderState, keys: readonly string[]): BuilderState {
  if (keys.length !== state.steps.length) return state
  const byKey = new Map(state.steps.map((step) => [step.key, step]))
  const steps = keys.map((key) => byKey.get(key))
  return steps.every((step): step is BuilderStep => step !== undefined) && new Set(keys).size === keys.length ? { ...state, steps } : state
}

/** Take a step out. */
export function removeStep(state: BuilderState, index: number): BuilderState {
  if (index < 0 || index >= state.steps.length) return state
  return { ...state, steps: state.steps.filter((_, at) => at !== index) }
}

export function setMinutes(state: BuilderState, index: number, text: string): BuilderState {
  if (index < 0 || index >= state.steps.length) return state
  return { ...state, steps: state.steps.map((step, at) => (at === index ? { ...step, minutes: text.slice(0, 9) } : step)) }
}

/** "Start from a copy": the copied steps replace the route's (new rows: no step is kept). */
export function copySteps(state: BuilderState, steps: readonly Pick<RouteStep, 'departmentId' | 'minutes'>[]): BuilderState {
  return { ...state, steps: steps.map((step, index) => ({ key: `s${state.next + index}`, departmentId: step.departmentId, minutes: minutesInputOf(step.minutes), fresh: true })), next: state.next + steps.length }
}

export const setName = (state: BuilderState, name: string): BuilderState => ({ ...state, name: name.slice(0, NAME_MAX) })
export const setReason = (state: BuilderState, reason: string): BuilderState => ({ ...state, reason: reason.slice(0, REASON_MAX) })
export const setForWhom = (state: BuilderState, forWhom: 'MODEL' | 'CUSTOMER', partyId: string | null): BuilderState => ({ ...state, forWhom, partyId: forWhom === 'MODEL' ? null : partyId })

/** How often each department is in the route (the small "2 ×" beside it). */
export function countsOf(state: BuilderState): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const step of state.steps) if (step.departmentId) counts.set(step.departmentId, (counts.get(step.departmentId) ?? 0) + 1)
  return counts
}

// ---- the rules ---------------------------------------------------------------------------------------------------------------

export type RouteError = 'TOO_FEW' | 'LAST_NOT_PACKING' | 'DEPARTMENT_CLOSED'
export type RouteWarning = 'NO_QUALITY'

/**
 * The server's rules (D/product/routing/rules.ts routeProblems, the same codes): fewer than two steps · the last step is not of
 * kind PACKING · a closed department added new; the note: no step of kind INSPECTION.
 */
export function routeProblems(steps: readonly Pick<BuilderStep, 'departmentId' | 'fresh'>[], looks: readonly DeptLook[]): { errors: RouteError[]; warnings: RouteWarning[] } {
  const look = (id: string) => looks.find((entry) => entry.id === id)
  const errors: RouteError[] = []
  if (steps.length < 2) errors.push('TOO_FEW')
  const last = steps[steps.length - 1]
  if (!last || look(last.departmentId)?.kind !== 'PACKING') errors.push('LAST_NOT_PACKING')
  if (steps.some((step) => step.fresh && look(step.departmentId)?.closed === true)) errors.push('DEPARTMENT_CLOSED')
  const warnings: RouteWarning[] = steps.some((step) => look(step.departmentId)?.kind === 'INSPECTION') ? [] : ['NO_QUALITY']
  return { errors, warnings }
}

export interface BuilderIssue {
  readonly code: string
  readonly words: Words
}

/** What holds Save (errors), and the notes that do not: the route's rules, then the window's own. */
export function builderProblems(state: BuilderState, looks: readonly DeptLook[]): { errors: BuilderIssue[]; notes: BuilderIssue[] } {
  const rules = routeProblems(state.steps, looks)
  const errors: BuilderIssue[] = rules.errors.map((code) => ({ code, words: { key: `rule.${code}` } }))
  state.steps.forEach((step, index) => {
    if (!step.departmentId) errors.push({ code: 'NO_DEPARTMENT', words: { key: 'builder.error.NO_DEPARTMENT', params: { no: index + 1 } } })
    else if (minutesOut(step.minutes) === null) errors.push({ code: 'MINUTES_BAD', words: { key: 'builder.error.MINUTES_BAD', params: { no: index + 1 } } })
  })
  if ((state.mode === 'new' || state.mode === 'route') && !state.name.trim()) errors.push({ code: 'NAME_NEEDED', words: { key: 'builder.error.NAME_NEEDED' } })
  if ((state.mode === 'new' || state.mode === 'route') && state.forWhom === 'CUSTOMER' && !state.partyId) errors.push({ code: 'CUSTOMER_NEEDED', words: { key: 'builder.error.CUSTOMER_NEEDED' } })
  if (state.mode === 'line' && !state.reason.trim()) errors.push({ code: 'REASON_NEEDED', words: { key: 'builder.error.REASON_NEEDED' } })
  if (state.mode === 'line' && state.steps.length > LINE_STEPS_MAX) errors.push({ code: 'TOO_MANY', words: { key: 'builder.error.TOO_MANY', params: { max: LINE_STEPS_MAX } } })
  const notes: BuilderIssue[] = rules.errors.length === 0 && rules.warnings.includes('NO_QUALITY') ? [{ code: 'NO_QUALITY', words: { key: 'builder.note.NO_QUALITY' } }] : []
  const twice = state.steps.find((step, index) => index > 0 && step.departmentId !== '' && state.steps[index - 1]!.departmentId === step.departmentId)
  const twiceDept = twice ? looks.find((entry) => entry.id === twice.departmentId) : undefined
  if (twiceDept) notes.push({ code: 'TWICE_IN_A_ROW', words: { key: 'builder.note.twice', params: { name: twiceDept.dept.shortName } } })
  // Without minutes the work can start all the same; what it costs the plan is said here, where they are typed.
  const noMinutes = state.mode === 'structure' ? 0 : state.steps.filter((step) => minutesOut(step.minutes) === undefined).length
  if (noMinutes > 0 && rules.errors.length === 0) notes.push({ code: 'NO_MINUTES', words: { key: 'builder.note.noMinutes', params: { count: noMinutes } } })
  return { errors, notes }
}

/** Why Save is held: the first error's words; a save running; null: it saves. */
export function saveHeldOf(state: BuilderState, looks: readonly DeptLook[], busy: boolean): Words | null {
  if (busy) return { key: 'held.busy' }
  return builderProblems(state, looks).errors[0]?.words ?? null
}

// ---- what is sent -----------------------------------------------------------------------------------------------------------

/** The route's steps as sent: the department and, when typed, the minutes. */
export function stepsOut(state: BuilderState): StepOut[] {
  return state.steps.map((step) => {
    const minutes = minutesOut(step.minutes)
    return { departmentId: step.departmentId, ...(minutes ? { minutes } : {}) }
  })
}

/** `PUT …/routing/steps`: the whole product route; a kept step names its `stepId` (its depth survives), a new one does not. */
export function productBody(state: BuilderState, version: number): { version: number; steps: ProductStepOut[] } {
  const out = stepsOut(state)
  return { version, steps: state.steps.map((step, index) => ({ ...(step.stepId ? { stepId: step.stepId } : {}), ...out[index]! })) }
}

/** `POST …/routes` / `PUT …/routes/:id`: name, who it is for, the steps. */
export function routeBody(state: BuilderState): RouteBody {
  return { name: state.name.trim(), kind: state.forWhom, partyId: state.forWhom === 'CUSTOMER' ? state.partyId : null, steps: stepsOut(state) }
}

/** `PUT …/lines/:lineId/route-exception`: the steps and why (the line's version when it has one). */
export function lineBody(state: BuilderState, version: number | null): { version?: number; steps: StepOut[]; reason: string } {
  return { ...(version !== null ? { version } : {}), steps: stepsOut(state), reason: state.reason.trim() }
}

// ---- ready-made routes and "Start from a copy" -------------------------------------------------------------------------------

/** Why "Save as ready-made" is held: the route's rules, a name, a name used by another ready-made route (open or closed). */
export function templateHeldOf(state: BuilderState, name: string, templates: readonly RouteTemplate[], looks: readonly DeptLook[], busy: boolean): Words | null {
  if (busy) return { key: 'held.busy' }
  const rules = routeProblems(state.steps, looks).errors
  if (rules.length > 0) return { key: `rule.${rules[0]}` }
  const wanted = name.trim().toLowerCase()
  if (!wanted) return { key: 'builder.template.nameNeeded' }
  const same = templates.find((entry) => entry.name.trim().toLowerCase() === wanted)
  if (same) return { key: same.status === 'CLOSED' ? 'builder.template.nameClosed' : 'builder.template.nameTaken' }
  return null
}

export interface CopyOption {
  /** `tpl:<id>`, `prod:<styleId>`, `var:<styleId>:<routeId>`. */
  readonly value: string
  readonly name: string
  readonly steps: number
}

/** The choices of "Start from a copy": the OPEN ready-made routes, then each product's route and its model and customer routes. */
export function copyOptionsOf(templates: readonly RouteTemplate[], sources: readonly RouteSource[]): { templates: CopyOption[]; products: CopyOption[] } {
  return {
    templates: templates.filter((entry) => entry.status === 'OPEN').map((entry) => ({ value: `tpl:${entry.id}`, name: entry.name, steps: entry.steps.length })),
    products: sources.flatMap((product) => [
      { value: `prod:${product.styleId}`, name: `${product.code} ${product.name}`, steps: product.product.length },
      ...product.routes.map((route) => ({ value: `var:${product.styleId}:${route.id}`, name: `${product.code} ${product.name} · ${route.name}`, steps: route.steps.length })),
    ]),
  }
}

/** The steps a choice copies; null: the choice is not (or no longer) there. */
export function copyStepsOf(value: string, templates: readonly RouteTemplate[], sources: readonly RouteSource[]): readonly RouteStep[] | null {
  const [kind, first, second] = value.split(':')
  if (kind === 'tpl') return templates.find((entry) => entry.id === first)?.steps ?? null
  const product = sources.find((entry) => entry.styleId === first)
  if (!product) return null
  if (kind === 'prod') return product.product
  if (kind === 'var') return product.routes.find((route) => route.id === second)?.steps ?? null
  return null
}

// ---- the window's rows -----------------------------------------------------------------------------------------------------------

export interface PaletteRow {
  readonly id: string
  readonly dept: Department
  /** How often it is in the route now (0: not in it). */
  readonly count: number
  /** The mark "new": a department that is not on the floor (no floor screens yet), or one made in this window. */
  readonly fresh: boolean
}

/**
 * The departments to add: the open ones, in the factory's order. owr-s4-11 (look SP-10, prototype prod.js routeBuilder `pal` + DEPTS
 * `fresh`): the design marks every department that is not on the floor "new" (Design, Molding, Assembly), as the Route tab does
 * (route/model freshDepartmentsOf: not floorReady), and one made in this window too.
 */
export function paletteOf(state: BuilderState, looks: readonly DeptLook[], fresh: ReadonlySet<string>): PaletteRow[] {
  const counts = countsOf(state)
  const open = looks.filter((look) => !look.closed)
  // owr-s4-14c (S3 look W2-6b; prototype prod.js:240 DEPTS "the factory's ONE order of departments"): a structure's route lists the
  // departments in the flow's order; the other modes keep the factory's order as the server keeps it (seq).
  const ordered = state.mode === 'structure' ? flowOrderOf(open) : open
  return ordered.map((look) => ({ id: look.id, dept: look.dept, count: counts.get(look.id) ?? 0, fresh: fresh.has(look.id) || !look.floorReady }))
}

/**
 * owr-s4-14c (S3 look W2-6b) — the flow's order of the design (prototype prod.js:240 DEPTS): Design · Pattern · Cutting · Molding ·
 * Patch & print · Stitching · Assembly · Quality · Packing, by the departments' fixed numbers (lib/department FIXED_DEPARTMENTS: 7 · 1 ·
 * 2 · 8 · 3 · 4 · 9 · 5 · 6). A department made later (a number the flow does not name) follows, in the factory's order.
 */
export const FLOW_NUMBERS: readonly number[] = Object.freeze([7, 1, 2, 8, 3, 4, 9, 5, 6])

export function flowOrderOf<T extends Pick<DeptLook, 'dept'>>(looks: readonly T[]): T[] {
  const place = (look: T) => {
    const at = FLOW_NUMBERS.indexOf(look.dept.no)
    return at < 0 ? FLOW_NUMBERS.length : at
  }
  return looks.map((look, index) => ({ look, index })).sort((a, b) => place(a.look) - place(b.look) || a.index - b.index).map((entry) => entry.look)
}

export interface StepRow {
  readonly key: string
  readonly no: number
  readonly dept: Department | null
  readonly minutes: string
  readonly minutesBad: boolean
}

export function stepRowsOf(state: BuilderState, looks: readonly DeptLook[]): StepRow[] {
  return state.steps.map((step, index) => ({ key: step.key, no: index + 1, dept: looks.find((look) => look.id === step.departmentId)?.dept ?? null, minutes: step.minutes, minutesBad: minutesOut(step.minutes) === null }))
}

// ---- a refusal in words -----------------------------------------------------------------------------------------------------------

/** The refusal codes the server sends that this window says in its own words (the server's English is for logs). */
/**
 * The departments' (pd1, `refusal/<code>`: D/production/departments/rules.ts) and the routes' refusals. owb-pd8 (pd2, landed): the route
 * rules come as 400 with each code at `refusal/<code>` (TOO_FEW, LAST_NOT_PACKING, DEPARTMENT_CLOSED → the rule's words); a line's
 * ONLY_PRODUCTION_MANAGER 403, NOT_A_MODEL 400 (owr-s4-ec E23: after the print a change asks "Do it anyway…", no FROZEN refusal); NAME_TAKEN 409 means another thing by what was saved (a department, a route
 * of the revision, an open ready-made route).
 */
export const REFUSAL_CODES = [
  'NAME_EMPTY',
  'NAME_TAKEN',
  'FLOOR_FIXED',
  'CLOSED',
  'CODE_TAKEN',
  'PRINTED',
  'NOT_DRAFT',
  'ONLY_PRODUCTION_MANAGER',
  'NOT_A_MODEL',
  /* owb-pd-f1d (pd-f1b): a route an order line picked */ 'ROUTE_IN_USE',
  /* owr-s4-6b (D4; owr-s4-5 step 4): the factory's order of its departments */ 'ORDER_TWICE',
  'ORDER_UNKNOWN',
  'ORDER_MISSING',
  /* what happens in a department that is there already: WORK_BASKETS, WORK_ORDERS, WORK_ROUTES and WORK_LAST name what stands in the way */ 'WORK_CLOSED',
  'WORK_READY',
  'WORK_BASKETS',
  'WORK_ORDERS',
  'WORK_ROUTES',
  'WORK_RATES',
  'WORK_LAST',
] as const
const RULE_CODES: readonly string[] = ['TOO_FEW', 'LAST_NOT_PACKING', 'DEPARTMENT_CLOSED']
/** What a refused write was about: NAME_TAKEN says the department's, the route's or the ready-made route's words. */
export type RefusalAbout = 'department' | 'route' | 'template' | 'line'

/** Every code a refusal carries: its own, each issue's, the last part of each issue's path (`name/NAME_TAKEN`). */
export function refusalCodesOf(error: unknown): string[] {
  const value = error as { code?: unknown; issues?: ReadonlyArray<{ code?: unknown; path?: unknown }> } | null
  const codes: string[] = []
  if (typeof value?.code === 'string') codes.push(value.code)
  for (const issue of value?.issues ?? []) {
    if (typeof issue.code === 'string') codes.push(issue.code)
    const path = typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('/') : ''
    const last = path.split(/[/.]/).pop()
    if (last) codes.push(last)
  }
  return codes
}

/** What stands in the way, as the server names it (`refusal/names`: basket numbers, work orders, routes); null: it names nothing. */
function refusalNamesOf(error: unknown): string | null {
  const issues = (error as { issues?: ReadonlyArray<{ message?: unknown; path?: unknown }> } | null)?.issues ?? []
  const named = issues.find((issue) => (Array.isArray(issue.path) ? issue.path.join('/') : issue.path) === 'refusal/names')
  return typeof named?.message === 'string' ? named.message : null
}

/** A refused write in this web's words: a known refusal or rule code first, else by the kind of answer (conflict, forbidden …). */
export function refusalOf(error: unknown, about: RefusalAbout = 'department'): Words {
  const codes = refusalCodesOf(error)
  const known = codes.find((code) => (REFUSAL_CODES as readonly string[]).includes(code))
  if (known === 'NAME_TAKEN' && about === 'route') return { key: 'refusal.NAME_TAKEN_ROUTE' }
  if (known === 'NAME_TAKEN' && about === 'template') return { key: 'refusal.NAME_TAKEN_TEMPLATE' }
  if (known) {
    const names = refusalNamesOf(error)
    return names ? { key: `refusal.${known}`, params: { names } } : { key: `refusal.${known}` }
  }
  const rule = codes.find((code) => RULE_CODES.includes(code))
  if (rule) return { key: `rule.${rule}` }
  return { key: problemKeyOf(error) }
}
