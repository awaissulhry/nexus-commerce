import { z } from 'zod'

/**
 * Lighter schemas: the functions of a Zod schema stand once for all schemas of its class, not once in each schema.
 *
 * Zod 4.3 gives every schema some sixty functions of its own (`optional`, `max`, `parse` …), 8 to 12 KB each time, also for the steps between
 * (`z.string().trim().max(5)` makes three). The API describes all its requests and answers at its start, some 150,000 schemas: over a gigabyte that holds
 * nothing but the same functions again. Here each class (`ZodString`, `ZodObject` …) gets them on its prototype, before the first schema is made: a schema
 * that wants to keep its own copy finds that the place is taken, and the copy is let go. What a schema IS (its definition, its checks, how it reads a value:
 * `_zod`) is Zod's own, untouched; so are the functions that are not named here.
 *
 *   src/index.ts and src/background.ts import this file FIRST, and so does core/app.ts, for every test and the browser flow. A schema that was made before
 *   stays as heavy as it was, and works the same.
 *
 * A function that somebody puts on ONE schema later (`schema.parse = …`) is let go too, without a word: wrap the schema instead (`schema.refine(…)`).
 *
 * Written against the version below, and only for it: with another one this file does nothing, and says so in the log. Zod 4.6 does the same by itself: then
 * this file goes away (light-schemas.vitest.test.ts turns red and says so).
 */
export const FOR_ZOD = '4.3.6'

interface Made {
  readonly _zod: { readonly def: { readonly checks?: readonly unknown[]; readonly shape?: object } & Record<string, unknown> }
  readonly element?: unknown
  check(...checks: unknown[]): unknown
  clone(def?: unknown, params?: unknown): Made
  safeParse(value: unknown): { readonly success: boolean }
}
type Way = (this: Made, ...given: unknown[]) => unknown
type Ways = Readonly<Record<string, Way>>
type Call = (...given: unknown[]) => unknown

/** Zod by the names of its own functions, which these ways stand for. */
const zod = z as unknown as Readonly<Record<string, Call>>
const core = z.core as unknown as { readonly clone: Call; readonly createToJSONSchemaMethod: (...given: unknown[]) => Call; readonly globalRegistry: { add(schema: unknown, meta: unknown): void; get(schema: unknown): unknown }; readonly util: Readonly<Record<string, Call>> }

/** One more check: `.max(5)`. */
const checked = (check: Call): Way =>
  function (...given) {
    return this.check(check(...given))
  }
/** The same with something else in its definition: `.strict()`. */
const changed = (change: Call): Way =>
  function (...given) {
    return this.clone({ ...this._zod.def, ...(change(...given) as object) })
  }
/** Zod's own function with the schema as its first word: `.optional()` is `z.optional(schema)`. */
const by = (work: Call): Way =>
  function (...given) {
    return work(this, ...given)
  }
const byName = (names: readonly string[]): Ways => Object.fromEntries(names.map((name) => [name, by(zod[name]!)]))
const checkedByName = (names: readonly string[], from = zod): Ways => Object.fromEntries(names.map((name) => [name, checked((params) => from[name]!(params))]))
/** `callee`: what Zod leaves out of the stack of its error. */
const read = (name: 'parse' | 'parseAsync'): Way =>
  function way(value, params) {
    return zod[name]!(this, value, params, { callee: way })
  }

const EVERY: Ways = {
  check(...checks) {
    const { def } = this._zod
    const more = checks.map((check) => (typeof check === 'function' ? { _zod: { check, def: { check: 'custom' }, onattach: [] } } : check))
    return this.clone(core.util.mergeDefs!(def, { checks: [...(def.checks ?? []), ...more] }), { parent: true })
  },
  with(...checks) {
    return this.check(...checks)
  },
  clone: by(core.clone),
  brand() {
    return this
  },
  register(registry, meta) {
    ;(registry as typeof core.globalRegistry).add(this, meta)
    return this
  },
  toJSONSchema(params) {
    return core.createToJSONSchemaMethod(this, {})(params)
  },
  parse: read('parse'),
  parseAsync: read('parseAsync'),
  spa: by(zod.safeParseAsync!),
  ...byName(['safeParse', 'safeParseAsync', 'encode', 'decode', 'encodeAsync', 'decodeAsync', 'safeEncode', 'safeDecode', 'safeEncodeAsync', 'safeDecodeAsync']),
  refine: checked(zod.refine!),
  superRefine: checked((refinement) => zod.superRefine!(refinement)),
  overwrite: checked(zod.overwrite!),
  optional() {
    return zod.optional!(this)
  },
  exactOptional() {
    return zod.exactOptional!(this)
  },
  nullable() {
    return zod.nullable!(this)
  },
  nullish() {
    return zod.optional!(zod.nullable!(this))
  },
  nonoptional: by(zod.nonoptional!),
  array() {
    return zod.array!(this)
  },
  or(other) {
    return zod.union!([this, other])
  },
  and: by(zod.intersection!),
  transform(work) {
    return zod.pipe!(this, zod.transform!(work))
  },
  default: by(zod._default!),
  prefault: by(zod.prefault!),
  catch: by(zod.catch!),
  pipe(next) {
    return zod.pipe!(this, next)
  },
  readonly() {
    return zod.readonly!(this)
  },
  describe(description) {
    const copy = this.clone()
    core.globalRegistry.add(copy, { description })
    return copy
  },
  meta(...given) {
    if (given.length === 0) return core.globalRegistry.get(this)
    const copy = this.clone()
    core.globalRegistry.add(copy, given[0])
    return copy
  },
  isOptional() {
    return this.safeParse(undefined).success
  },
  isNullable() {
    return this.safeParse(null).success
  },
  apply(work) {
    return (work as Call)(this)
  },
}

const WORDS: Ways = {
  regex: checked(zod.regex!),
  includes: checked(zod.includes!),
  startsWith: checked(zod.startsWith!),
  endsWith: checked(zod.endsWith!),
  min: checked(zod.minLength!),
  max: checked(zod.maxLength!),
  length: checked(zod.length!),
  nonempty: checked((...given) => zod.minLength!(1, ...given)),
  normalize: checked(zod.normalize!),
  ...checkedByName(['lowercase', 'uppercase', 'trim', 'toLowerCase', 'toUpperCase', 'slugify']),
}
const FORMATS: Ways = {
  ...checkedByName(['email', 'url', 'jwt', 'emoji', 'guid', 'uuid', 'uuidv4', 'uuidv6', 'uuidv7', 'nanoid', 'cuid', 'cuid2', 'ulid', 'base64', 'base64url', 'xid', 'ksuid', 'ipv4', 'ipv6', 'cidrv4', 'cidrv6', 'e164']),
  ...checkedByName(['datetime', 'date', 'time', 'duration'], z.iso as unknown as typeof zod),
}
const NUMBERS: Ways = {
  gt: checked(zod.gt!),
  gte: checked(zod.gte!),
  min: checked(zod.gte!),
  lt: checked(zod.lt!),
  lte: checked(zod.lte!),
  max: checked(zod.lte!),
  int: checked((params) => zod.int!(params)),
  safe: checked((params) => zod.int!(params)),
  positive: checked((params) => zod.gt!(0, params)),
  nonnegative: checked((params) => zod.gte!(0, params)),
  negative: checked((params) => zod.lt!(0, params)),
  nonpositive: checked((params) => zod.lte!(0, params)),
  multipleOf: checked(zod.multipleOf!),
  step: checked(zod.multipleOf!),
  finite() {
    return this
  },
}
const LISTS: Ways = {
  min: checked(zod.minLength!),
  nonempty: checked((params) => zod.minLength!(1, params)),
  max: checked(zod.maxLength!),
  length: checked(zod.length!),
  unwrap() {
    return this.element
  },
}
const OBJECTS: Ways = {
  keyof() {
    return zod.enum!(Object.keys(this._zod.def.shape!))
  },
  catchall: changed((catchall) => ({ catchall })),
  passthrough: changed(() => ({ catchall: zod.unknown!() })),
  loose: changed(() => ({ catchall: zod.unknown!() })),
  strict: changed(() => ({ catchall: zod.never!() })),
  strip: changed(() => ({ catchall: undefined })),
  ...Object.fromEntries(['extend', 'safeExtend', 'merge', 'pick', 'omit'].map((name) => [name, by(core.util[name]!)])),
  partial(mask) {
    return core.util.partial!(z.ZodOptional, this, mask)
  },
  required(mask) {
    return core.util.required!(z.ZodNonOptional, this, mask)
  },
}
/** The other schemas of a text: each has the ways of a text, none of its formats. */
const OF_WORDS = /^Zod(StringFormat|CustomStringFormat|Email|GUID|UUID|URL|Emoji|NanoID|CUID2?|ULID|XID|KSUID|IPv[46]|MAC|CIDRv[46]|Base64(URL)?|E164|JWT|ISO(DateTime|Date|Time|Duration))$/
const OWN: Readonly<Record<string, Ways>> = { ZodString: { ...WORDS, ...FORMATS }, ZodNumber: NUMBERS, ZodNumberFormat: NUMBERS, ZodArray: LISTS, ZodObject: OBJECTS }

/** The ways of a class of schemas, by the class's name. */
export const waysOf = (name: string): Ways => ({ ...EVERY, ...(OF_WORDS.test(name) ? WORDS : OWN[name]) })

/** Gives each class its ways. Says why, when it does not; a class that has them already keeps them, and works. */
function lighten(): string | null {
  const { major, minor, patch } = z.core.version
  if (`${major}.${minor}.${patch}` !== FOR_ZOD) return `they are written for Zod ${FOR_ZOD}, and this is ${major}.${minor}.${patch}`
  try {
    for (const [name, made] of Object.entries(zod)) {
      // The classes of schemas; not the plain functions beside them, nor the errors.
      if (!/^Zod[A-Z]/.test(name) || typeof made !== 'function' || !('init' in made) || name.endsWith('Error')) continue
      for (const [way, work] of Object.entries(waysOf(name)))
        Object.defineProperty(made.prototype, way, {
          configurable: true,
          // Bound, as Zod's own are: `const { safeParse } = schema` goes on working.
          get(this: Made) {
            return work.bind(this)
          },
          // The copy Zod makes for this one schema: let go.
          set() {},
        })
    }
    return null
  } catch (error) {
    return (error as Error).message
  }
}

const why = lighten()
/** Whether the schemas of this process are light. */
export const LIGHT = why === null
// A heavy server works as well, and needs a gigabyte more: said once, where its owner looks.
if (why !== null) console.error(`factory-api: core/light-schemas is OFF, this process holds about 1 GB more: ${why}`)
