import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * App CSS is global: in a built web every stylesheet a visit has loaded stays. A rule that also fits a part of another page changes that page
 * from then on, so a page is right alone and wrong after another one was open. Therefore:
 *
 *   1. ONE FILE FOR ONE NAME. The file that writes a rule with one class of ours in it (`.fw-x`, `.fw-x:hover`, `.nds-btn.fw-x > svg`) owns that
 *      class, and no second file writes such a rule. A state of a class (`.fw-x.is-late`) stands with the class. Two features that want the same
 *      name take two names: a feature's own beginning is long enough to be its own (`fw-plist-`, not `fw-pl-`).
 *   2. A RULE NAMES SOMETHING OF ITS OWN FILE. What a page changes on another part (`.fw-other`, `.nds-btn`, `.ag-cell`), it changes inside
 *      itself: `.fw-mine .nds-btn`, `.fw-mine .fw-other`. A rule with no class of ours at all fits every page.
 *   3. An animation (`@keyframes`) has one file too.
 *
 * Free are the FRAME files: those that every page of each of their doors loads from the start (the root's, the office's, the floor's and the
 * portal's layout import them), so nothing comes or goes with a visit. A part that a layout loads LATER (`import('…')`: a window that opens on
 * every page) brings its stylesheet when it opens: that one comes and goes. The test finds them by the imports; there is no list to keep.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
const DOORS = ['app/(office)/w/[company]/', 'app/(floor)/', 'app/(portal)/p/[party]/'] as const
/** A page with a door mark of its own: nothing else wears it. */
const OWN_DOOR = "[data-fw-door='portal-signin']"

type Files = ReadonlyMap<string, string>

function sourcesOf(): Files {
  const found = new Map<string, string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
      const path = posix.join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(css|tsx?)$/.test(path) && !/\.test\.tsx?$/.test(path)) found.set(path, readFileSync(join(SRC, path), 'utf8'))
    }
  }
  walk('')
  return found
}

/** The rules of a stylesheet: each selector alone, and the names of its animations. */
function rulesOf(css: string): { selectors: string[]; animations: string[] } {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors: string[] = []
  const animations: string[] = []
  const open: string[] = []
  let from = 0
  for (const { 0: mark, index } of text.matchAll(/'[^'\n]*'|"[^"\n]*"|[{};]/g)) {
    if (mark.length > 1) continue
    const before = text.slice(from, index).trim()
    if (mark === '{') {
      const animation = /^@(?:-webkit-)?keyframes\s+([\w-]+)/.exec(before)?.[1]
      if (animation) animations.push(animation)
      else if (!before.startsWith('@') && !open.some((outer) => outer.includes('keyframes'))) selectors.push(...splitted(before).flatMap((one) => branches(one)))
      open.push(before)
    } else if (mark === '}') open.pop()
    from = index + 1
  }
  return { selectors, animations }
}

/** `.a, :is(.b, .c) .d` → two: a comma inside brackets parts nothing. */
function splitted(selector: string): string[] {
  const parts = ['']
  let depth = 0
  for (const sign of selector) {
    if (sign === '(' || sign === '[') depth += 1
    if (sign === ')' || sign === ']') depth -= 1
    if (sign === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += sign
  }
  return parts.map((part) => part.trim().replace(/\s+/g, ' '))
}

/** `:is(.a, .b) .c` → `.a .c` and `.b .c`: each branch fits by itself, so each is a rule. (`:has(…)` asks for more and stays.) */
function branches(selector: string): string[] {
  const open = /:(?:is|where)\(/.exec(selector)
  if (!open) return [selector]
  const from = open.index + open[0].length
  let to = from
  for (let depth = 1; to < selector.length; to++) {
    if (selector[to] === '(') depth += 1
    if (selector[to] === ')' && --depth === 0) break
  }
  return splitted(selector.slice(from, to)).flatMap((inner) => branches(`${selector.slice(0, open.index)}${inner}${selector.slice(to + 1)}`))
}

/** Without what it leaves out: `.nds-btn:not(.fw-x)` fits every other button of the app. */
function withoutNots(selector: string): string {
  const open = selector.indexOf(':not(')
  if (open === -1) return selector
  let to = open + 5
  for (let depth = 1; to < selector.length; to++) {
    if (selector[to] === '(') depth += 1
    if (selector[to] === ')' && --depth === 0) break
  }
  return withoutNots(selector.slice(0, open) + selector.slice(to + 1))
}

/** The classes of ours in a selector, `[class*='fw-x-']` too. */
const namesIn = (selector: string): string[] => [...new Set([...withoutNots(selector).matchAll(/(?:\.|\[class[*^~|$]?=['"]?)(fw-[\w-]+)/g)].map((match) => match[1]!))]

/** The stylesheets that a file brings along: `later` with those of the parts it loads when they open. */
function stylesheetsBelow(files: Files, later: boolean) {
  const importsOf = new Map<string, string[]>()
  const reached = new Map<string, ReadonlySet<string>>()
  const imports = (file: string): string[] => {
    const known = importsOf.get(file)
    if (known) return known
    const text = (files.get(file) ?? '').replace(/^(?:import|export)\s+type\s+(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s+from\s*(['"])[^'"\n]*\1/gm, '')
    const found = [...text.matchAll(later ? /(?:\bfrom|\bimport|\bimport\s*\()\s*(['"])(\.[^'"\n]*)\1/g : /(?:\bfrom|\bimport)\s*(['"])(\.[^'"\n]*)\1/g)].flatMap(([, , name]) => {
      const base = posix.join(posix.dirname(file), name!)
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => files.has(path))
      return target ? [target] : []
    })
    importsOf.set(file, found)
    return found
  }
  return (file: string): ReadonlySet<string> => {
    let styles = reached.get(file)
    if (!styles) {
      const seen = new Set([file])
      for (const one of seen) if (!one.endsWith('.css')) for (const next of imports(one)) seen.add(next)
      styles = new Set([...seen].filter((one) => one.endsWith('.css')))
      reached.set(file, styles)
    }
    return styles
  }
}

function faultsOf(files: Files): string[] {
  const fromTheStart = stylesheetsBelow(files, false)
  const sometime = stylesheetsBelow(files, true)
  const everywhere = fromTheStart('app/layout.tsx')
  const pages = [...files.keys()].filter((file) => /^app\/.*page\.tsx$/.test(file) && !file.startsWith('app/design'))
  const layouts = DOORS.map((door) => ({ always: fromTheStart(`${door}layout.tsx`), some: new Set([`${door}layout.tsx`, ...pages.filter((page) => page.startsWith(door))].flatMap((file) => [...sometime(file)])) }))
  const isFrame = (file: string): boolean => everywhere.has(file) || (layouts.some(({ always }) => always.has(file)) && layouts.every(({ always, some }) => !some.has(file) || always.has(file)))

  const sheets = [...files].filter(([file]) => file.endsWith('.css')).map(([file, css]) => ({ file, ...rulesOf(css) }))
  const homes = new Map<string, Set<string>>()
  const writers = new Map<string, Set<string>>()
  const put = (map: Map<string, Set<string>>, name: string, file: string) => map.set(name, (map.get(name) ?? new Set()).add(file))
  for (const { file, selectors } of sheets)
    for (const selector of selectors) {
      const names = namesIn(selector)
      for (const name of names) put(writers, name, file)
      if (names.length === 1) put(homes, names[0]!, file)
    }
  const faults: string[] = []
  // The root's stylesheet comes first on every page: what it says about a part, the part's own file says after it.
  for (const [name, all] of homes) {
    const own = [...all].filter((file) => !everywhere.has(file))
    if (own.length > 1 && !own.every(isFrame)) faults.push(`.${name} has two files: ${own.sort().join(' and ')}`)
  }
  for (const { file, selectors } of sheets) {
    if (isFrame(file)) continue
    for (const selector of selectors) {
      if (selector.includes(OWN_DOOR)) continue
      const names = namesIn(selector)
      if (names.length === 0) faults.push(`${file}: ${selector} — names no class of ours: it fits every page`)
      else if (!names.some((name) => (homes.get(name) ?? writers.get(name)!).has(file))) faults.push(`${file}: ${selector} — names only classes of other files (${names.map((name) => [...(homes.get(name) ?? writers.get(name)!)].join(', ')).join('; ')})`)
    }
  }
  const animated = new Map<string, Set<string>>()
  for (const { file, animations } of sheets) for (const name of animations) put(animated, name, file)
  for (const [name, all] of animated) if (all.size > 1) faults.push(`@keyframes ${name} has two files: ${[...all].sort().join(' and ')}`)
  return faults.sort()
}

describe('every name has one stylesheet, and every rule stays at home', () => {
  const files = sourcesOf()

  it('the whole web', () => {
    expect([...files.keys()].filter((file) => file.endsWith('.css')).length).toBeGreaterThan(500)
    expect(faultsOf(files)).toEqual([])
  })

  /** A small web: two pages of the office, one stylesheet each, and the office's shell on both. */
  const web = (over: Readonly<Record<string, string>>): Files =>
    new Map(
      Object.entries({
        'app/layout.tsx': "import '../shell/base.css'\n",
        'shell/base.css': '.fw-plate { gap: 1px; }\nbutton { cursor: pointer; }\n',
        'app/(office)/w/[company]/layout.tsx': "import '../../../../shell/shell.css'\nimport '../../../../shell/menu.css'\n",
        'shell/shell.css': '.fw-bar .nds-btn { gap: 0; }\n.nds-rail { gap: 0; }\n.fw-menu { gap: 0; }\n',
        'shell/menu.css': '.fw-menu { color: red; }\n',
        'app/(office)/w/[company]/a/page.tsx': "import { A } from '../../../../../areas/a/A'\n",
        'app/(office)/w/[company]/b/page.tsx': "import '../../../../../areas/b/b.css'\n",
        'areas/a/A.tsx': "import './a.css'\nexport const A = 1\n",
        'areas/a/a.css': '.fw-plate, .fw-plate-row { gap: 2px; }\n:is(.fw-plate, .fw-plate-row) .nds-btn { gap: 2px; }\n',
        'areas/b/b.css': '.fw-desk { gap: 3px; }\n',
        ...over,
      }),
    )
  const b = (css: string) => faultsOf(web({ 'areas/b/b.css': css }))

  it('a small web without a fault: the root and the frame are free', () => {
    expect(faultsOf(web({}))).toEqual([])
  })
  it.each<[string, string, RegExp]>([
    ['the same name in two features', '.fw-plate { gap: 3px; }', /^\.fw-plate has two files: areas\/a\/a\.css and areas\/b\/b\.css$/],
    ['a state of another file’s name', '.fw-plate.is-late { gap: 3px; }', /^\.fw-plate has two files/],
    ['a name at the end of a list and in a media rule', '@media print { .fw-desk,\n.nds-tag.fw-plate > svg { gap: 3px; } }', /^\.fw-plate has two files/],
    ['a part of the design system alone', '.nds-btn { gap: 3px; }', /areas\/b\/b\.css: \.nds-btn — names no class of ours/],
    ['a bare state', '.fw-desk, .is-muted { gap: 3px; }', /b\.css: \.is-muted — names no class of ours/],
    ['an element', '@container x (min-width: 1px) { table td { gap: 3px; } }', /b\.css: table td — names no class of ours/],
    ['two names of another file', '.fw-plate .fw-plate-row { gap: 3px; }', /b\.css: \.fw-plate \.fw-plate-row — names only classes of other files/],
    ['the shell from a page', '@media print { .fw-menu { display: none; } }', /^\.fw-menu has two files/],
  ])('finds %s', (_label, css, fault) => {
    const found = b(css)
    expect(found.length, found.join('\n')).toBeGreaterThan(0)
    expect(found.some((line) => fault.test(line)), found.join('\n')).toBe(true)
  })
  it.each<[string, string]>([
    ['another part inside itself', '.fw-desk .fw-plate, .fw-desk > .nds-btn { gap: 3px; }'],
    ['the shell while this page is open', '.fw-bar:has(.fw-desk) { gap: 3px; }'],
    ['what only looks like it', "/* .fw-plate { } */\n.fw-desk::after { content: '.fw-plate { }'; }\n@keyframes fw-desk-in { from { opacity: 0; } }"],
    ['its own family by a part of the name', "[class*='fw-desk-tone-'] { gap: 3px; }\n.fw-desk-tone-red { gap: 3px; }"],
  ])('leaves alone: %s', (_label, css) => {
    expect(b(css)).toEqual([])
  })
  it('a window that the shell loads when it opens is no frame: its stylesheet comes and goes', () => {
    const shell = { 'app/(office)/w/[company]/layout.tsx': "import '../../../../shell/shell.css'\nimport '../../../../shell/menu.css'\nconst Ask = lazy(() => import('../../../../areas/ask/Ask'))\n", 'areas/ask/Ask.tsx': "import './ask.css'\n" }
    expect(faultsOf(web({ ...shell, 'areas/ask/ask.css': '.fw-ask { gap: 1px; }\n.nds-table td .nds-btn { gap: 1px; }\n' }))).toEqual(['areas/ask/ask.css: .nds-table td .nds-btn — names no class of ours: it fits every page'])
    expect(faultsOf(web({ ...shell, 'areas/ask/ask.css': '.fw-ask .nds-btn { gap: 1px; }\n' }))).toEqual([])
  })
  it('finds an animation with two files', () => {
    expect(faultsOf(web({ 'areas/a/a.css': '@keyframes fw-in { }\n.fw-plate { }', 'areas/b/b.css': '@keyframes fw-in { }\n.fw-desk { }' }))).toEqual(['@keyframes fw-in has two files: areas/a/a.css and areas/b/b.css'])
  })
})
