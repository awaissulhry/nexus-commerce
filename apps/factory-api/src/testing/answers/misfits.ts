import { z } from 'zod'

/**
 * Does the web's reader take what the API says it answers? Answers are made up from the API's own description (zod → JSON schema): the
 * usual one, and then the same with ONE change each — a null, each other word of a list, another kind, a part left out — and the real
 * reader parses each. A misfit is what the reader then refuses. Only the shape counts: a length, a pattern or a rule over several fields
 * is the reader's own business, and what the description leaves open (any value, any key) is never a misfit.
 */

interface Described {
  readonly $ref?: string
  readonly $defs?: Readonly<Record<string, Described>>
  readonly anyOf?: readonly Described[]
  readonly oneOf?: readonly Described[]
  readonly allOf?: readonly Described[]
  readonly type?: string | readonly string[]
  readonly const?: unknown
  readonly enum?: readonly unknown[]
  readonly format?: string
  readonly pattern?: string
  readonly minLength?: number
  readonly minimum?: number
  readonly exclusiveMinimum?: number
  readonly maximum?: number
  readonly items?: Described
  readonly prefixItems?: readonly Described[]
  readonly minItems?: number
  readonly properties?: Readonly<Record<string, Described>>
  readonly required?: readonly string[]
  readonly additionalProperties?: Described | boolean
  readonly propertyNames?: Described
}
/** `at` and `change`: where this answer differs from the usual one, and how; both empty on the usual one. */
interface Made {
  readonly value: unknown
  readonly at: string
  readonly change: string
}

const described = new WeakMap<z.ZodType, Described | null>()
function describe(answer: z.ZodType): Described | null {
  const known = described.get(answer)
  if (known !== undefined) return known
  let made: Described | null
  try {
    made = z.toJSONSchema(answer, { io: 'output', unrepresentable: 'any', reused: 'ref', cycles: 'ref' }) as Described
  } catch {
    made = null
  }
  described.set(answer, made)
  return made
}

/** Stands where the description says nothing (any value, or deeper than we look). */
const OPEN = Object.freeze({ open: true })
/** Records whose keys the description does not name: a key the reader misses there may well come. */
const openRecords = new WeakSet<object>()
const DEEPEST = 40

const FORMATS: Readonly<Record<string, string>> = { uuid: '0190f0e2-6666-7000-8000-000000000001', 'date-time': '2026-12-22T10:00:00.000Z', date: '2026-12-22', email: 'x@example.com', uri: 'https://example.com/x', time: '08:00:00' }
const TEXTS = ['x', 'A1', '1', '1.00', 'EUR', 'IT', 'it', '2026-12', '2026-12-22', '08:00', '#aabbcc', '00000000', 'x@example.com', 'https://example.com/x', '+390000000', '12345678901', 'a'.repeat(64)]
/** Free text the API may fill with anything: whether it is one of the reader's words nobody can say from here. */
const freeTexts = new Set<unknown>([...TEXTS, ...Object.values(FORMATS)])

function textOf(schema: Described): string {
  if (schema.format && FORMATS[schema.format]) return FORMATS[schema.format]!
  if (schema.pattern) {
    const pattern = new RegExp(schema.pattern, 'u')
    return TEXTS.find((text) => pattern.test(text)) ?? 'x'
  }
  return (schema.minLength ?? 0) > 1 ? 'a'.repeat(64) : 'x'
}

const usual = (value: unknown): Made => ({ value, at: '', change: '' })

/** [the usual value, then each with one change]. */
function made(schema: Described, root: Described, at: string, depth = 0): readonly [Made, ...Made[]] {
  if (schema.$ref !== undefined) {
    const target = schema.$ref === '#' ? root : root.$defs?.[schema.$ref.replace('#/$defs/', '')]
    return !target || depth > DEEPEST ? [usual(OPEN)] : made(target, root, at, depth + 1)
  }
  const kinds = schema.anyOf ?? schema.oneOf ?? (Array.isArray(schema.type) ? (schema.type as readonly string[]).map((type) => ({ ...schema, type })) : null)
  if (kinds) {
    // The usual one is the first that is not null.
    const [first, ...others] = [...kinds].sort((a, b) => Number(a.type === 'null') - Number(b.type === 'null')).map((kind) => made(kind, root, at, depth + 1))
    if (!first) return [usual(OPEN)]
    return [first[0], ...first.slice(1), ...others.flatMap(([value, ...rest], index) => [{ value: value.value, at, change: value.value === null ? 'is null' : `is of its kind ${index + 2}` }, ...rest])]
  }
  if (schema.allOf) return [usual(Object.assign({}, ...schema.allOf.map((part) => made(part, root, at, depth + 1)[0].value)))]
  if (schema.const !== undefined) return [usual(schema.const)]
  if (schema.enum) {
    const [first, ...others] = schema.enum
    return [usual(first), ...others.map((value) => ({ value, at, change: `is ${String(value)}` }))]
  }
  switch (schema.type) {
    case 'null':
      return [usual(null)]
    case 'boolean':
      return [usual(true)]
    case 'integer':
      return [usual(Math.max(schema.minimum ?? (schema.exclusiveMinimum ?? 0) + 1, Math.min(1, schema.maximum ?? 1)))]
    case 'number':
      return [usual(1)]
    case 'string':
      return [usual(textOf(schema))]
    case 'array': {
      if (schema.prefixItems) return [usual(schema.prefixItems.map((item) => made(item, root, `${at}[]`, depth + 1)[0].value))]
      const length = Math.max(1, schema.minItems ?? 1)
      const [first, ...others] = made(schema.items ?? {}, root, `${at}[]`, depth + 1)
      const list = (item: Made): Made => ({ ...item, value: Array.from({ length }, () => item.value) })
      return [list(first), ...others.map(list)]
    }
    case 'object':
      return schema.properties ? ofObject(schema, schema.properties, root, at, depth) : ofRecord(schema, root, at, depth)
    default:
      return [usual(OPEN)]
  }
}

function ofRecord(schema: Described, root: Described, at: string, depth: number): readonly [Made, ...Made[]] {
  const values = typeof schema.additionalProperties === 'object' ? made(schema.additionalProperties, root, `${at}.*`, depth + 1) : ([usual(OPEN)] as const)
  const keys = schema.propertyNames?.enum
  const [first, ...others] = values.map((entry): Made => {
    const record = Object.fromEntries((keys ?? ['x']).map((key) => [String(key), entry.value]))
    if (!keys) openRecords.add(record)
    return { ...entry, value: record }
  })
  return [first!, ...others]
}

function ofObject(schema: Described, properties: Readonly<Record<string, Described>>, root: Described, at: string, depth: number): readonly [Made, ...Made[]] {
  const parts = Object.entries(properties).map(([key, part]) => [key, made(part, root, `${at}.${key}`, depth + 1)] as const)
  const whole = Object.fromEntries(parts.map(([key, [first]]) => [key, first.value]))
  const changed = parts.flatMap(([key, [, ...others]]) => {
    const list: Made[] = others.map((other) => ({ ...other, value: { ...whole, [key]: other.value } }))
    if (schema.required?.includes(key)) return list
    const { [key]: _left, ...rest } = whole
    return [...list, { value: rest, at: `${at}.${key}`, change: 'is left out' }]
  })
  return [usual(whole), ...changed]
}

type Issue = z.core.$ZodIssue
const placeOf = (issue: Issue): string => issue.path.map((part) => (typeof part === 'number' ? '[]' : `.${String(part)}`)).join('')

/** What the reader wanted in words that do not change when a list of words gets longer; null: no matter of shape. */
function wantOf(issue: Issue): string | null {
  if (issue.code === 'invalid_type') return `wants ${issue.expected}`
  if (issue.code === 'invalid_value') return 'does not know that word'
  if (issue.code === 'unrecognized_keys') return `refuses ${issue.keys.join(', ')}`
  if (issue.code === 'invalid_union') return 'fits none of its kinds'
  return null
}

/** Whether the description says enough to blame the reader. */
function isSaid(answer: unknown, issue: Issue): boolean {
  let here: unknown = answer
  for (const part of issue.path) {
    if (here === OPEN) return false
    if (here === null || typeof here !== 'object') break
    if (openRecords.has(here) && !Object.hasOwn(here, part)) return false
    here = (here as Record<PropertyKey, unknown>)[part]
  }
  return here !== OPEN && !(issue.code === 'invalid_value' && freeTexts.has(here))
}

/** [place, what the reader wanted] of each thing the reader refuses in an answer. */
function refusals(reader: z.ZodType, answer: unknown): Map<string, string> {
  let result: ReturnType<typeof reader.safeParse>
  try {
    result = reader.safeParse(answer)
  } catch {
    return new Map() // a reader that works on the value (a transform) and met a made-up one
  }
  if (result.success) return new Map()
  return new Map(result.error.issues.flatMap((issue) => {
    const want = wantOf(issue)
    return want !== null && isSaid(answer, issue) ? [[placeOf(issue), want] as const] : []
  }))
}

/** Every misfit of one answer with one reader, in words: `always: .style wants object`, `.rows[].held is null: .rows[].held wants string`. */
export function misfitsOf(reader: z.ZodType, answer: z.ZodType): readonly string[] {
  const schema = describe(answer)
  if (!schema) return []
  const [first, ...changed] = made(schema, schema, '')
  const usually = refusals(reader, first.value)
  const found = new Set<string>()
  const refused = changed.map((one) => ({ one, said: refusals(reader, one.value) }))
  for (const [place, want] of usually) {
    // Another word at this very place that the reader does take: it fails only with this one.
    const taken = refused.some(({ one, said }) => one.at === place && !said.has(place))
    found.add(taken ? `${place} as it usually is: ${want}` : `always: ${place || 'the answer'} ${want}`)
  }
  for (const { one, said } of refused) for (const [place, want] of said) if (!usually.has(place)) found.add(`${one.at} ${one.change}: ${place === one.at ? '' : `${place} `}${want}`)
  return [...found]
}
