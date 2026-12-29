// check-container-asks.mjs, proven on a small made-up web: what is a fault, and what is not.
// Run: node --test scripts/factory/check-container-asks.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-container-asks.mjs', import.meta.url))
const made = []
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

/** A window (`win`) with a body in it, and a tab (`tab`) whose cards are containers (`card`), each with a list in it. */
const WEB = {
  'win/win.css': '.fw-win { container: win / inline-size; }\n@container win (max-width: 719px) {\n  .fw-win-body { gap: 0; }\n}\n',
  'win/Win.tsx': "export const Win = ({ children }) => <div className=\"fw-win\"><div className=\"fw-win-body\">{children}</div></div>\n",
  'tab/tab.css': '.fw-tab { container: tab / inline-size; }\n.fw-tab > * { container-type: inline-size; container-name: card; }\n@container card (max-width: 479px) {\n  .fw-list { gap: 0; }\n}\n',
  'tab/Tab.tsx': "export function Tab({ children }) {\n  return <div className=\"fw-tab\">{children}</div>\n}\nexport function Card({ className, children }) {\n  return <section className={`fw-card ${className}`}>{children}</section>\n}\n",
  'bills/Bills.tsx': "import { Card, Tab } from '../tab/Tab'\nexport const Bills = () => <Tab><Card className=\"fw-bills\"><ul className=\"fw-list\" /></Card></Tab>\n",
}
function guard(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'container-asks-'))
  made.push(root)
  for (const [path, text] of Object.entries({ ...WEB, ...over })) {
    const at = join(root, path.startsWith('packages/') ? '' : 'apps/factory-web/src', path)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
  }
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(root, 'node_modules'))
  const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
  return { status: run.status, said: `${run.stdout}${run.stderr}` }
}
const fault = (over, words) => {
  const run = guard(over)
  assert.equal(run.status, 1, run.said)
  assert.match(run.said, /^check-container-asks: 1 question/)
  assert.match(run.said, words)
}

describe('check-container-asks', () => {
  it('a part inside a container may ask it', () => {
    const run = guard()
    assert.equal(run.status, 0, run.said)
    assert.match(run.said, /^check-container-asks: ok \(2 container questions of the web, 3 containers with a name/)
  })
  it('finds a rule for the container itself, with file and line', () => {
    fault({ 'win/more.css': '\n@container win (max-width: 719px) {\n  .fw-win { gap: 0; }\n}\n' }, /win\/more\.css:3 {2}\.fw-win asks "win \(max-width: 719px\)" and is that container itself \(\.fw-win\)/)
  })
  it('also for one branch of :is(…), and for a question inside another block', () => {
    fault({ 'win/more.css': '@media screen { @container win (width < 40rem) { :is(.fw-x, .fw-win.is-wide):not(.fw-y) { gap: 0; } } }\n' }, /\.fw-win\.is-wide:not\(\.fw-y\) asks/)
  })
  it('finds two classes on one element: one makes the container, the other asks', () => {
    const css = { 'win/logos.css': '@container win (max-width: 719px) { .fw-logos { gap: 0; } }\n' }
    fault({ ...css, 'win/Logos.tsx': "export const Logos = () => <div className={open ? 'fw-win fw-logos' : 'fw-win'} />\n" }, /\.fw-win stands on the same element \(apps\/factory-web\/src\/win\/Logos\.tsx:1\)/)
    assert.equal(guard({ ...css, 'win/Logos.tsx': "export const Logos = () => <div className=\"fw-win\"><p className=\"fw-logos\" /></div>\n" }).status, 0)
  })
  it('also when a component of the design system or of ours puts the second class on', () => {
    const css = { 'win/logos.css': '@container win (max-width: 719px) { .fw-logos { gap: 0; } }\n' }
    fault({ ...css, 'win/Box.tsx': "export const Box = ({ className }) => <div className={`fw-win ${className}`} />\n", 'win/Logos.tsx': "import { Box } from './Box'\nexport const Logos = () => <Box className=\"fw-logos\" />\n" }, /win\/Logos\.tsx:2/)
    fault({ 'packages/ui/src/Box.tsx': 'export const Box = ({ className }) => <div className={`nds-box ${className}`} />\n', 'packages/ui/src/box.css': '.nds-box { container: box / inline-size; }\n', 'win/logos.css': '@container box (max-width: 719px) { .fw-logos { gap: 0; } }\n', 'win/Logos.tsx': "import { Box } from '@nexus/ui/Box'\nexport const Logos = () => <Box className=\"fw-logos\" />\n" }, /\.nds-box stands on the same element/)
  })
  it('finds a card that is a container because of where it stands', () => {
    fault({ 'bills/bills.css': '@container card (max-width: 479px) { .fw-bills { gap: 0; } }\n' }, /\.fw-bills asks .* it stands directly in \.fw-tab \(apps\/factory-web\/src\/bills\/Bills\.tsx:2\), and \.fw-tab > \* makes each child one/)
    assert.equal(guard({ 'bills/bills.css': '@container tab (max-width: 479px) { .fw-bills { gap: 0; } }\n' }).status, 0)
  })
  it('a question without a name is a fault only on a part that is a container', () => {
    fault({ 'win/more.css': '@container (max-width: 719px) { .fw-win { gap: 0; } }\n' }, /\.fw-win asks "\(max-width: 719px\)"/)
    assert.equal(guard({ 'win/more.css': '@container (max-width: 719px) { .fw-win-body, .fw-win::before { gap: 0; } }\n' }).status, 0)
  })
  it('finds a question to a name that no stylesheet makes', () => {
    fault({ 'win/more.css': '@container wni (max-width: 719px) { .fw-win-body { gap: 0; } }\n' }, /no stylesheet makes a container with the name wni/)
  })
  it('words in a comment and in a text are no rule', () => {
    assert.equal(guard({ 'win/more.css': "/* @container win (max-width: 1px) { .fw-win { gap: 0; } } */\n.fw-x::after { content: '@container win { .fw-win {'; }\n" }).status, 0)
  })
})
