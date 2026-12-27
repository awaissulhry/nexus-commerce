/**
 * The IF / THEN rules of the product file for Google and Meta (`FeedTransformRule`), in words and as the form of the window. Pure.
 * They came from the old page Marketing › Mapping. The file reads only rules for its title and its description, for all markets, of
 * "all channels" or Amazon: a rule for something else is shown with "Changes nothing", not hidden.
 */
export interface FeedRule {
  id: string; name: string; description: string | null; channel: string; marketplace: string | null; field: string; priority: number; enabled: boolean
  condition: { field: string; op: string; value?: unknown } | null
  action: { type?: string; value?: string; template?: string }
}
export interface FeedForm { name: string; field: string; when: boolean; ifField: string; op: string; ifValue: string; does: string; text: string; order: string }

export const TARGETS = [{ value: 'title', label: 'Title' }, { value: 'description', label: 'Description' }]
export const IF_FIELDS = [{ value: 'brand', label: 'Brand' }, { value: 'productType', label: 'Kind of product' }, { value: 'name', label: 'Name' }, { value: 'description', label: 'Description' }, { value: 'sku', label: 'SKU' }, { value: 'ean', label: 'EAN' }]
export const OPS = [
  { value: 'eq', label: 'is' }, { value: 'ne', label: 'is not' }, { value: 'contains', label: 'contains' }, { value: 'in', label: 'is one of' }, { value: 'exists', label: 'is filled in' },
  { value: 'lt', label: 'is less than' }, { value: 'lte', label: 'is at most' }, { value: 'gt', label: 'is more than' }, { value: 'gte', label: 'is at least' },
]
export const DOES = [{ value: 'append', label: 'Add behind it' }, { value: 'prepend', label: 'Add in front of it' }, { value: 'set', label: 'Write this instead' }, { value: 'template', label: 'Build it from our fields' }]
const label = (list: ReadonlyArray<{ value: string; label: string }>, value: string) => list.find((one) => one.value === value)?.label ?? value

export function ruleWords(rule: Pick<FeedRule, 'condition' | 'action' | 'field'>): string {
  const { condition: c, action } = rule
  const value = Array.isArray(c?.value) ? c.value.join(', ') : c?.value == null ? '' : String(c.value)
  const name = c ? label(IF_FIELDS, c.field) : ''
  const when = c?.field && c.op ? `If the ${/^[A-Z]{2,}$/.test(name) ? name : name.toLowerCase()} ${label(OPS, c.op)}${c.op === 'exists' ? '' : ` “${value}”`}` : 'For every product'
  const what = label(TARGETS, rule.field).toLowerCase()
  const then = action.type === 'append' ? `add “${action.value ?? ''}” behind the ${what}` : action.type === 'prepend' ? `add “${action.value ?? ''}” in front of the ${what}` : action.type === 'template' ? `the ${what} is “${action.template ?? ''}”` : `the ${what} is “${action.value ?? ''}”`
  return `${when}: ${then}.`
}
/** Why the file does not use this rule; null = it does. */
export function changesNothing(rule: Pick<FeedRule, 'channel' | 'marketplace' | 'field'>): string | null {
  if (!TARGETS.some((one) => one.value === rule.field)) return 'The file takes only rules for the title and the description.'
  if (rule.channel !== 'ALL' && rule.channel !== 'AMAZON') return `It was made for ${rule.channel === 'EBAY' ? 'eBay' : 'Shopify'}, and nothing there reads it.`
  return rule.marketplace ? `It was made for ${rule.marketplace} only, and the file has no market.` : null
}

export const EMPTY: FeedForm = { name: '', field: 'title', when: true, ifField: 'brand', op: 'eq', ifValue: '', does: 'append', text: '', order: '100' }
export function formOf(rule: FeedRule): FeedForm {
  const { condition: c, action } = rule
  return {
    name: rule.name, field: rule.field, when: !!c?.field, ifField: c?.field ?? 'brand', op: c?.op ?? 'eq', ifValue: Array.isArray(c?.value) ? c.value.join(', ') : c?.value == null ? '' : String(c.value),
    does: action.type ?? 'set', text: (action.type === 'template' ? action.template : action.value) ?? '', order: String(rule.priority),
  }
}
const NUMBERS = ['lt', 'lte', 'gt', 'gte']
const numberOf = (text: string) => Number(text.trim().replace(',', '.'))
/** What is missing, in words; null = it can be saved. */
export function problemOf(form: FeedForm): string | null {
  if (!form.name.trim()) return 'Give the rule a name.'
  if (form.when && form.op !== 'exists' && !form.ifValue.trim()) return 'Say with what the field is compared.'
  if (form.when && NUMBERS.includes(form.op) && !Number.isFinite(numberOf(form.ifValue))) return 'This comparison needs a number.'
  if (!form.text) return 'Write the text.'
  return /^\d{1,3}$/.test(form.order) ? null : 'The order is a number from 0 to 999.'
}
/** The rule for the server. A text stays a text, also "0451" or an EAN: only a comparison of size needs a number. */
export function bodyOf(form: FeedForm) {
  const text = form.ifValue.trim()
  const value = form.op === 'in' ? text.split(',').map((v) => v.trim()).filter(Boolean) : NUMBERS.includes(form.op) ? numberOf(text) : text
  return {
    name: form.name.trim(), field: form.field, priority: Number(form.order),
    condition: form.when ? { field: form.ifField, op: form.op, ...(form.op === 'exists' ? {} : { value }) } : null,
    action: form.does === 'template' ? { type: 'template', template: form.text } : { type: form.does, value: form.text },
  }
}
