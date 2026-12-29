import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readerWords, sameSaid } from './theirs'

describe('a cell of the grid\'s own editors', () => {
  it('two ways to write one value are one value, and nothing else is', () => {
    expect([sameSaid('7,5', '7.50'), sameSaid(' A ', 'A'), sameSaid('10', '10.0')]).toEqual([true, true, true])
    expect([sameSaid('7,5', '75'), sameSaid('', '0'), sameSaid('A', 'a'), sameSaid('007', '7'), sameSaid('', '')]).toEqual([false, false, false, false, true])
  })

  it('the question names what stands there in words, never a code or an id', () => {
    const options = [{ value: 'PAUSED', label: 'In pausa' }]
    expect(readerWords('PAUSED', options, 'PAUSED')).toBe('In pausa')
    expect(readerWords('GONE', options, 'GONE')).toBeNull()
    expect([readerWords('12.5', undefined, '12,5'), readerWords('12.5', undefined, ''), readerWords(null, undefined, '')]).toEqual(['12,5', '12.5', ''])
    expect([readerWords('0190f0e2-6109-7000-8000-000000000015', undefined, undefined), readerWords({ id: 1 }, undefined, '[object Object]')]).toEqual([null, null])
  })

  it('asks the grid for what is stored, never for the words being typed', () => {
    const text = readFileSync(fileURLToPath(new URL('./theirs.tsx', import.meta.url)), 'utf8')
    const asked = [...text.matchAll(/getCellValue\(\{([^}]*)\}/g)].map(([, ask]) => ask!)
    expect(asked.length).toBeGreaterThan(2)
    expect(asked.filter((ask) => !ask.includes("from: 'data'"))).toEqual([])
  })

  it('every table with such an editor is drawn by the list frame, or by a sheet that has the rule itself', () => {
    const src = fileURLToPath(new URL('../', import.meta.url))
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((file) => file.endsWith('.tsx') && !file.includes('design-walk')).map((file) => ({ file, text: readFileSync(`${src}${file}`, 'utf8') }))
    const own = files.filter(({ text }) => /\beditable: (?:true|\(|editable\b)|cellEditor: /.test(text) && /ColDef</.test(text))
    expect(own.length).toBeGreaterThan(20)
    const alone = own.filter(({ text }) => !/<ListFrame\b/.test(text) && !/begunCells\(|useTheirsInGrid/.test(text)).map(({ file }) => file)
    expect(alone.sort()).toEqual([
      'areas/people/shifts/view/RosterSheet.tsx', // open: a day of the roster holds more than a word; still to be done
      'areas/planning/settings/items/view/RuleColumns.tsx', // its columns are drawn by a list frame
      'areas/products/sizes/depth/view/GradeRuleDialog.tsx', // a table of a window's own draft: nothing is sent cell by cell
      'areas/products/styles/bom/depth/view/SizesGrid.tsx', // the same
      'lib/lines-grid/view/LinesGrid.tsx', // the lines of an order say it in their own way
      'list-frame/w2b/edit.tsx', // it makes the editors the list frame then draws
    ])
  })
})
