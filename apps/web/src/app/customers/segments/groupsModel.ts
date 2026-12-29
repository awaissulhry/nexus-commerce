/** Orders › Buyer groups — the rules of a group in words, the form, and what is sent. The rules are those the server can use (`customer-segment.service.ts`). Pure. */
import { count } from '../../channels/_lib/words'
import { amountError, typedCents, typedWhole } from '@/lib/typed-money'

export type Op = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains' | 'exists'
export interface Condition { field: string; op: Op; value?: unknown }
export interface Group { id: string; name: string; description: string | null; conditions: Condition[]; customerCount: number; lastCountedAt: string | null; createdAt: string }

type Kind = 'money' | 'number' | 'choice' | 'text' | 'day' | 'tag'
interface Fact { id: string; label: string; kind: Kind; choices?: ReadonlyArray<{ value: string; label: string }> }
/** How often and how lately somebody bought, as Nexus sorts them each night. */
export const BUYER_KINDS = [{ value: 'CHAMPION', label: 'Best buyers' }, { value: 'LOYAL', label: 'Come back often' }, { value: 'POTENTIAL', label: 'Could come back' }, { value: 'NEW', label: 'New' }, { value: 'ONE_TIME', label: 'Bought once' }, { value: 'AT_RISK', label: 'Stay away' }, { value: 'LOST', label: 'Lost' }] as const
export const FACTS: readonly Fact[] = [
  { id: 'totalSpentCents', label: 'Spent in all', kind: 'money' }, { id: 'totalOrders', label: 'Orders in all', kind: 'number' },
  { id: 'lastOrderAt', label: 'Last order', kind: 'day' }, { id: 'firstOrderAt', label: 'First order', kind: 'day' },
  { id: 'rfmLabel', label: 'Kind of buyer', kind: 'choice', choices: BUYER_KINDS }, { id: 'fiscalKind', label: 'Company or person', kind: 'choice', choices: [{ value: 'B2B', label: 'Company' }, { value: 'B2C', label: 'Person' }] },
  { id: 'riskFlag', label: 'Risk', kind: 'choice', choices: [{ value: 'LOW', label: 'Low' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HIGH', label: 'High' }] }, { id: 'tags', label: 'Tag', kind: 'tag' },
]
const NUMBERS = [{ value: 'gte', label: 'at least' }, { value: 'lte', label: 'at most' }, { value: 'gt', label: 'more than' }, { value: 'lt', label: 'less than' }, { value: 'eq', label: 'exactly' }] as const
const OPS: Record<Kind, ReadonlyArray<{ value: Op; label: string }>> = {
  money: NUMBERS, number: NUMBERS, day: [{ value: 'gte', label: 'in the last' }, { value: 'lte', label: 'longer ago than' }],
  choice: [{ value: 'in', label: 'is' }, { value: 'ne', label: 'is not' }, { value: 'exists', label: 'is known' }], text: [{ value: 'eq', label: 'is' }, { value: 'contains', label: 'contains' }],
  // "Is not" and "is known" never worked for a tag: the server left the rule out, and the group held every buyer.
  tag: [{ value: 'contains', label: 'is' }, { value: 'in', label: 'is one of' }],
}
export const factOf = (id: string): Fact => FACTS.find((one) => one.id === id) ?? { id, label: id, kind: 'text' }
export const opsOf = (field: string) => OPS[factOf(field).kind]

/** One rule in the form. `picked`: the ticked choices; `text`: what is typed. */
export interface Rule { key: string; field: string; op: Op; text: string; picked: string[] }
let made = 0
export const newRule = (field = 'totalSpentCents'): Rule => ({ key: `r${++made}`, field, op: opsOf(field)[0].value, text: '', picked: [] })
export function ruleOf(c: Condition): Rule {
  const { kind } = factOf(c.field), list = Array.isArray(c.value) ? c.value.map(String) : null, days = c.value && typeof c.value === 'object' && 'daysAgo' in c.value ? String((c.value as { daysAgo: number }).daysAgo) : null
  // A choice with "=" and one with "is one of" are the same rule now.
  const op = kind === 'choice' && (c.op === 'eq' || c.op === 'contains') ? 'in' : kind === 'tag' && c.op === 'eq' ? 'contains' : c.op
  return { ...newRule(c.field), op, text: days ?? (kind === 'money' ? String(Number(c.value ?? 0) / 100) : list ? list.join(', ') : c.value === undefined ? '' : String(c.value)), picked: list ?? (kind === 'choice' && c.value !== undefined ? [String(c.value)] : []) }
}
const list = (text: string) => [...new Set(text.split(',').map((one) => one.trim()).filter(Boolean))]
/** Cents for money, whole numbers for orders and days; undefined: no number, or money that reads two ways ("1.200" was 1.20 euro). */
const number = (kind: Kind, text: string): number | null | undefined => (kind === 'money' ? typedCents(text) : typedWhole(text))
/** The question of a sum that reads two ways ("1.200"), for the foot of the window; undefined when there is nothing to ask. */
export const ruleAsks = (rules: readonly Rule[]): string | undefined => rules.map((r) => (factOf(r.field).kind === 'money' && r.op !== 'exists' ? amountError(r.text, '') : undefined)).find(Boolean)
/** Why a rule is not ready; null: it is. */
export function ruleProblem(r: Rule): string | null {
  const { label, kind } = factOf(r.field)
  if (!opsOf(r.field).some((one) => one.value === r.op)) return `“${label}” cannot be asked this way any more. Choose again.`
  if (r.op === 'exists') return null
  if (kind === 'choice') return r.picked.length ? null : `Choose something for “${label}”.`
  if (kind === 'text' || kind === 'tag') return list(r.text).length ? null : `Write something for “${label}”.`
  if (typeof number(kind, r.text) === 'number') return null
  return (kind === 'money' && amountError(r.text, '')) || `“${label}” needs a number.`
}
export function conditionOf(r: Rule): Condition {
  const { kind } = factOf(r.field)
  if (r.op === 'exists') return { field: r.field, op: r.op }
  if (kind === 'choice') return { field: r.field, op: r.op, value: r.op === 'ne' ? r.picked[0] : r.picked }
  if (kind === 'day') return { field: r.field, op: r.op, value: { daysAgo: number(kind, r.text) ?? 0 } }
  if (kind === 'money') return { field: r.field, op: r.op, value: number(kind, r.text) ?? 0 }
  if (kind === 'number') return { field: r.field, op: r.op, value: number(kind, r.text) ?? 0 }
  return { field: r.field, op: r.op, value: r.op === 'in' ? list(r.text) : r.text.trim() }
}
/** "Spent in all at least €500", "Last order in the last 30 days", "Kind of buyer is Best buyers or New". */
export function ruleWords(c: Condition): string {
  const r = ruleOf(c), fact = factOf(c.field), op = opsOf(c.field).find((one) => one.value === r.op)?.label ?? r.op
  if (r.op === 'exists') return `${fact.label} ${op}`
  const value = fact.kind === 'choice' ? r.picked.map((one) => fact.choices?.find((x) => x.value === one)?.label ?? one).join(' or ') : fact.kind === 'day' ? `${r.text} ${r.text === '1' ? 'day' : 'days'}` : fact.kind === 'money' ? `€${count(Number(r.text))}` : list(r.text).join(' or ') || r.text
  return `${fact.label} ${op} ${value}`
}
export const whyHeld = (name: string, rules: readonly Rule[]): string | null => (!name.trim() ? 'Give the group a name first.' : rules.map(ruleProblem).find(Boolean) ?? null)
/** Rules that the server left out without a word until 25 December 2026: such a group held more buyers than it said. */
export const brokenRules = (g: Group): string[] => g.conditions.filter((c) => c.field === 'tags' && (c.op === 'ne' || c.op === 'exists')).map((c) => `Tag ${c.op === 'ne' ? `is not ${String(c.value)}` : 'is known'}`)
export interface Buyer { id: string; email: string | null; name: string | null; totalSpentCents: number; totalOrders?: number; lastOrderAt?: string | null; rfmLabel: string | null; tags?: string[] }
