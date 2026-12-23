import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DoorMark, markLine } from './DoorMark'

/** The mark of the document (DoorMark.tsx), and the rule it is there for: no rule of ours asks the top of the page what is inside it. */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const sheets = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sheets(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : []))

/** The sheet without its comments and without what stands in `@media print` (there it costs a print nothing). */
const onScreen = (css: string): string => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let out = ''
  for (let at = 0; at < plain.length; ) {
    const print = /@media print\b[^{]*\{/g
    print.lastIndex = at
    const hit = print.exec(plain)
    if (!hit) return out + plain.slice(at)
    out += plain.slice(at, hit.index)
    let depth = 1
    for (at = print.lastIndex; depth > 0 && at < plain.length; at++) depth += plain[at] === '{' ? 1 : plain[at] === '}' ? -1 : 0
  }
  return out
}

describe('the mark of the document', () => {
  it('stands in the page the server sends, before anything of the frame: the first paint has the right colours', () => {
    expect(renderToStaticMarkup(createElement(DoorMark, { door: 'portal', person: 'emerald' }))).toBe(`<script>${markLine('portal', 'emerald')}</script>`)
    const dataset: Record<string, string> = {}
    new Function('document', markLine('office', 'pink'))({ documentElement: { dataset } })
    expect(dataset).toEqual({ fwDoor: 'office', fwPerson: 'pink' })
  })
  it('holds nothing but a word of ours', () => {
    expect(markLine('office', '</script>')).not.toContain('script')
    expect(markLine('office', null)).not.toContain('fwPerson')
  })
})

describe('the sheets of the app', () => {
  it('no rule begins with what the page, or the frame around every page, has inside: each part that comes or goes would style the whole page again', () => {
    const wrong = sheets(SRC).flatMap((file) =>
      [...onScreen(readFileSync(file, 'utf8')).matchAll(/(?<![\w-])(?::root|html|body|\.dark|\.fw-office|\.fw-office-body|\.fw-office-main|\.fw-office-page|\.fw-portal|\.nds-floor-frame)(?![\w-])(?:[.:[][^\s,{>+~()]*)*:has\([^{]*/g)].map((hit) => `${file.slice(SRC.length)}: ${hit[0].trim().slice(0, 90)}`),
    )
    expect(wrong).toEqual([])
  })
  it('the frames say where they are: the office, its windows, the portal, its sign-in, the floor', () => {
    const views = { 'shell/office/view/OfficeShellView.tsx': "useDoorMark('office', ", 'portal/shell/view/PortalShellView.tsx': "useDoorMark('portal', ", 'portal/signin/view/PortalSignInView.tsx': "useDoorMark('portal-signin')", 'floor/frame/view/FloorFrameView.tsx': "useDoorMark('floor')" }
    for (const [file, mark] of Object.entries(views)) expect(readFileSync(join(SRC, file), 'utf8'), file).toContain(mark)
    // And in the page the server sends, before the frame.
    const live = { 'shell/office/OfficeShell.tsx': '<OfficeShellView', 'portal/shell/PortalShell.tsx': '<PortalShellView', 'portal/signin/PortalSignIn.tsx': '<PortalSignInView' }
    for (const [file, view] of Object.entries(live)) expect(readFileSync(join(SRC, file), 'utf8'), file).toMatch(new RegExp(`<DoorMark door="[a-z-]+"[^\\n]*/>\\n\\s*${view}`))
  })
})
