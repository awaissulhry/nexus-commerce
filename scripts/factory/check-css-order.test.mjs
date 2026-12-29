// check-css-order.mjs, proven on a small made-up web: what is a fault, and what is not.
// Run: node --test scripts/factory/check-css-order.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-css-order.mjs', import.meta.url))
const made = []
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

/** A shared hint and a page that wears it, the design system's card, and a stylesheet of the root that is always first. */
const WEB = {
  'apps/factory-web/src/app/layout.tsx': "import '../shell/base.css'\nexport default function Root() { return <html /> }\n",
  'apps/factory-web/src/shell/base.css': '.fw-late { color: black; }\n',
  'apps/factory-web/src/areas/shared/hint.css': '.fw-hint { color: grey; margin: 0; }\n',
  'apps/factory-web/src/areas/bills/bills.css': '.fw-late { color: red; }\n',
  'apps/factory-web/src/areas/bills/Bills.tsx': 'export const Bills = () => <p className="fw-late">1 May</p>\n',
  'packages/ui/src/components/index.ts': "export { Card } from './Card'\n",
  'packages/ui/src/components/Card.tsx': "export function Card({ tight, tone = 'plain', className, children }) {\n  return <div className={['nds-card', `tone-${tone}`, tight && 'tight', className].filter(Boolean).join(' ')}>{children}</div>\n}\n",
  'packages/ui/src/components/card.css': '.nds-card { gap: 8px; }\n.nds-card.tight { gap: 2px; }\n.nds-card.tone-red { color: red; }\n',
}
function guard(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'css-order-'))
  made.push(root)
  for (const [path, text] of Object.entries({ ...WEB, ...over })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(root, 'node_modules'))
  const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
  return { status: run.status, said: `${run.stdout}${run.stderr}` }
}
const page = (tsx, css = WEB['apps/factory-web/src/areas/bills/bills.css'], over = {}) => guard({ 'apps/factory-web/src/areas/bills/Bills.tsx': tsx, 'apps/factory-web/src/areas/bills/bills.css': css, ...over })
const both = (what) => `export const Bills = ({ late, tone }) => <p className=${what}>1 May</p>\n`

describe('check-css-order', () => {
  it('two files that say different things about two elements: no fault', () => {
    const run = guard()
    assert.equal(run.status, 0, run.said)
    assert.match(run.said, /^check-css-order: ok/)
  })

  for (const [name, what] of [
    ['a text', '"fw-hint fw-late"'],
    ['a choice', "{late ? 'fw-hint fw-late' : 'fw-hint'}"],
    ['a template', "{`fw-hint ${late ? 'fw-late' : ''}`}"],
    ['a word in a template', '{`fw-hint fw-la${tone}`}'],
    ['a list that is joined', "{['fw-hint', late && 'fw-late'].filter(Boolean).join(' ')}"],
  ])
    it(`finds two classes on one element: ${name}`, () => {
      const run = page(both(what))
      assert.equal(run.status, 1, run.said)
      assert.match(run.said, /1 pair\(s\)/)
      assert.match(run.said, /areas\/bills\/bills\.css:1 {2}\.fw-late\n.*areas\/shared\/hint\.css:1 {2}\.fw-hint\n.*color: red \/ grey/)
    })

  it('finds a class behind a constant, a function, and one that is handed down to a part', () => {
    for (const text of [
      "const LOOK = { late: 'fw-late' }\nexport const Bills = () => <p className={`fw-hint ${LOOK.late}`} />\n",
      "const look = (late) => (late ? 'fw-late' : '')\nexport const Bills = () => <p className={`fw-hint ${look(true)}`} />\n",
      'const Hint = ({ className }) => <p className={`fw-hint ${className}`} />\nexport const Bills = () => <Hint className="fw-late" />\n',
      'const Hint = (props) => <p className={`fw-hint ${props.className}`} />\nconst Line = ({ className }) => <Hint className={className} />\nexport const Bills = () => <Line className="fw-late" />\n',
    ])
      assert.equal(page(text).status, 1, text)
  })
  it('finds a part of the design system under a class of the page', () => {
    const run = page("import { Card } from '@nexus/ui/components'\nexport const Bills = () => <Card className=\"fw-bill\" />\n", '.fw-bill { gap: 4px; }\n')
    assert.equal(run.status, 1, run.said)
    assert.match(run.said, /\.fw-bill\n.*packages\/ui\/src\/components\/card\.css:1 {2}\.nds-card/)
  })
  it('finds it inside another element of the same part, on a phone, and in a value of its own', () => {
    assert.equal(page('export const Bills = () => <ul className="fw-list"><li className="fw-hint fw-late" /></ul>\n', '.fw-list .fw-late { color: red; }\n', { 'apps/factory-web/src/areas/shared/hint.css': '.fw-list .fw-hint { color: grey; }\n' }).status, 1)
    assert.equal(page(both('"fw-hint fw-late"'), '@media (max-width: 700px) { .fw-late { margin-top: 4px; } }\n').status, 1)
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { --fw-ink: red; }\n', { 'apps/factory-web/src/areas/shared/hint.css': '.fw-hint { --fw-ink: grey; }\n' }).status, 1)
  })

  it('leaves alone what no order can turn', () => {
    const fine = [
      ['one class more', '.fw-hint.fw-late { color: red; }\n'],
      ['the same value', '.fw-late { color: grey; }\n'],
      ['another property', '.fw-late { opacity: 1; }\n'],
      ['its foot', '.fw-late::after { color: red; }\n'],
      ['an element that is another one', 'td.fw-late { color: red; }\n'],
      ['a third rule that settles it', '.fw-late { color: red; }\n.fw-hint.fw-late { color: red; }\n'],
      ['a third rule by the element’s name', '.fw-late { color: red; }\np.fw-late { color: red; }\n'],
      ['what is weighed as nothing', ':where(.fw-late) { color: red; }\n'],
    ]
    for (const [name, css] of fine) assert.equal(page(both('"fw-hint fw-late"'), css).status, 0, name)
    assert.equal(page(both('"fw-hint fw-late"'), '@media (min-width: 701px) { .fw-late { color: red; } }\n', { 'apps/factory-web/src/areas/shared/hint.css': '@media (max-width: 700px) { .fw-hint { color: grey; } }\n' }).status, 0, 'two widths that never meet')
  })
  it('a third rule for another element, or for a wide screen only, settles nothing', () => {
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { color: red; }\ntd.fw-late { color: red; }\n').status, 1)
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { color: red; }\n@media (min-width: 900px) { .fw-hint.fw-late { color: red; } }\n').status, 1)
  })
  it('a part of the design system inside a part of the page: found where one rule asks for all that the other asks for', () => {
    const row = 'import { Card } from "@nexus/ui/components"\nexport const Bills = () => <div className="fw-page"><ul className="fw-row"><Card /></ul></div>\n'
    const kit = { 'apps/factory-web/src/areas/shared/hint.css': '.fw-row .nds-card:not(.tight) { gap: 28px; }\n' }
    assert.equal(page(row, '.fw-page .fw-row .nds-card { gap: 40px; }\n', kit).status, 1)
    assert.equal(page(row, '.fw-page .fw-row.fw-row .nds-card { gap: 40px; }\n', kit).status, 0)
    assert.equal(page(row, '.fw-desk .fw-plate .nds-card { gap: 40px; }\n', kit).status, 0, 'another surrounding')
  })
  it('knows widths in px and rem, of the screen and of a container', () => {
    const two = (one, other) => page(both('"fw-hint fw-late"'), `${one} { .fw-late { color: red; } }\n`, { 'apps/factory-web/src/areas/shared/hint.css': `${other} { .fw-hint { color: grey; } }\n` }).status
    assert.equal(two('@media (min-width: 48rem)', '@media (max-width: 47rem)'), 0)
    assert.equal(two('@media (width >= 760px)', '@media (width < 760px)'), 0)
    assert.equal(two('@container list (min-width: 900px)', '@container list (max-width: 500px)'), 0)
    assert.equal(two('@media (min-width: 900px)', '@container list (max-width: 500px)'), 1, 'a small box on a wide screen')
    assert.equal(two('@media (min-width: 48rem)', '@media (max-width: 800px)'), 1)
  })
  it('knows that a value can be written in two ways, and that light is not dark', () => {
    const hint = (css) => ({ 'apps/factory-web/src/areas/shared/hint.css': css })
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { margin-top: 0px; }\n').status, 0)
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { margin-left: 4px; }\n', hint('.fw-hint { margin: 0 4px; }\n')).status, 0)
    assert.equal(page(both('"fw-hint fw-late"'), '.fw-late { margin-top: 4px; }\n', hint('.fw-hint { margin: 0 4px; }\n')).status, 1)
    assert.equal(page(both('"fw-hint fw-late"'), ':root.dark .fw-late { color: red; }\n', hint(':root:not(.dark) .fw-hint { color: grey; }\n')).status, 0)
  })
  it('two parts of the design system: a fault until the app says which one is meant', () => {
    const card = { 'packages/ui/src/components/Card.tsx': 'export function Card() { return <div className="nds-card nds-plate" /> }\n', 'packages/ui/src/components/plate.css': '.nds-plate { gap: 1px; }\n' }
    assert.equal(guard(card).status, 1)
    assert.equal(guard({ ...card, 'apps/factory-web/src/shell/plates.css': 'div.nds-plate { gap: 1px; }\n' }).status, 0)
  })
  it('two that are never together: a choice between them, and what a part wears only sometimes under a class that is handed in', () => {
    assert.equal(page(both("{late ? 'fw-late' : 'fw-hint'}")).status, 0)
    assert.equal(page("import { Card } from '@nexus/ui/components'\nexport const Bills = () => <Card className=\"fw-bill\" />\n", '.fw-bill.nds-card { gap: 4px; color: blue; }\n').status, 0)
  })
  it('the floor and the office never load each other’s stylesheets', () => {
    assert.equal(page(both('"fw-late"'), '.fw-late { color: red; }\n', { 'apps/factory-web/src/floor/hint.css': '.fw-hint { color: grey; }\n', 'apps/factory-web/src/areas/shared/hint.css': '', 'apps/factory-web/src/floor/Hint.tsx': both('"fw-hint fw-late"') }).status, 0)
  })
})
