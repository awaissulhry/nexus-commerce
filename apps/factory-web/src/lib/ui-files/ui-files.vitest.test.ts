import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filesOfList, INSIDE, LISTS, OWN_FILE, UI_FILE, uiFiles } from './ui-files-build'

const SRC = join(__dirname, '../..')
const UI = join(SRC, '../../../packages/ui/src')
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)).map((path) => join(SRC, path))
const NAMES = new Map(LISTS.map((list) => [`@nexus/ui/${list}`, filesOfList(join(UI, list, 'index.ts'))]))

describe('a page carries the parts of the design system that it names', () => {
  it('every name of a list has its file, and the build finds it', () => {
    for (const { transform } of Object.values(uiFiles(UI)))
      for (const path of Object.values(transform)) {
        const at = path.startsWith(OWN_FILE) ? join(SRC, 'lib/table', path.slice(OWN_FILE.length + 1)) : join(UI, path.slice(UI_FILE.length + 1))
        expect(['.ts', '.tsx'].some((end) => existsSync(`${at}${end}`)), path).toBe(true)
      }
    expect(NAMES.get('@nexus/ui/primitives')!.get('Button')).toBe(join(UI, 'primitives/Button.tsx'))
    // Through a list inside the list.
    expect(relative(UI, NAMES.get('@nexus/ui/grid')!.get('ChangeValue')!)).toMatch(/^grid\/renderers\/\w+\.tsx$/)
  })
  it('the short names of the lists are used inside the design system alone, and so that the build can follow them', () => {
    const short = [...Object.values(INSIDE).flat(), '../NexusGrid', '../editors/SelectPanelEditor', './SelectPanelEditor'].map((name) => `'${name}'`)
    expect(sources.filter((file) => short.some((name) => readFileSync(file, 'utf8').includes(`from ${name}`))).map((file) => relative(SRC, file))).toEqual([])
    const inside = readdirSync(UI, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    const wrong = inside.flatMap((path) =>
      [...readFileSync(join(UI, path), 'utf8').matchAll(/^(?:import|export) (type )?\{([^}]*)\} from '((?:\.\.\/)+(primitives|components))'/gm)].flatMap(([, type, given, , list]) =>
        type ? [] : given!.split(',').map((one) => one.trim()).filter((one) => one && !NAMES.get(`@nexus/ui/${list}`)!.has(one.replace(/^type\s+/, '').split(/\s+as\s+/)[0]!)).map((one) => `${path}: ${one}`)),
    )
    expect(wrong).toEqual([])
  })
  it('what the app takes from a list is written so that the build can follow it', () => {
    const wrong: string[] = []
    for (const file of sources) {
      const text = readFileSync(file, 'utf8')
      if (!text.includes("'@nexus/ui/")) continue
      const say = (what: string) => wrong.push(`${relative(SRC, file)}: ${what}`)
      for (const [, , type, given, list] of text.matchAll(/^(import|export) (type )?([^'"]*?) ?from '(@nexus\/ui\/(?:primitives|components|patterns|grid|floor))'/gm)) {
        if (type) continue
        const inside = /^\{([\s\S]*)\}$/.exec(given!)?.[1]
        if (inside === undefined) say(`"${given}" takes all of ${list}: name what is needed`)
        else {
          const names = inside.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').split(',').map((one) => one.trim()).filter(Boolean)
          // It would read the whole list for a word that is gone after the build.
          if (names.every((one) => one.startsWith('type '))) say(`only types of ${list}: write "import type { … }"`)
          for (const one of names) if (!NAMES.get(list!)!.has(one.replace(/^type\s+/, '').split(/\s+as\s+/)[0]!)) say(`${one} of ${list}: its file is not found (ui-files-build.ts)`)
        }
      }
      if (/^import '@nexus\/ui\/(?:primitives|components|patterns|grid|floor)'/m.test(text)) say('reads a whole list for nothing')
    }
    expect(wrong).toEqual([])
  })
})
