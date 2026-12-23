import type { FactoryClient } from '@nexus/factory-db'

/**
 * Inside ONE transaction, the same question gets the same answer without asking the database again, until that transaction writes anything.
 *
 *   const reads = rememberReads(client)      // a client as any other; what it remembers begins and ends with each $transaction
 *   reads.$transaction((tx) => …)
 *
 * For an answer that is put together from many rules, each of which reads the line, the product and the revision for itself (the print's preview: half
 * of its questions were the same one again). The rules stay as they are.
 *
 * What makes it safe: only the model's own reads are remembered, by their whole question; any write, and any raw statement (a lock, a function: what
 * comes after one must be read anew), forgets all of it, when it starts and when it ends; a failed read is not kept; everybody gets a copy of their own.
 * It never reaches another transaction or another request; a transaction inside this one (a savepoint) shares its memory, so a write in there is seen out here.
 * NOT for a command that decides on what somebody else may change meanwhile without a lock: its test names every file that may use this.
 */
export function rememberReads(client: FactoryClient): FactoryClient {
  return new Proxy(client, {
    get(target, name) {
      const own = Reflect.get(target, name, target) as unknown
      if (name === '$transaction' && typeof own === 'function')
        return (work: unknown, options?: unknown) =>
          typeof work === 'function' ? (own as Call).call(target, (tx: FactoryClient) => (work as Call)(remembering(tx)), options) : (own as Call).call(target, work, options)
      return typeof own === 'function' ? (own as Call).bind(target) : own
    },
  })
}

type Call = (...args: unknown[]) => unknown
const READS: ReadonlySet<string> = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy'])

function remembering<Client extends object>(tx: Client, known = new Map<string, Promise<unknown>>()): Client {
  const delegates = new Map<string, unknown>()
  /** A write, or what may be one: nothing that was read before says anything about after. */
  const forgetting = (work: () => unknown): Promise<unknown> => {
    known.clear()
    return Promise.resolve(work()).finally(() => known.clear())
  }
  const delegateOf = (model: string, own: object): unknown => {
    let delegate = delegates.get(model)
    if (!delegate) {
      delegate = new Proxy(own, {
        get(target, name) {
          const call = Reflect.get(target, name, target) as unknown
          if (typeof call !== 'function' || typeof name !== 'string') return call
          if (!READS.has(name)) return (...args: unknown[]) => forgetting(() => (call as Call).apply(target, args))
          return (args?: unknown) => {
            const asked = questionOf(args)
            if (asked === null) return (call as Call).call(target, args)
            const key = `${model}.${name} ${asked}`
            let answer = known.get(key)
            if (!answer) {
              const fresh = Promise.resolve((call as Call).call(target, args))
              answer = fresh
              known.set(key, fresh)
              fresh.catch(() => known.get(key) === fresh && known.delete(key))
            }
            return answer.then(copyOf)
          }
        },
      })
      delegates.set(model, delegate)
    }
    return delegate
  }
  return new Proxy(tx, {
    get(target, name) {
      const own = Reflect.get(target, name, target) as unknown
      if (typeof name !== 'string') return own
      if (name === '$transaction' && typeof own === 'function')
        return (work: unknown, options?: unknown) => forgetting(() => (own as Call).call(target, typeof work === 'function' ? (inner: Client) => (work as Call)(remembering(inner, known)) : work, options))
      if (typeof own === 'function') return name.startsWith('$') ? (...args: unknown[]) => forgetting(() => (own as Call).apply(target, args)) : (own as Call).bind(target)
      return own !== null && typeof own === 'object' && typeof (own as { findMany?: unknown }).findMany === 'function' ? delegateOf(name, own) : own
    },
  })
}

const isPlain = (value: object): boolean => {
  const kind = Object.getPrototypeOf(value) as unknown
  return kind === Object.prototype || kind === null
}

/** The whole question as text; null: something in it that this does not know how to write, so it is asked as always. */
function questionOf(args: unknown): string | null {
  const write = (value: unknown): string => {
    if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return JSON.stringify(value)
    if (value === undefined) return 'undefined'
    if (typeof value === 'bigint') return `${value}n`
    if (value instanceof Date) return `Date(${value.getTime()})`
    if (Array.isArray(value)) return `[${value.map(write).join()}]`
    if (typeof value === 'object' && isPlain(value)) return `{${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}:${write(one)}`).join()}}`
    throw UNKNOWN
  }
  try {
    return write(args)
  } catch (error) {
    if (error === UNKNOWN) return null
    throw error
  }
}
const UNKNOWN = Symbol('a value of another kind')

/** Rows and lists anew for each reader, so nobody changes the answer of another; dates and amounts are never changed in place. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf)
  if (value === null || typeof value !== 'object' || !isPlain(value)) return value
  const copy = Object.create(Object.getPrototypeOf(value) as object | null) as Record<string, unknown>
  for (const [key, one] of Object.entries(value)) copy[key] = copyOf(one)
  return copy
}
