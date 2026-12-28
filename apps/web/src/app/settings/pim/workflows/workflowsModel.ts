/** Settings › Catalog set-up › Workflows — the steps a product goes through, the form, and what a change sends. Pure. */
import { CODE, codeFrom, codeProblem } from '../catalogWords'

export interface WorkflowRow { id: string; code: string; label: string; description: string | null; _count?: { stages: number; families: number } }
export interface StageRow { id: string; code: string; label: string; sortOrder: number; slaHours: number | null; isPublishable: boolean; isInitial: boolean; isTerminal: boolean }
/** A step in the form. `id`: it is there already. The first line is where a product begins; the last line can be the end. */
export interface Step { id?: string; key: string; code: string; label: string; hours: string; publish: boolean }

let made = 0
export const newStep = (label = '', hours = '', publish = false): Step => ({ key: `new-${++made}`, code: '', label, hours, publish })
/** A good beginning, as before: four steps. */
export const FIRST_STEPS = (): Step[] => [newStep('Draft'), newStep('In review', '24'), newStep('Approved', '12', true), newStep('Published', '', true)]
export const stepsOf = (stages: readonly StageRow[]): Step[] => [...stages].sort((a, b) => Number(b.isInitial) - Number(a.isInitial) || Number(a.isTerminal) - Number(b.isTerminal) || a.sortOrder - b.sortOrder)
  .map((one) => ({ id: one.id, key: one.id, code: one.code, label: one.label, hours: one.slaHours === null ? '' : String(one.slaHours), publish: one.isPublishable }))
export const stepCode = (step: Step): string => step.code || codeFrom(step.label)

export interface WorkflowForm { label: string; code: string; ownCode: boolean; description: string; steps: Step[]; ends: boolean }
export const newForm = (): WorkflowForm => ({ label: '', code: '', ownCode: false, description: '', steps: FIRST_STEPS(), ends: true })
export const formOf = (row: WorkflowRow, stages: readonly StageRow[]): WorkflowForm => ({ label: row.label, code: row.code, ownCode: true, description: row.description ?? '', steps: stepsOf(stages), ends: stages.some((one) => one.isTerminal) })
export const codeOf = (f: WorkflowForm): string => (f.ownCode ? f.code : codeFrom(f.label))
const hoursOf = (text: string): number | null => (text.trim() ? Number(text) : null)

export function whyHeld(f: WorkflowForm): string | null {
  if (!f.label.trim()) return 'Give it a name first.'
  if (!codeOf(f)) return 'Give it a code first.'
  if (codeProblem(codeOf(f))) return codeProblem(codeOf(f))!
  if (!f.steps.length) return 'It needs one step or more.'
  const empty = f.steps.findIndex((one) => !one.label.trim())
  if (empty >= 0) return `Step ${empty + 1} has no name.`
  if (f.steps.some((one) => !CODE.test(stepCode(one)))) return 'The name of each step needs a letter.'
  const codes = f.steps.map(stepCode), twice = f.steps.find((_, i) => codes.indexOf(codes[i]) !== i)
  if (twice) return `“${twice.label.trim()}” stands there twice.`
  const wrong = f.steps.find((one) => one.hours.trim() && !/^\d{1,4}$/.test(one.hours.trim()))
  return wrong ? `The hours of “${wrong.label.trim()}” are no number.` : null
}
export const createBody = (f: WorkflowForm) => ({
  code: codeOf(f), label: f.label.trim(), description: f.description.trim() || null,
  stages: f.steps.map((one, i) => ({ code: stepCode(one), label: one.label.trim(), sortOrder: i, slaHours: hoursOf(one.hours), isPublishable: one.publish, isInitial: i === 0, isTerminal: f.ends && i === f.steps.length - 1 && i > 0 })),
})
export interface Call { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: Record<string, unknown> }
/** What a changed workflow sends, step by step. The first and the last step stay who they are: the server never lets a workflow stand without its first step, not even for a moment. */
export function changeCalls(id: string, before: WorkflowForm, after: WorkflowForm): Call[] {
  const out: Call[] = [], old = new Map(before.steps.map((one, i) => [one.id, { one, i }])), kept = new Set(after.steps.flatMap((one) => one.id ?? []))
  if (after.label.trim() !== before.label.trim() || after.description.trim() !== before.description.trim()) out.push({ method: 'PATCH', path: `/workflows/${id}`, body: { label: after.label.trim(), description: after.description.trim() || null } })
  for (const one of before.steps) if (one.id && !kept.has(one.id)) out.push({ method: 'DELETE', path: `/workflow-stages/${one.id}` })
  after.steps.forEach((one, i) => {
    if (!one.id) { out.push({ method: 'POST', path: `/workflows/${id}/stages`, body: { code: stepCode(one), label: one.label.trim(), sortOrder: i, slaHours: hoursOf(one.hours), isPublishable: one.publish } }); return }
    const was = old.get(one.id)!, body: Record<string, unknown> = {}
    if (one.label.trim() !== was.one.label) body.label = one.label.trim()
    if (one.hours.trim() !== was.one.hours) body.slaHours = hoursOf(one.hours)
    if (one.publish !== was.one.publish) body.isPublishable = one.publish
    if (i !== was.i) body.sortOrder = i
    if (Object.keys(body).length) out.push({ method: 'PATCH', path: `/workflow-stages/${one.id}`, body })
  })
  return out
}
/** Why a step cannot move or go. A new workflow is free; in an old one the first and the last step stay. */
export const stepFixed = (f: WorkflowForm, i: number, isNew: boolean): string | null => (isNew ? (f.steps.length === 1 ? 'It needs one step or more.' : null) : i === 0 ? 'The first step stays: products begin there.' : f.ends && i === f.steps.length - 1 ? 'The last step stays: it is the end.' : null)
export const moved = (steps: readonly Step[], from: number, to: number): Step[] => { const next = [...steps]; const [one] = next.splice(from, 1); next.splice(to, 0, one); return next }
/** Where a new step comes in: before the end, when there is one. */
export const withStep = (f: WorkflowForm): Step[] => (f.ends && f.steps.length > 1 ? [...f.steps.slice(0, -1), newStep(), f.steps[f.steps.length - 1]] : [...f.steps, newStep()])
