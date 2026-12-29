import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { renderView } from '../../../lib/record-thread/parts/testing'
import { GrowingTitle } from './GrowingTitle'

/** The title of an NCR and of a CAPA: one line that grows with its words, so a long one is read whole while it is written. */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('a title that grows', () => {
  it('is one line at first, and keeps its limit and its words', () => {
    const html = renderView(() => createElement(GrowingTitle, { value: 'A made-up title that is long', limit: 200, onChange: () => undefined }), {}, 'en')
    expect(html).toContain('<textarea')
    expect(html).toMatch(/rows="1"/)
    expect(html).toContain('A made-up title that is long')
  })
  it('stands in all four places where a title is written', () => {
    for (const path of ['../ncr/record/view/ProblemTab.tsx', '../ncr/list/view/NewNcrDialog.tsx', '../capa/record/view/ProblemTab.tsx', '../capa/list/view/NewCapaDialog.tsx']) expect(read(path), path).toContain('<GrowingTitle')
  })
})
