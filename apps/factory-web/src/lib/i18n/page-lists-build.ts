import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/**
 * Which word lists the programs of each page read by themselves (`readsLists`, program-lists.ts), from the imports of its files. next.config.ts asks
 * at the build and hands the answer to page-lists.ts, so the server names them in the page itself: they come beside the programs, and the page can be
 * pressed when they are here. What a page imports only later (`import()`) brings its own when it comes.
 */
export interface PageLists {
  /** Every list once; a page names them by their place here. */
  readonly lists: readonly string[]
  /** `/w/[company]/sales/orders` → the places of its lists. */
  readonly pages: Readonly<Record<string, readonly number[]>>
}

/** `dynamic(() => import('…'))` (next/dynamic) is drawn with the page, by the server too: its lists are the page's. */
const DRAWN_AT_ONCE = /\bdynamic\(\s*(?:twice\(\s*)?\(\)\s*=>\s*import\(\s*['"](\.[^'"]+)['"]/g

interface Parsed {
  readonly imports: readonly string[]
  /** What `readsLists(…)` names, as written: `'orders'`, `CHANGE_LOG_NS`. */
  readonly names: readonly string[]
  readonly text: string
}
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm

/** The code without its comments (a quote mark in one would hide what stands after it); what stands in quotes stays as it is. */
const withoutComments = (text: string): string => text.replace(/('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_all, quoted: string | undefined) => quoted ?? '')

export function readProgramLists(src: string): { readonly of: (entries: readonly string[]) => ReadonlySet<string>; readonly unknown: readonly string[] } {
  const parsed = new Map<string, Parsed>()
  const fileOf = new Map<string, string | null>()
  const find = (from: string, path: string): string | null => {
    const base = resolve(dirname(from), path)
    let found = fileOf.get(base)
    if (found === undefined) fileOf.set(base, (found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((one) => /\.tsx?$/.test(one) && existsSync(one) && statSync(one).isFile()) ?? null))
    return found
  }
  const parse = (file: string): Parsed => {
    let known = parsed.get(file)
    if (!known) {
      const text = withoutComments(readFileSync(file, 'utf8'))
      const imports = [...text.matchAll(IMPORT), ...text.matchAll(DRAWN_AT_ONCE)].flatMap((hit) => find(file, hit[1]!) ?? [])
      const names = [...text.matchAll(/^readsLists\(([^)]*)\)/gm)].flatMap((hit) => hit[1]!.split(',').map((one) => one.trim()).filter(Boolean))
      parsed.set(file, (known = { imports, names, text }))
    }
    return known
  }
  const unknown: string[] = []
  /** The list a name stands for: written out, a constant of this file, or one it imports. */
  const listOf = (file: string, name: string, seen: ReadonlySet<string> = new Set()): string | null => {
    const written = /^'([\w-]+)'$/.exec(name)
    if (written) return written[1]!
    if (!/^\w+$/.test(name) || seen.has(`${file} ${name}`)) return null
    const { text } = parse(file)
    const own = new RegExp(`^(?:export )?const ${name}(?:: string)? = ('[\\w-]+'|\\w+)(?: as const)?\\s*(?://.*)?$`, 'm').exec(text)
    const next = new Set([...seen, `${file} ${name}`])
    if (own) return listOf(file, own[1]!, next)
    for (const hit of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
      const part = hit[1]!.split(',').map((one) => one.replace(/\/\*.*?\*\//g, '').trim().split(/\s+as\s+/)).find((one) => (one[1] ?? one[0]) === name)
      const from = part ? find(file, hit[2]!) : null
      if (part && from) return listOf(from, part[0]!, next)
    }
    return null
  }
  const own = new Map<string, readonly string[]>()
  const ownOf = (file: string): readonly string[] => {
    let lists = own.get(file)
    if (!lists)
      own.set(file, (lists = parse(file).names.flatMap((name) => {
        const list = listOf(file, name)
        if (list === null) unknown.push(`${relative(src, file)}: ${name}`)
        return list ?? []
      })))
    return lists
  }
  const of = (entries: readonly string[]): ReadonlySet<string> => {
    const seen = new Set<string>()
    const lists = new Set<string>()
    const queue = [...entries]
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      if (seen.has(file)) continue
      seen.add(file)
      for (const list of ownOf(file)) lists.add(list)
      queue.push(...parse(file).imports)
    }
    return lists
  }
  return { of, unknown }
}

/** Every page of `app/` with the files that make it: its own and the layouts around it. */
export function pagesOf(app: string): { readonly route: string; readonly files: readonly string[] }[] {
  const pages: { route: string; files: readonly string[] }[] = []
  const walk = (dir: string, around: readonly string[]) => {
    const here = readdirSync(dir, { withFileTypes: true })
    const layouts = [...around, ...here.filter((entry) => /^(layout|template)\.tsx$/.test(entry.name)).map((entry) => join(dir, entry.name))]
    if (here.some((entry) => entry.name === 'page.tsx')) {
      const parts = relative(app, dir).split(/[\\/]/).filter((part) => part !== '' && !/^\(.*\)$/.test(part))
      pages.push({ route: `/${parts.join('/')}`, files: [...layouts, join(dir, 'page.tsx')] })
    }
    for (const entry of here) if (entry.isDirectory()) walk(join(dir, entry.name), layouts)
  }
  walk(app, [])
  return pages
}

export function pageLists(src: string): PageLists {
  const { of } = readProgramLists(src)
  const lists: string[] = []
  const placeOf = (list: string) => (lists.includes(list) ? lists.indexOf(list) : lists.push(list) - 1)
  const pages = Object.fromEntries(pagesOf(join(src, 'app')).map(({ route, files }) => [route, [...of(files)].map(placeOf)]))
  return { lists, pages }
}
