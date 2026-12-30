import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/**
 * `import { Button } from '@nexus/ui/primitives'` names a list of the design system, and a program that reads a list brings all that is in it: the sign-in
 * page carried the tables and the charts. next.config.ts asks here, at the start of a build, in which file each name of a list lives, and Next takes it
 * from there (`modularizeImports`). So a page carries the parts it names, and what these need. The source stays as it is written.
 */
export const LISTS = ['primitives', 'components', 'patterns', 'grid', 'floor'] as const
/** How the files of the design system name its lists among themselves. No file of this app may use these words for something else (ui-files.vitest.test.ts). */
export const INSIDE = { primitives: ['../primitives', '../../primitives'], components: ['../components', '../../components'] } as const
/** The address of one file of the design system, for the build alone (next.config.ts, `resolveAlias`). */
export const UI_FILE = '@nexus/ui-file'
/** … and of what this app has in its place (lib/table): two small values beside the table, and the editor that a column names. */
export const OWN_FILE = '@nexus/ui-own'
const BESIDE_THE_TABLE = ['numericColumn', 'rowToneClass'] as const

const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1')
const OWN = /^export (?:declare |abstract |async )*(?:const|let|function\*?|class|enum|interface|type) (\w+)/gm

/** Each name of the list and the file that makes it. A name that the list gives in another word than its file has is left out: it stays with the list. */
export function filesOfList(list: string): ReadonlyMap<string, string> {
  const fileOf = (from: string, path: string): string => {
    const base = resolve(dirname(from), path)
    const found = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((one) => existsSync(one) && statSync(one).isFile())
    if (!found) throw new Error(`${relative(process.cwd(), from)} names ${path}: no such file`)
    return found
  }
  const known = new Map<string, ReadonlyMap<string, string>>()
  const read = (file: string): ReadonlyMap<string, string> => {
    const before = known.get(file)
    if (before) return before
    const names = new Map<string, string>()
    known.set(file, names)
    const text = withoutComments(readFileSync(file, 'utf8'))
    for (const hit of text.matchAll(OWN)) names.set(hit[1]!, file)
    for (const [, given, from] of text.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/gm)) {
      for (const one of given!.split(',')) {
        const [name, as] = one.trim().replace(/^type\s+/, '').split(/\s+as\s+/)
        if (!name || as) continue
        names.set(name, from?.startsWith('.') ? (read(fileOf(file, from)).get(name) ?? fileOf(file, from)) : file)
      }
    }
    for (const [, from] of text.matchAll(/^export\s+\*\s+from\s*['"](\.[^'"]+)['"]/gm)) for (const [name, at] of read(fileOf(file, from!))) if (!names.has(name)) names.set(name, at)
    return names
  }
  return read(list)
}

const OWN_VALUES = [`^(?:${BESIDE_THE_TABLE.join('|')})$`, `${OWN_FILE}/values`]
const LATER_EDITOR = { '^SelectPanelEditor$': `${OWN_FILE}/select-panel-editor` }
/** What the files of the design system take from the table's own file, and the editor they name in a column: only a table that is drawn needs the program. */
const BESIDE = {
  '../NexusGrid': { transform: Object.fromEntries([OWN_VALUES, ['^.*$', `${UI_FILE}/grid/NexusGrid`]]), skipDefaultConversion: true as const },
  '../editors/SelectPanelEditor': { transform: LATER_EDITOR, skipDefaultConversion: true as const },
  './SelectPanelEditor': { transform: LATER_EDITOR, skipDefaultConversion: true as const },
}

/** What next.config.ts hands to Next. `ui`: the source folder of the design system. */
export function uiFiles(ui: string): Record<string, { transform: Record<string, string>; skipDefaultConversion: true }> {
  const lists = Object.fromEntries(
    LISTS.flatMap((list) => {
      const byFile = new Map<string, string[]>()
      for (const [name, file] of filesOfList(join(ui, list, 'index.ts'))) if (!(BESIDE_THE_TABLE as readonly string[]).includes(name)) byFile.set(file, [...(byFile.get(file) ?? []), name])
      const transform = Object.fromEntries([...(list === 'grid' ? [OWN_VALUES] : []), ...[...byFile].map(([file, names]) => [`^(?:${names.join('|')})$`, `${UI_FILE}/${relative(ui, file).replace(/\.tsx?$/, '')}`])])
      const inside = list === 'primitives' || list === 'components' ? INSIDE[list] : []
      return [`@nexus/ui/${list}`, ...inside].map((name) => [name, { transform, skipDefaultConversion: true as const }])
    }),
  )
  return { ...lists, ...BESIDE }
}
