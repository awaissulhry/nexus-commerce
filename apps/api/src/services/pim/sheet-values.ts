/**
 * AM.1 — how a stored value becomes a CELL value, per shape. ONE copy, imported by the studio sheet,
 * the master sheet rows, readiness and the write router — the same derivation everywhere, so a slot
 * that reads `bulletPoints[2]` on one surface cannot read `bulletPoints[3]` on another.
 *
 * Pure and node-loadable. The store shapes it accepts (measured 2026-09-04):
 *   list    — a real array (`Product.bulletPoints String[]`, `bulletPointsOverride`), the wizard's
 *             legacy JSON-encoded string `'["a","b"]'` (`submission.service.ts:1259`), or a bare
 *             string (one item).
 *   measure — `{ value, unit }`, or a bare number (unit unknown — reported as null, never invented).
 *   scalar  — as stored.
 */
import type { SheetColumn } from './sheet-columns.service.js'
import { finding, type FindingRule, type ValueFinding } from './value-verdict.js'
import { isMoneyKey, moneyReadsTwoWays } from '../../lib/typed-money.js'

export type MeasureValue = { value: number | null; unit: string | null }

export function isBlankValue(v: unknown): boolean {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.every(isBlankValue)
  if (typeof v === 'object') {
    const m = v as Partial<MeasureValue>
    if ('value' in m || 'unit' in m) return isBlankValue(m.value)
    return Object.keys(v as object).length === 0
  }
  return false
}

/** A stored list in any of its shapes → an array, or null when there is nothing. */
export function readListValue(raw: unknown): unknown[] | null {
  if (raw === null || raw === undefined) return null
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (t === '') return null
    if (t.startsWith('[')) {
      try {
        const parsed = JSON.parse(t)
        if (Array.isArray(parsed)) return parsed
      } catch {
        /* a string that merely starts with "[" is one item */
      }
    }
    return [raw]
  }
  return [raw]
}

/** A stored measure in any of its shapes → `{ value, unit }`, or null when there is nothing. */
export function readMeasureValue(raw: unknown): MeasureValue | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const m = raw as Record<string, unknown>
    const value = m.value === null || m.value === undefined || m.value === '' ? null : Number(m.value)
    const unit = typeof m.unit === 'string' && m.unit ? m.unit : null
    if (value === null && unit === null) return null
    return { value: value !== null && Number.isFinite(value) ? value : null, unit }
  }
  const n = Number(raw)
  return Number.isFinite(n) ? { value: n, unit: null } : null
}

/**
 * Project a column's STORED value (the list, the measure, the scalar) onto what its cell shows:
 * slot `n` of a list is item `n-1`; a list column shows the array; a measure shows `{ value, unit }`.
 * `base` is the value stored under the column's base key (`slot.of` for a slot).
 */
export function projectCellValue(col: Pick<SheetColumn, 'shape' | 'slot'>, base: unknown, options: { preserveListPositions?: boolean } = {}): unknown {
  if (col.slot) {
    const list = readListValue(base)
    if (!list) return null
    const item = list[col.slot.index - 1]
    return item === undefined || item === null || item === '' ? null : item
  }
  if (col.shape === 'list') {
    const list = readListValue(base)
    if (!list) return null
    // A sheet will index this list into numbered cells. Publishing and ordinary list cells still omit blanks.
    if (options.preserveListPositions) return list
    const kept = list.filter((v) => !isBlankValue(v))
    return kept
  }
  if (col.shape === 'measure') return readMeasureValue(base)
  return base === undefined ? null : base
}

/**
 * The inverse for a SLOT write: the stored array with slot `index` set to `value`. Positions are
 * kept (an emptied slot becomes `''`) so nothing the operator typed moves — the outbound writer
 * compacts empties away (Owner ruling 2026-09-05: no gating between slots).
 */
export function withSlotValue(current: unknown, index: number, value: unknown): string[] {
  const list = (readListValue(current) ?? []).map((v) => (v === null || v === undefined ? '' : String(v)))
  while (list.length < index) list.push('')
  list[index - 1] = value === null || value === undefined ? '' : String(value)
  // Trailing empties carry no information; keep interior holes.
  while (list.length > 0 && list[list.length - 1] === '') list.pop()
  return list
}

/** Read a `path` out of a JSON bag (`platformAttributes.itemSpecifics.Marca`). */
export function readPath(bag: unknown, path: string[]): unknown {
  let cur: unknown = bag
  for (const p of path) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[p]
  }
  return cur
}

/** `parseSlotField('bulletPoints[3]')` → `{ base: 'bulletPoints', index: 3 }`; null for a plain field. */
export function parseSlotField(field: string): { base: string; index: number } | null {
  const m = /^(.+)\[(\d+)\]$/.exec(field)
  if (!m) return null
  const index = Number(m[2])
  if (!Number.isInteger(index) || index < 1) return null
  return { base: m[1], index }
}

// ────────────────────────────────────────────────────────────────────
// Shape-aware WRITE coercion (AM.1) — the inverse of the projections above
// ────────────────────────────────────────────────────────────────────

/** The column facts a write needs; a subset of `SheetColumn` so the route can pass what it holds. */
export interface ShapeWriteFacts {
  maxLength?: number
  maxBytes?: number
  validation?: Record<string, unknown>
  kind?: string
  key?: string
  label?: string
  /**
   * VT.1 (2026-09-13) added `'axes'`. It is NOT a writable shape - `coerceForShape` refuses it by name. It is here
   * so a column whose value is a structure cannot reach this writer by accident: the variation theme has ONE writer
   * (`PATCH /studio/projection` / `PATCH /studio/variation-axes`), and a bulk PATCH that tried to send it would
   * otherwise have been a type hole rather than a refusal an operator can read.
   */
  shape?: 'scalar' | 'list' | 'measure' | 'axes'
  cardinality?: { min: number; max: number | null }
  unitOptions?: string[]
  options?: string[]
  mode?: 'strict' | 'open'
}

export type ShapeWriteResult = { ok: true; value: unknown } | { ok: false; error: string }

/**
 * P1 (`value-verdict.ts`) — the write check split in two. `ok: false` only when the field's TYPE cannot hold the value
 * (a list to one value, text in a number, a malformed measure or record); every other rule (length, list, count,
 * format) is a FINDING on a value that is stored anyway, with the same sentence the old refusal used.
 */
export type StorageCheck = { ok: true; value: unknown; findings: ValueFinding[] } | { ok: false; error: string }

const named = (f: ShapeWriteFacts) => f.label ?? f.key ?? 'this field'

/**
 * Turn an incoming cell value into the STORED shape for its column, or refuse with a sentence.
 * Never coerces across shapes: an array into a scalar, a bare number into a measure, or a string
 * into a list is refused rather than stringified — a `"a,b"` or `"[object Object]"` in the bag is
 * silent corruption (b0's reading of the route, 2026-09-05). `null`/`''`/`undefined` always means
 * CLEAR and is accepted for every shape. A legacy JSON-encoded array string (`'["a","b"]'`, the
 * wizard's L.2 encoding) is accepted for a list, because imports still carry it.
 *
 * The STRICT form: any finding refuses, with its sentence. The writers the Owner's rule governs call `checkForStorage`.
 */
export function coerceForShape(facts: ShapeWriteFacts | undefined, raw: unknown): ShapeWriteResult {
  const checked = checkForStorage(facts, raw)
  if (checked.ok === false) return checked
  return checked.findings.length ? { ok: false, error: checked.findings[0].message } : { ok: true, value: checked.value }
}

export function checkForStorage(facts: ShapeWriteFacts | undefined, raw: unknown): StorageCheck {
  // VT.1 - a structure-valued column has no scalar/list/measure form to coerce INTO, so this writer refuses it
  // with a sentence instead of stringifying it. The refusal is the loud half of "one fact, one writer": the
  // variation theme is written by `PATCH /studio/projection` (channel) or `PATCH /studio/variation-axes` (master),
  // which is what `cell.value.write.endpoint` names on every cell.
  if (facts?.shape === 'axes') {
    return { ok: false, error: `${named(facts)} is set by the variation theme editor, not by a cell write.` }
  }
  const findings: ValueFinding[] = []
  const result = coerceShape(facts, raw, findings)
  if (result.ok === false) return result
  if (result.value === null || result.value === undefined) return { ok: true, value: result.value, findings }
  const value = result.value
  const rules = facts?.validation ?? {}
  const number = (key: string): number | undefined => typeof rules[key] === 'number' && Number.isFinite(rules[key]) ? rules[key] as number : undefined
  const flag = (rule: FindingRule, reason: string) => { findings.push(finding(rule, `${named(facts ?? {})} ${reason}`)) }
  if (Array.isArray(value)) {
    if (number('minItems') !== undefined && value.length < number('minItems')!) flag('count', `needs at least ${number('minItems')} values`)
    if (number('maxItems') !== undefined && value.length > number('maxItems')!) flag('count', `takes at most ${number('maxItems')} values`)
    if (rules.uniqueItems === true && new Set(value).size !== value.length) flag('format', 'requires distinct values')
  }
  const members = Array.isArray(value) ? value : facts?.shape === 'measure' ? [(value as MeasureValue).value] : [value]
  for (const member of members) {
    if (typeof member === 'string') {
      const max = facts?.maxLength ?? number('maxLength')
      if (max !== undefined && member.length > max) flag('length', `takes at most ${max} characters`)
      if (number('minLength') !== undefined && member.length < number('minLength')!) flag('length', `needs at least ${number('minLength')} characters`)
      if (facts?.maxBytes !== undefined && Buffer.byteLength(member, 'utf8') > facts.maxBytes) flag('length', `takes at most ${facts.maxBytes} UTF-8 bytes`)
      if (typeof rules.pattern === 'string') {
        try { if (!new RegExp(rules.pattern, 'u').test(member)) flag('format', 'does not match its configured format') }
        catch { flag('nexus', 'has an invalid validation pattern; correct the attribute definition before saving') }
      }
    }
    if (typeof member === 'number') {
      // JSON numbers cannot distinguish an unsafe integer from a rounded neighbouring integer.
      if (Number.isInteger(member) && !Number.isSafeInteger(member)) return { ok: false, error: `${named(facts ?? {})} is outside the safe whole-number range (-9007199254740991 to 9007199254740991).` }
      const min = number('minimum') ?? number('min'), max = number('maximum') ?? number('max')
      if (min !== undefined && member < min) flag('format', `must be at least ${min}`)
      if (max !== undefined && member > max) flag('format', `must be at most ${max}`)
      if (number('exclusiveMinimum') !== undefined && member <= number('exclusiveMinimum')!) flag('format', `must be greater than ${number('exclusiveMinimum')}`)
      if (number('exclusiveMaximum') !== undefined && member >= number('exclusiveMaximum')!) flag('format', `must be less than ${number('exclusiveMaximum')}`)
      const multiple = number('multipleOf')
      if (multiple !== undefined && (multiple <= 0 || Math.abs(member / multiple - Math.round(member / multiple)) > 1e-8)) flag('format', `must be a multiple of ${multiple}`)
    }
  }
  return { ok: true, value, findings }
}

function coerceShape(facts: ShapeWriteFacts | undefined, raw: unknown, findings: ValueFinding[]): ShapeWriteResult {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null }
  if (Array.isArray(facts?.validation?.recordFields)) {
    let records: unknown = raw
    if (typeof raw === 'string') { try { records = JSON.parse(raw) } catch { return { ok: false, error: `${named(facts)} needs a list of structured records` } } }
    if (!Array.isArray(records) || records.some(row => !row || typeof row !== 'object' || Array.isArray(row))) return { ok: false, error: `${named(facts)} needs a list of structured records` }
    const result: Record<string, unknown>[] = []
    for (const [index, rawRow] of records.entries()) {
      const row = { ...rawRow }
      for (const field of facts.validation.recordFields as Array<Record<string, any>>) {
        if (!field.key || !['text', 'number', 'boolean', 'select'].includes(field.kind)) return { ok: false, error: `${named(facts)} has an invalid record definition` }
        const value = row[field.key]
        // An incomplete record is stored and flagged (P1): the operator finishes it later.
        if (field.required && (value == null || value === '')) { findings.push(finding('format', `${named(facts)} record ${index + 1} needs ${field.label ?? field.key}`)); continue }
        if (value === undefined) continue
        const checked = checkForStorage({ label: `${named(facts)} record ${index + 1}: ${field.label ?? field.key}`, kind: field.kind,
          mode: field.options?.length ? 'strict' : 'open', options: field.options?.map((option: any) => option.value), validation: { minimum: field.min, maximum: field.max } }, value)
        if (checked.ok === false) return checked
        findings.push(...checked.findings)
        row[field.key] = checked.value
      }
      result.push(row)
    }
    const unique = facts.validation.uniqueBy
    if (typeof unique === 'string' && new Set(result.map(row => row[unique])).size !== result.length) findings.push(finding('format', `${named(facts)} needs distinct ${unique} values`))
    const sum = facts.validation.sum as { field?: string; total?: number } | undefined
    if (result.length && sum?.field && typeof sum.total === 'number' && Math.abs(result.reduce((total, row) => total + Number(row[sum.field!] ?? 0), 0) - sum.total) > 0.001) findings.push(finding('format', `${named(facts)} ${sum.field} values must total ${sum.total}`))
    return { ok: true, value: result }
  }
  const shape = facts?.shape ?? 'scalar'

  if (shape === 'list') {
    let items: unknown[] | null = null
    if (Array.isArray(raw)) items = raw
    else if (typeof raw === 'string' && raw.trim().startsWith('[')) items = readListValue(raw)
    if (!items) {
      return { ok: false, error: `${named(facts!)} takes a LIST of values — send an array, not one value` }
    }
    if (items.some(item => item !== null && typeof item === 'object')) {
      return { ok: false, error: `${named(facts!)} takes simple values; structured records cannot be converted to text` }
    }
    const cleaned: unknown[] = []
    for (const item of items) {
      if (isBlankValue(item)) continue
      if (facts?.kind === 'number' || facts?.kind === 'boolean') {
        const member = coerceShape({ ...facts, shape: 'scalar', mode: 'open' }, item, findings)
        if (member.ok === false) return member
        cleaned.push(member.value)
      } else cleaned.push(String(item).trim())
    }
    const max = facts?.cardinality?.max ?? null
    if (max !== null && cleaned.length > max) {
      findings.push(finding('count', `${cleaned.length} values — ${named(facts!)} takes at most ${max}`))
    }
    const min = facts?.cardinality?.min ?? 1
    if (cleaned.length < min) {
      findings.push(finding('count', `${cleaned.length} value${cleaned.length === 1 ? '' : 's'} — ${named(facts!)} needs at least ${min}`))
    }
    if (facts?.mode === 'strict' && facts.options && facts.options.length > 0) {
      for (const off of cleaned.filter((x) => !facts.options!.includes(String(x)))) {
        findings.push(finding('offList', `"${off}" is not one of the allowed values for ${named(facts)}`))
      }
    }
    return { ok: true, value: cleaned }
  }

  if (shape === 'measure') {
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: `${named(facts!)} is a measure — send { value, unit }, not a bare ${Array.isArray(raw) ? 'list' : typeof raw}` }
    }
    const m = raw as { value?: unknown; unit?: unknown }
    if (m.value != null && typeof m.value !== 'number' && typeof m.value !== 'string') {
      return { ok: false, error: `${named(facts!)} needs a numeric measure value` }
    }
    if (m.unit != null && typeof m.unit !== 'string') {
      return { ok: false, error: `${named(facts!)} needs a text unit code` }
    }
    let value: number | null = null
    if (m.value != null && !(typeof m.value === 'string' && m.value.trim() === '')) {
      const n = typeof m.value === 'number' ? m.value : Number(String(m.value).replace(',', '.'))
      if (!Number.isFinite(n)) return { ok: false, error: `"${String(m.value)}" is not a number for ${named(facts!)}` }
      value = n
    }
    const unit = typeof m.unit === 'string' && m.unit.trim() ? m.unit.trim() : null
    if (value === null && unit === null) return { ok: true, value: null }
    if (unit !== null && facts?.unitOptions && facts.unitOptions.length > 0 && !facts.unitOptions.includes(unit)) {
      findings.push(finding('format', `unit "${unit}" is not one of ${facts.unitOptions.join(', ')} for ${named(facts)}`))
    }
    if (value !== null && unit === null && facts?.unitOptions && facts.unitOptions.length > 0) {
      findings.push(finding('format', `${named(facts)} needs a unit (${facts.unitOptions.join(', ')})`))
    }
    return { ok: true, value: { value, unit } }
  }

  // scalar
  if (Array.isArray(raw)) return { ok: false, error: `${named(facts ?? {})} takes ONE value — a list was sent` }
  if (typeof raw === 'object') return { ok: false, error: `${named(facts ?? {})} takes ONE value — an object was sent` }
  let value = typeof raw === 'string' ? raw.trim() : raw
  if (value === '') return { ok: true, value: null }
  if (facts?.kind === 'number') {
    // A price of a file or a program: "1.200" is asked, `Number()` made 1.20 of it.
    const asked = isMoneyKey(facts.key) ? moneyReadsTwoWays(value) : null
    if (asked) return { ok: false, error: `${named(facts)}: ${asked}` }
    if (typeof value === 'boolean' || !Number.isFinite(Number(value))) return { ok: false, error: `${named(facts)} needs a number` }
    value = Number(value)
  }
  if (facts?.kind === 'boolean') {
    if (value === 'true') value = true
    if (value === 'false') value = false
    if (typeof value !== 'boolean') return { ok: false, error: `${named(facts)} needs Yes or No` }
  }
  if (facts?.mode === 'strict' && facts.options && facts.options.length > 0 && !facts.options.includes(String(value))) {
    findings.push(finding('offList', `"${String(value)}" is not one of the allowed values for ${named(facts)}`))
  }
  return { ok: true, value }
}
