import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { sameSaid } from './theirs'

describe('a cell of the grid\'s own editors', () => {
  it('two ways to write one value are one value, and nothing else is', () => {
    expect([sameSaid('7,5', '7.50'), sameSaid(' A ', 'A'), sameSaid('10', '10.0')]).toEqual([true, true, true])
    expect([sameSaid('7,5', '75'), sameSaid('', '0'), sameSaid('1.000', '1'), sameSaid('A', 'a'), sameSaid('', '')]).toEqual([false, false, true, false, true])
  })

  it('every table with such an editor is drawn by the list frame, or by a sheet that has the rule itself', () => {
    const src = fileURLToPath(new URL('../', import.meta.url))
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((file) => file.endsWith('.tsx') && !file.includes('design-walk')).map((file) => ({ file, text: readFileSync(`${src}${file}`, 'utf8') }))
    const own = files.filter(({ text }) => /cellEditor: 'ag(Large)?TextCellEditor'/.test(text))
    expect(own.length).toBeGreaterThan(15)
    const alone = own.filter(({ text }) => !/<ListFrame\b/.test(text) && !/begunCells\(/.test(text)).map(({ file }) => file)
    // Its columns, or its editors, are given to a list frame by another file; the grid of an order's lines says it in its own way (lib/lines-grid).
    expect(alone.sort()).toEqual(['areas/planning/settings/items/view/RuleColumns.tsx', 'lib/lines-grid/view/LinesGrid.tsx', 'list-frame/w2b/edit.tsx'])
  })
})
