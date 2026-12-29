import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { EventHandler } from '../../../../factory-api/src/platform/outbox/dispatch'

/**
 * Every handler of the worker, built from the worker's own file (src/background.ts): its lists, in the order in which it starts them, each made by the
 * same factories with the same words. So the browser golden flow is followed by all that follows an act in production, and a handler that the worker
 * gains is here by itself. A form of the file that is not known here stops the stack: it is never left out in silence.
 */
export async function everyWorkerHandler(apiSrc: string, env: unknown): Promise<readonly EventHandler[]> {
  const source = readFileSync(`${apiSrc}background.ts`, 'utf8')
  const from = new Map<string, string>()
  for (const [, names, path] of source.matchAll(/^import \{([^}]+)\} from '(\.[^']+)'/gm)) {
    for (const name of names!.split(',')) from.set(name.replace(/^\s*type\s+/, '').trim().split(/\s+as\s+/).at(-1)!, path!)
  }
  const lists = new Map([...source.matchAll(/^const ([A-Z0-9_]*HANDLERS): readonly EventHandler\[\] = (.+)$/gm)].map((match) => [match[1]!, match[2]!]))
  const started = [.../startEventWorkers\(\{ kit, handlers: \[([^\]]*)\]/.exec(source)![1]!.matchAll(/\.\.\.(\w+)/g)].map((match) => match[1]!)
  if (started.length < 40) throw new Error(`the worker starts ${started.length} lists of handlers: background.ts is written in another way now, see _harness/handlers.ts`)
  const load = async (name: string): Promise<unknown> => {
    const path = from.get(name)
    if (!path) throw new Error(`"${name}" of the worker's handlers is not imported in background.ts by a name that is known here`)
    return ((await import(pathToFileURL(`${apiSrc}${path.slice(2)}.ts`).href)) as Record<string, unknown>)[name]
  }
  const { loadIndexers } = (await import(pathToFileURL(`${apiSrc}platform/search/registry.ts`).href).catch(() => ({}))) as { loadIndexers?: (root: string) => Promise<unknown> }
  const known: Record<string, unknown> = { env, SEARCH_INDEXERS: await (loadIndexers ?? ((await load('loadIndexers')) as (root: string) => Promise<unknown>))(apiSrc) }
  const all: EventHandler[] = []
  for (const list of started) {
    const text = lists.get(list)
    if (text === undefined) throw new Error(`the worker's list ${list} is not one line of background.ts any more, see _harness/handlers.ts`)
    for (const [, name] of text.replace(/\/\*.*?\*\//g, '').matchAll(/(\w+)\(/g)) known[name!] ??= await load(name!)
    const names = Object.keys(known)
    all.push(...(new Function(...names, `return ${text}`) as (...parts: unknown[]) => readonly EventHandler[])(...names.map((name) => known[name])))
  }
  return all
}
