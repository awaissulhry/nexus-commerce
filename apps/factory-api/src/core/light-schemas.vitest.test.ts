import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

/**
 * core/light-schemas gives the functions of a schema a place for all schemas of its class. A schema with functions of its own (made before that file is
 * loaded, here) and one without (made after) must be the same schema: every function there, and with every function the same next schema, the same reading
 * of a value and the same words of a refusal.
 */
const MAKE = {
  string: () => z.string(),
  text: () => z.string().trim().min(1).max(5),
  described: () => z.string().describe('words').max(5),
  email: () => z.email(),
  uuid: () => z.uuid(),
  url: () => z.url(),
  code: () => z.stringFormat('code', /^[A-Z]{2}$/),
  day: () => z.iso.date(),
  moment: () => z.iso.datetime(),
  number: () => z.number(),
  int: () => z.int(),
  bigint: () => z.bigint(),
  boolean: () => z.boolean(),
  date: () => z.date(),
  enum: () => z.enum(['a', 'b', 'c']),
  literal: () => z.literal(['a', 1]),
  array: () => z.array(z.number()),
  tuple: () => z.tuple([z.string(), z.number()]),
  record: () => z.record(z.string(), z.number()),
  map: () => z.map(z.string(), z.number()),
  set: () => z.set(z.string()),
  object: () => z.object({ a: z.string(), b: z.number().optional() }),
  strict: () => z.strictObject({ a: z.string(), b: z.number().optional() }),
  union: () => z.union([z.string(), z.number()]),
  either: () => z.discriminatedUnion('kind', [z.object({ kind: z.literal('x'), n: z.number() }), z.object({ kind: z.literal('y') })]),
  both: () => z.intersection(z.object({ a: z.string() }), z.object({ b: z.number() })),
  optional: () => z.string().optional(),
  nullable: () => z.string().nullable(),
  preset: () => z.string().default('a'),
  caught: () => z.number().catch(7),
  piped: () => z.string().transform((value) => value.length).pipe(z.number().max(3)),
  coerced: () => z.coerce.number(),
  readonly: () => z.object({ a: z.string() }).readonly(),
  lazy: () => z.lazy(() => z.string()),
  custom: () => z.custom<string>((value) => value === 'a'),
  unknown: () => z.unknown(),
  never: () => z.never(),
  null: () => z.null(),
} as const
type Name = keyof typeof MAKE
type Any = Record<string, unknown> & { safeParse(value: unknown): { success: boolean; data?: unknown; error?: { issues: unknown[] } } }
const NAMES = Object.keys(MAKE) as Name[]
const made = () => Object.fromEntries(NAMES.map((name) => [name, MAKE[name]()])) as unknown as Record<Name, Any>

const own = made()
const { FOR_ZOD, LIGHT, waysOf } = await import('./light-schemas')
const light = made()

const isSchema = (value: unknown): value is Any => value !== null && typeof value === 'object' && '_zod' in value
/** The functions a schema holds itself. */
const functionsOf = (schema: Any): string[] => Object.entries(Object.getOwnPropertyDescriptors(schema)).flatMap(([key, { value }]) => (typeof value === 'function' ? [key] : []))

const VALUES: readonly unknown[] = ['', 'a', ' a ', 'AB', 'abcdefgh', 'a@b.it', 'https://a.it', '2026-12-29', '2026-12-29T10:00:00Z', 'dd2959a7-1111-4111-8111-111111111111', 0, 1, -3, 2.5, 7n, true, null, undefined, new Date(0), [], [1, 2], ['a', 1], {}, { a: 'a' }, { a: 'a', b: 1 }, { a: 'a', b: 1, z: 1 }, { kind: 'x', n: 1 }, { kind: 'y' }, new Map([['a', 1]]), new Set(['a'])]
const plain = (value: unknown): unknown => (value instanceof Map || value instanceof Set ? [...value] : typeof value === 'bigint' ? `${value}n` : value)
const readings = (schema: Any) => VALUES.map((value) => { const read = schema.safeParse(value); return read.success ? { data: plain(read.data) } : { refused: read.error!.issues } })
const shape = (schema: Any) => { try { return z.toJSONSchema(schema as never, { unrepresentable: 'any', io: 'input' }) } catch (error) { return String(error) } }

/** What each function is given, where it needs something. */
const other = z.string()
const GIVEN: Readonly<Record<string, readonly unknown[]>> = {
  check: [(payload: { value: unknown; issues: unknown[] }) => { if (payload.value === 'a') payload.issues.push({ code: 'custom', message: 'not a', input: payload.value }) }], with: [], refine: [(value: unknown) => value !== 'a', { error: 'not a' }], superRefine: [(value: unknown, ctx: { addIssue(words: string): void }) => { if (value === 'a') ctx.addIssue('not a') }], overwrite: [(value: unknown) => value],
  or: [other], and: [other], transform: [(value: unknown) => [value]], default: ['a'], prefault: ['a'], catch: ['a'], pipe: [z.unknown()], describe: ['words'], meta: [{ title: 'words' }], apply: [(schema: { optional(): unknown }) => schema.optional()], register: [z.registry(), {}], regex: [/a/], includes: ['a'], startsWith: ['a'], endsWith: ['a'],
  min: [1], max: [2], length: [2], gt: [1], gte: [1], lt: [2], lte: [2], multipleOf: [2], step: [2], jwt: [], catchall: [other], extend: [{ c: other }], safeExtend: [{ c: other }], merge: [z.object({ c: other })], pick: [{ a: true }], omit: [{ a: true }],
}
/** They read a value; a reading is compared for every schema anyway. */
const READS = /^(parse|safeParse|spa|encode|decode|safeEncode|safeDecode)(Async)?$/

describe('a schema whose functions stand for all of its class', () => {
  it('is written for the version of Zod that is installed. Red after an update to 4.6 or later: Zod does it by itself then, take core/light-schemas.ts and this test away', () => {
    const { major, minor, patch } = z.core.version
    expect(`${major}.${minor}.${patch}`).toBe(FOR_ZOD)
    expect(LIGHT).toBe(true)
  })

  it.each([
    ['with another version of Zod', (real: typeof z) => ({ ...real, core: { ...real.core, version: { major: 4, minor: 99, patch: 0 } } }), /is OFF.* written for Zod 4\.3\.6, and this is 4\.99\.0/],
    ['when a class does not take them', (real: typeof z) => ({ ...real, ZodString: Object.assign(() => {}, { init: true, prototype: Object.freeze({}) }) }), /is OFF.*(extensible|define property)/],
  ])('%s it does nothing more, and says so once in the log; the process goes on', async (_, other, words) => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('zod', async (original) => ({ ...(await original<object>()), z: other(z) }))
    try {
      expect((await import('./light-schemas')).LIGHT).toBe(false)
      expect(said.mock.calls).toEqual([[expect.stringMatching(words)]])
    } finally {
      vi.doUnmock('zod')
      said.mockRestore()
    }
  })

  it.each(NAMES)('%s: has every function, few of its own, and reads every value the same', (name) => {
    const functions = functionsOf(own[name])
    expect(functions.length).toBeGreaterThan(40)
    expect(functions.filter((key) => typeof light[name][key] !== 'function')).toEqual([])
    const kept = functionsOf(light[name])
    expect(kept.length).toBeLessThan(18)
    expect(kept.filter((key) => key in waysOf(light[name].constructor.name))).toEqual([])
    expect(readings(light[name])).toEqual(readings(own[name]))
    expect(shape(light[name])).toEqual(shape(own[name]))
    expect((light[name].meta as () => unknown)()).toEqual((own[name].meta as () => unknown)())
  })

  it.each(NAMES)('%s: every function gives the same next schema, or the same refusal', (name) => {
    let compared = 0
    for (const key of functionsOf(own[name]).filter((one) => !READS.test(one))) {
      const next = (schema: Any) => {
        try {
          // Taken off its schema, as `const { optional } = schema`.
          const work = schema[key] as (...given: unknown[]) => unknown
          const answer = work(...(GIVEN[key] ?? []))
          return isSchema(answer) ? { kind: answer.constructor.name, same: answer === schema, shape: shape(answer), readings: readings(answer), meta: (answer.meta as () => unknown)() } : { answer: key === 'toJSONSchema' ? JSON.stringify(answer) : answer }
        } catch (error) {
          return { refused: (error as Error).message }
        }
      }
      expect(next(light[name]), key).toEqual(next(own[name]))
      compared++
    }
    expect(compared).toBeGreaterThan(25)
  })

  it('reads and refuses through each door the same, with the same error', async () => {
    const doors = ['parse', 'encode', 'decode', 'safeParse', 'safeEncode', 'safeDecode', 'parseAsync', 'encodeAsync', 'decodeAsync', 'safeParseAsync', 'safeEncodeAsync', 'safeDecodeAsync', 'spa']
    for (const name of ['text', 'strict', 'array', 'enum'] as const)
      for (const door of doors)
        for (const value of ['a', 'abcdefgh', { a: 'a' }, { z: 1 }, [1], ['x']]) {
          const through = async (schema: Any) => { try { return { answer: await (schema[door] as (given: unknown) => unknown)(value) } } catch (error) { return { name: (error as Error).name, message: (error as Error).message, kind: (error as Error).constructor.name } } }
          expect(JSON.stringify(await through(light[name])), `${name}.${door}`).toBe(JSON.stringify(await through(own[name])))
        }
    const trace = (schema: Any) => { try { (schema.parse as (given: unknown) => unknown)(1) } catch (error) { return (error as Error).stack!.split('\n').find((line) => line.includes(' at '))! } return '' }
    expect(trace(light.text), 'the error begins where the reading was asked for').toContain('light-schemas.vitest.test.ts')
  })

  it('weighs a third of the other at most', () => {
    setFlagsFromString('--expose_gc')
    const collect = runInNewContext('gc') as () => void
    const weigh = (): number => {
      const keep: unknown[] = []
      collect()
      const from = process.memoryUsage().heapUsed
      for (let i = 0; i < 3_000; i++) keep.push(z.string())
      collect()
      return (process.memoryUsage().heapUsed - from) / keep.length
    }
    const weight = weigh()
    // The functions a text holds itself, 82 of them, are 64 bytes each and as much again for their places.
    expect(weight).toBeGreaterThan(200)
    expect(weight).toBeLessThan(12_500 / 3)
  })
})
