import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * vid-8 — two lists drawn in ONE place (`{cond ? (<ListFrame<A> …/>) : (<ListFrame<B> …/>)}`) are one component to React, so it
 * kept ONE AG grid for both, and AG takes new rows before new columns: the new kind's rows were drawn with the old kind's columns.
 * A cell reading a field the row lacks threw and broke the page (Users office → floor, Changes → Released versions, Sales Incoming
 * → Customer replies), or a cell kept the other kind's words (Devices ⇄ Printers: a raw key in Kind). Each was shown, and its fix,
 * in a headless Chromium run of the real view with AG Grid. Held here: every view under src/areas and src/portal that draws two
 * lists of different row kinds in one place gives each its own grid — ListFrame's `gridKey` (a new grid, the toolbar and the focus
 * on its switch kept) or a React `key` on the frame (warehouse/receipts) — two different names; and the frame keys its grid by it.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url))
const views = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? views(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))

/** Comments between `? (` / `) : (` and the frame. */
const COMMENTS = String.raw`(?:\s*(?:\/\/[^\n]*|\{\/\*[\s\S]*?\*\/\}))*[ \t]*`
/** Each frame from its line to its own `/>` (the same indentation); its row type when it names one. */
const FRAME = String.raw`\n([ \t]*)(<ListFrame\b(?:<([^>\n]+)>)?`
const PAIR = new RegExp(
  String.raw`\?\s*\(` + COMMENTS + FRAME + String.raw`(?:(?!<ListFrame\b)[\s\S])*?\n\1\/>)\s*\)\s*:\s*\(` + COMMENTS + FRAME + String.raw`[\s\S]*?\n\4\/>)`,
  'g',
)
/** The frame's own `gridKey=` or `key=` (an attribute at the frame's own indentation, not a nested element's). */
function ownKey(element: string): string | null {
  const lines = element.split('\n')
  const indent = /^\s*/.exec(lines[1] ?? '')![0].length
  for (const line of lines.slice(1)) {
    const hit = /^(\s*)(?:gridKey|key)=("[^"]*"|\{[^}\n]*\})/.exec(line)
    if (hit && hit[1]!.length === indent) return hit[2]!
  }
  return null
}

const pairs = ['areas', 'portal'].flatMap((dir) =>
  views(join(SRC, dir)).flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(PAIR)].map((match) => ({
      where: `${relative(SRC, path).split(sep).join('/')} ${match[3] ?? '?'} ⇄ ${match[6] ?? '?'}`,
      sameKind: !!match[3] && match[3].replace(/\s+/g, '') === match[6]?.replace(/\s+/g, ''),
      keys: [ownKey(match[2]!), ownKey(match[5]!)] as const,
    })),
  ),
)

describe('vid-8: two lists in one place, each its own grid', () => {
  it('finds every such view (the six known ones among them)', () => {
    expect(pairs.map((pair) => pair.where)).toEqual(
      expect.arrayContaining(
        [
          'areas/admin/users/view/UsersView.tsx User ⇄ Worker',
          'areas/admin/devices/view/DevicesView.tsx Device ⇄ Printer',
          'areas/products/changes/view/ChangesListView.tsx ReleasedRow ⇄ ChangeRow',
          'areas/home/reports/view/ReportView.tsx ResultGroup & { id: string } ⇄ ResultRow',
          'areas/sales/inquiries/view/InquiriesView.tsx ReplyRow ⇄ IncomingRow',
          'areas/warehouse/receipts/list/view/ReceiptsListView.tsx ExpectedLine ⇄ ReceiptRow',
        ].map((where) => expect.stringContaining(where)),
      ),
    )
  })

  it('each of two different row kinds has its own grid: a gridKey (or key) per frame, two different names', () => {
    const missing = pairs.filter((pair) => !pair.sameKind && (!pair.keys[0] || !pair.keys[1] || pair.keys[0] === pair.keys[1])).map((pair) => `${pair.where}: ${pair.keys[0]} / ${pair.keys[1]}`)
    expect(missing).toEqual([])
  })

  it('the frame starts a new grid for a new gridKey (the toolbar, and the focus on its switch, stay)', () => {
    expect(readFileSync(join(SRC, 'list-frame', 'ListFrame.tsx'), 'utf8')).toMatch(/<NexusGrid<T>\s+key=\{gridKey\b/)
  })
})
