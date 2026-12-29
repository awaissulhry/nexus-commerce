// check-css-loaded.mjs, proven on a small made-up web: what is a fault, and what is not.
// Run: node --test scripts/factory/check-css-loaded.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./check-css-loaded.mjs', import.meta.url))
const made = []
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

/** Two pages of the office (orders with a window of the bills; the bills themselves), one of the floor, a frame around the office. */
const WEB = {
  'app/layout.tsx': "import '../shell/base.css'\nexport default function Root() { return <html /> }\n",
  'shell/base.css': '.fw-page { gap: 0; }\n',
  'app/(office)/layout.tsx': "import { Shell } from '../../shell/Shell'\nexport default function Office({ children }) { return <Shell>{children}</Shell> }\n",
  'shell/Shell.tsx': "import './shell.css'\nexport const Shell = ({ children }) => <div className=\"fw-shell fw-page\">{children}</div>\n",
  'shell/shell.css': '.fw-shell { gap: 0; }\n',
  'app/(office)/bills/page.tsx': "import '../../../bills/bills.css'\nimport { Bill } from '../../../bills/parts'\nexport default function Page() { return <Bill /> }\n",
  'app/(office)/orders/page.tsx': "import { Orders } from '../../../orders/Orders'\nexport default Orders\n",
  'app/(floor)/calls/page.tsx': "export default function Page() { return <i className=\"fw-bill\" /> }\n",
  'orders/Orders.tsx': "import { day } from '../bills/parts'\nexport function Orders() { return <p className=\"fw-page\">{day}</p> }\n",
  'bills/parts.tsx': "export const day = 1\nexport const Bill = () => <b className=\"fw-bill\" />\n",
  'bills/bills.css': '.fw-bill { gap: 0; }\n.fw-bill.is-late, .nds-btn.fw-bill-go:hover { gap: 0; }\n.fw-shell .fw-bill-mark { gap: 0; }\n',
}
function guard(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'css-loaded-'))
  made.push(root)
  for (const [path, text] of Object.entries({ ...WEB, ...over })) {
    const at = join(root, 'apps/factory-web/src', path)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
  }
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(root, 'node_modules'))
  const run = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
  return { status: run.status, said: `${run.stdout}${run.stderr}` }
}
const orders = (text) => guard({ 'orders/Orders.tsx': text })

describe('check-css-loaded', () => {
  it('a page that takes one small thing out of a file does not wear the rest of it; another door is another tab', () => {
    const run = guard()
    assert.equal(run.status, 0, run.said)
    assert.match(run.said, /^check-css-loaded: ok \(3 pages/)
  })
  it('finds a window whose stylesheet the page does not load, with the line, the home and the page', () => {
    const run = orders("import { Bill } from '../bills/parts'\nexport function Orders() { return <Bill /> }\n")
    assert.equal(run.status, 1)
    assert.match(run.said, /1 class\(es\) are worn/)
    assert.match(run.said, /src\/bills\/parts\.tsx:2 {2}fw-bill: bills\/bills\.css \(on app\/\(office\)\/orders\/page\.tsx\)/)
  })
  it('finds it behind a constant, a late import, a list of parts and in a class that is chosen', () => {
    for (const text of [
      "const LOOK = { late: 'fw-bill is-late' }\nexport function Orders() { return <p className={LOOK.late} /> }\n",
      "const Late = lazy(() => import('../bills/parts'))\nexport function Orders() { return <Late /> }\n",
      "import * as parts from '../bills/parts'\nexport const Orders = () => <parts.Bill />\n",
      "export const Orders = ({ go }) => <button className={`fw-page ${go ? 'fw-bill-go' : ''}`} />\n",
    ]) assert.equal(orders(text).status, 1, text)
  })
  it('is content when the part, or a layout above it, brings the stylesheet along', () => {
    assert.equal(guard({ 'orders/Orders.tsx': "import { Bill } from '../bills/parts'\nexport const Orders = () => <Bill />\n", 'bills/parts.tsx': `import './bills.css'\n${WEB['bills/parts.tsx']}` }).status, 0)
    assert.equal(guard({ 'orders/Orders.tsx': 'export const Orders = () => <b className="fw-shell" />\n' }).status, 0)
  })
  it('a window that comes when it opens brings its stylesheet for itself, not for the page under it', () => {
    const window = { 'bills/parts.tsx': `import './bills.css'\n${WEB['bills/parts.tsx']}` }
    assert.equal(guard({ ...window, 'orders/Orders.tsx': "const Late = lazy(() => import('../bills/parts'))\nexport const Orders = () => <Late />\n" }).status, 0)
    const run = guard({ ...window, 'orders/Orders.tsx': "const Late = lazy(() => import('../bills/parts'))\nexport const Orders = () => <i className=\"fw-bill\"><Late /></i>\n" })
    assert.equal(run.status, 1)
    assert.match(run.said, /orders\/Orders\.tsx:2 {2}fw-bill: bills\/bills\.css/)
  })
  it('leaves alone: a mark with no rule of its own, a selector text, an id, a type, a longer word', () => {
    const run = orders(`import type { Bill } from '../bills/parts'
export function Orders({ bill }: { bill?: 'fw-bill' }) {
  document.querySelector('.fw-bill')
  return <p id="fw-bill" aria-describedby="fw-bill" className="fw-bill-mark fw-bills xfw-bill">{String(bill)}</p>
}
`)
    assert.equal(run.status, 0, run.said)
  })
})
