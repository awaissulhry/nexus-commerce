import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { newerThanShown } from './someone-else'

const scale = (version: number, sizes: readonly string[], picture = 'made-up-1') => ({ id: 's', version, name: 'Made-up sizes', sizes: sizes.map((code) => ({ code })), picture: { url: picture, expiresAt: picture } })

describe('"Someone else changed it"', () => {
  it('is not said of what the page shows already: the word of the own press comes after its answer', () => {
    expect(newerThanShown(scale(3, ['M', 'L']), scale(3, ['M', 'L']))).toBe(false)
    expect(newerThanShown(scale(3, ['M', 'L'], 'made-up-2'), scale(3, ['M', 'L']))).toBe(false)
    expect(newerThanShown(scale(3, ['M']), null)).toBe(false)
    // Read again before a second press of one's own was answered: older than the page.
    expect(newerThanShown(scale(3, ['M']), scale(4, ['M', 'L']))).toBe(false)
  })
  it('is said of a change of the record, also of a part that has no version of its own', () => {
    expect(newerThanShown(scale(4, ['M', 'L']), scale(3, ['M', 'L']))).toBe(true)
    expect(newerThanShown(scale(3, ['M', 'L', 'XL']), scale(3, ['M', 'L']))).toBe(true)
  })
  it('each page of the library reads again before it says it', () => {
    for (const page of ['sizes/record/ScaleRecord.tsx', 'sizes/templates/record/TemplateRecord.tsx', 'operations/record/OperationRecord.tsx', 'options/record/OptionGroupRecord.tsx']) {
      expect(readFileSync(new URL(`../${page}`, import.meta.url), 'utf8'), page).toContain('newerThanShown(now, latest.current)')
    }
  })
})
