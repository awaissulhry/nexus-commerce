import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { z } from 'zod'
import { anything, type Anything } from './stand-in'

/** One request of the web to the API and the reader (zod) its answer goes through. */
export interface WebRead {
  readonly method: string
  readonly path: string
  readonly reader: z.ZodType
  /** The file under the web's source and the function: `areas/people/everybody/api.ts readEverybody`. */
  readonly by: string
}
export interface WebReads {
  readonly reads: readonly WebRead[]
  /** Functions that take the API's client and name a reader, but asked for nothing with the stand-in (an upload that wants real bytes …). */
  readonly notReached: readonly string[]
  /** Files that ask the API and can not be loaded without a browser: nothing of them is looked at. */
  readonly notLoaded: readonly string[]
}

/** A read that asks for page after page is stopped here: the stand-in always has a next page. */
const MOST_REQUESTS = 12
const WAIT_MS = 50

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.ts') && !/\.test\.ts$|\.d\.ts$/.test(entry.name) ? [path] : []
  })

/**
 * What the web reads of the API: every exported function that takes the API's client (lib/api/client.ts, the floor's `floorRead` too) is
 * called once with a client that only writes down the address and the reader. A file that can not load outside the browser is left out, by name.
 */
export async function webReads(root: string): Promise<WebReads> {
  const reads: WebRead[] = []
  const notReached: string[] = []
  const notLoaded: string[] = []
  for (const file of sources(root)) {
    const source = readFileSync(file, 'utf8')
    if (!/\bschema\b/.test(source) || !/ApiClient|\bapi\b/.test(source)) continue
    let loaded: Record<string, unknown>
    try {
      loaded = (await import(pathToFileURL(file).href)) as Record<string, unknown>
    } catch {
      notLoaded.push(relative(root, file).split(sep).join('/'))
      continue
    }
    for (const [name, value] of Object.entries(loaded)) {
      if (typeof value !== 'function') continue
      const body = value.toString()
      if (!/\bapi\b|\bclient\b/.test(body)) continue
      const by = `${relative(root, file).split(sep).join('/')} ${name}`
      const before = reads.length
      let requests = 0
      const ask = (method: string, path: unknown, options: Anything): Promise<Anything> => {
        requests += 1
        if (requests > MOST_REQUESTS) return new Promise(() => undefined)
        if (options?.schema) reads.push({ method, path: String(path).split('?')[0]!, reader: options.schema as z.ZodType, by })
        return Promise.resolve(anything)
      }
      const client = {
        get: (path: unknown, options: Anything) => ask('GET', path, options),
        post: (path: unknown, options: Anything) => ask('POST', path, options),
        request: (method: string, path: unknown, options: Anything) => ask(method, path, options),
        bytes: async () => anything,
      }
      // What it is given besides the client: anything, else plain text, else a record.
      for (const given of [anything, 'x', { id: 'x' }]) {
        try {
          await Promise.race([Promise.resolve((value as Anything)(client, ...Array.from({ length: 6 }, () => given))).catch(() => undefined), new Promise((done) => setTimeout(done, WAIT_MS))])
        } catch {
          // It wants another kind of argument: the next one.
        }
        if (reads.length > before) break
      }
      if (reads.length === before && /\bschema\b/.test(body)) notReached.push(by)
    }
  }
  return { reads, notReached, notLoaded }
}
