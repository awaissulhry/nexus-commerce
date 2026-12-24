import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The counts a person types while receiving. A field that throws away what is no digit, or the browser's number field, made
 * 125 of "12,5" (2026-12-24): the fields keep the text, and `lib/typed-count.ts` says whether it is a number of pieces.
 */
describe('the count fields of Inbound keep what is typed', () => {
  it.each(['_receive/ReceiveClient.tsx', '_receive/wrongItem.tsx', '_window/linesTab.tsx', '_window/problemsTab.tsx'])('%s', (file) => {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(code).not.toMatch(/replace\(\/\\D\/g/)
    expect(code).not.toMatch(/type="number"/)
  })
})
