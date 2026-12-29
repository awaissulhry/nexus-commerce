/**
 * For tests: the database cannot save a change of these rows. Their transaction fails, as when the connection breaks half-way;
 * every other row is saved as always. Wrap the database a test's `vi.mock('../db.js')` hands out.
 */
export const brokenSave = { ids: new Set<string>() }

export function withBrokenSaves<T extends object>(database: T): T {
  const failing = (model: object) => new Proxy(model, {
    get: (target, method) => {
      const real = Reflect.get(target, method) as unknown
      if (typeof real !== 'function') return real
      return (args: { where?: { id?: unknown } } = {}, ...rest: unknown[]) => {
        if (/^(update|upsert|delete)/.test(String(method)) && brokenSave.ids.has(String(args.where?.id))) return Promise.reject(new Error('Server has closed the connection.'))
        return real.call(target, args, ...rest)
      }
    },
  })
  return new Proxy(database, {
    get: (target, property) => {
      const real = Reflect.get(target, property) as unknown
      if (property !== '$transaction' || !brokenSave.ids.size) return real
      return (work: unknown, ...rest: unknown[]) => (real as (...a: unknown[]) => unknown).call(target, typeof work !== 'function' ? work : (tx: object) =>
        (work as (tx: object) => unknown)(new Proxy(tx, { get: (t, p) => (['campaign', 'adGroup', 'adTarget'].includes(String(p)) ? failing(Reflect.get(t, p) as object) : Reflect.get(t, p)) })), ...rest)
    },
  })
}
