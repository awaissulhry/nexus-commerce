#!/usr/bin/env node
/**
 * `:has()` ratchet — the three shapes that made whole pages slow. Everything else `:has()` can do is free to use.
 *
 * WHY THIS EXISTS
 * Measured 2026-12-24 on the Ad Manager (100 rows of 51 columns, 30,700 elements): the browser spent 27 s on "which style
 * does each box get" while the page opened, 38 s in dark mode, and the page took no click meanwhile. Without some twenty
 * `:has()` selectors it spent about 2 s, on the same page and the same data. `:has()` is not slow to read; it is slow to
 * keep true. When an element comes or goes, the browser walks up from it and asks every ancestor that carries a `:has()`
 * question whether the answer changed. So the price is (how often a question is asked) × (how much hangs below it):
 *
 *   page     the question hangs on the page itself — `:root:has(…)`, `html:has(…)`, `body:has(…)`. The whole page is
 *            below it. In dark mode the root also carries some four hundred colour values that everything inherits.
 *            Instead: the part that is there says so on <html> while it is there (`lib/fabOnPage.ts` is the example).
 *   grid     any `:has()` in the DS grid's stylesheets. A table is thousands of cells, and it changes all the time.
 *            Instead: the grid marks what a cell holds (`grid/cellMarks.ts`), or the renderer sets a class.
 *   anything the question is about ANY element — `:has(*)`, `:has(:not(.x))`, `:has(.a:not(.b))` — so every element that
 *            comes or goes anywhere asks it; or it is asked OF any element (`> :has(.x)`: nothing before the `:has`); or
 *            its answer styles any element (`.a:has(.b) > div`): the browser keeps ONE list of what all the questions of a
 *            page can restyle, and one bare `div` in it makes every other question restyle every div. Measured at phone
 *            width: such a rule beside one `body:has(…)` cost 6 s, either of them alone about 1 s.
 *            Instead: name the class of the thing looked for, of the box it is in, and of the part that changes.
 *
 * It is a ratchet, not a ban: the files below keep what they had, a new stylesheet starts at zero. The selectors left in
 * the grid's own file sit on one small box (`.nds-cell-value`, the tick box) and ask about one named class or the focus;
 * measured, together they cost nothing.
 *
 *   node scripts/check-css-has-ratchet.mjs              # census
 *   node scripts/check-css-has-ratchet.mjs --check      # exit 1 if any file rose
 *   node scripts/check-css-has-ratchet.mjs --baseline   # after a file fell
 *   node scripts/check-css-has-ratchet.mjs --self-test
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import postcss from 'postcss'

const ROOT = new URL('..', import.meta.url).pathname
const BASELINE = join(ROOT, 'scripts/css-has-baseline.json')
const GLOBS = ['packages/ui/src', 'apps/web/src']
const GRID = 'packages/ui/src/grid/'

/** The text between the bracket at `open` and the one that closes it. */
function inside(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i)
  }
  return text.slice(open + 1)
}

/** Cut a selector where `at` says so, never inside brackets. */
function cut(text, at) {
  const parts = ['']
  let depth = 0
  for (const c of text) {
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    if (!depth && at.test(c)) parts.push('')
    else parts[parts.length - 1] += c
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}

/**
 * The shapes a selector has: a set of 'page' | 'grid' | 'anything'. `:where()`, `:is()` and `:global()` (CSS modules) hold
 * selectors of their own and are read as such; a `:not(:has(…))` is a question about the box it stands on.
 */
export function shapesOf(selector, file = '') {
  const shapes = new Set()
  if (!selector.includes(':has(')) return shapes
  if (file.startsWith(GRID)) shapes.add('grid')
  const boxes = cut(selector, /[\s>+~]/), asked = boxes.findIndex((box) => box.includes(':has(')), styled = boxes.at(-1)
  if (asked < boxes.length - 1 && !/[.#[]/.test(styled.replace(/:not\(.*/, ''))) shapes.add('anything')
  for (const box of boxes) {
    let own = box, named = false // `:global(.x):has(…)` stands on .x
    for (let hit; (hit = /:(where|is|global)\(/.exec(own)); ) {
      const held = inside(own, own.indexOf('(', hit.index))
      own = own.slice(0, hit.index) + own.slice(hit.index + hit[0].length + held.length + 1)
      named ||= /[.#[]/.test(held)
      for (const s of cut(held, /,/)) for (const shape of shapesOf(s)) shapes.add(shape)
    }
    if (!own.includes(':has(')) continue
    const name = own.replace(/:not\(.*|:has\(.*/, '')
    if (/^(:root|html|body)(?![\w-])/.test(name)) shapes.add('page')
    if (!named && !/^[\w-]|[.#[]/.test(name) && !name.startsWith(':root')) shapes.add('anything')
    for (const { index } of own.matchAll(/:has\(/g)) {
      const asks = inside(own, own.indexOf('(', index))
      if (asks.includes(':not(') || /(^|[\s,>+~])\*/.test(asks)) shapes.add('anything')
    }
  }
  return shapes
}

export function census(css, file = '') {
  const found = { page: 0, grid: 0, anything: 0 }
  postcss.parse(css).walkRules((rule) => { for (const s of rule.selectors) for (const shape of shapesOf(s, file)) found[shape]++ })
  return found
}

function selfTest() {
  const cases = [
    [':root:has([data-nds-fab]) .bar', '', 'page'],
    [':global(:root:has([data-nds-fab])) .bar', '', 'page'],
    [":where(:root:has([data-x='y'])) .pill", '', 'page'],
    ['.dark body:has(.shell)', '', 'page'],
    ['html:has(> body > .backdrop)', '', 'page'],
    ['.body:has(.x)', '', ''],
    ['.cell:not(:has(*))', '', 'anything'],
    ['.a > :not(:has(*), button)', '', 'anything'],
    ['.a > :has(.name)', '', 'anything'],
    ['.band :global(.head > .title):has(+ .slot)', '', ''],
    ['.head:has(> .actions .btn:not(.icon))', '', 'anything'],
    ['.head:has(> .actions) > div:first-child', '', 'anything'],
    ['.tile:has(.thumb) > :not(:first-child)', '', 'anything'],
    ['.row:has(.status) :is(.icon, .count)', '', ''],
    ['.radio:has(> .aside) .body', '', ''],
    ['.list:not(:has(> li))', '', ''],
    ['.cell:has(.tip)', 'packages/ui/src/grid/theme/grid.css', 'grid'],
    [':root:has(.x) .cell', 'packages/ui/src/grid/theme/grid.css', 'grid,page'],
    ['.cell[data-nds-tip]', 'packages/ui/src/grid/theme/grid.css', ''],
  ]
  const wrong = cases.filter(([s, f, want]) => [...shapesOf(s, f)].sort().join() !== want)
  for (const [s, f, want] of wrong) console.error(`✗ ${s}: ${[...shapesOf(s, f)].sort().join() || 'nothing'}, wanted ${want || 'nothing'}`)
  if (wrong.length) process.exit(1)
  console.log(`✓ :has() ratchet self-test: ${cases.length} selectors read right`)
}

const mode = process.argv[2] ?? '--census'
if (mode === '--self-test') { selfTest(); process.exit(0) }

const listed = (args) => execSync(`git ls-files ${args} -- ${GLOBS.map((g) => `"${g}"`).join(' ')}`, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.css'))
const files = {}
for (const file of new Set([...listed(''), ...listed('--others --exclude-standard')])) {
  if (!existsSync(join(ROOT, file))) continue
  const css = readFileSync(join(ROOT, file), 'utf8')
  if (!css.includes(':has(')) continue
  const found = Object.fromEntries(Object.entries(census(css, file)).filter(([, n]) => n))
  if (Object.keys(found).length) files[file] = found
}
const total = (shape) => Object.values(files).reduce((n, f) => n + (f[shape] ?? 0), 0)
const line = `page ${total('page')}, grid ${total('grid')}, anything ${total('anything')}`

if (mode === '--baseline') {
  writeFileSync(BASELINE, JSON.stringify({ note: 'Selectors with :has() in one of the three slow shapes (see the script header). This may only FALL. A file absent here is held at zero.', files: Object.fromEntries(Object.entries(files).sort()) }, null, 2) + '\n')
  console.log(`baseline written: ${line}`)
} else if (mode === '--census') {
  for (const [file, found] of Object.entries(files).sort()) console.log(`  ${file}: ${Object.entries(found).map(([k, n]) => `${k} ${n}`).join(', ')}`)
  console.log(line)
} else {
  const base = JSON.parse(readFileSync(BASELINE, 'utf8')).files
  const risen = Object.entries(files).flatMap(([file, found]) => Object.entries(found).filter(([shape, n]) => n > (base[file]?.[shape] ?? 0)).map(([shape, n]) => `${file}: ${shape} ${base[file]?.[shape] ?? 0} → ${n}`))
  if (risen.length) {
    console.error(`❌ :has() ratchet: ${risen.length} stylesheet(s) gained a selector that makes whole pages slow:`)
    for (const r of risen) console.error(`   ${r}`)
    console.error('\n   page: say it on <html> while the part is there (packages/ui/src/lib/fabOnPage.ts).')
    console.error('   grid: read a mark of the grid (packages/ui/src/grid/cellMarks.ts) or a class of the renderer.')
    console.error('   anything: name the class you look for, the box it is in and the part that changes; no `*`, no `:not()` inside `:has()`.')
    process.exit(1)
  }
  console.log(`✓ :has() ratchet: ${line} — no stylesheet rose`)
}
