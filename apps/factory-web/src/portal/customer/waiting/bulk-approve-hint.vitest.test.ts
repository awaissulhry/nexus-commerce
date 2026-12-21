import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { ApproveRow } from '../production/bulk/approve-model'
import { BulkApproveDialog, type BulkApproveDialogModel } from './view/BulkApproveDialog'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * FR-3 (fix round 2026-12-21, R1 CUS-07): "Approve for N orders" always said "open its photo or PDF first", also when no approval had
 * one (a file is drawn only when `row.files` holds one). Now: no row with a file → "Tick each approval you give."; a file on one row →
 * the hint says to open it first, "where it has" one. Server render, in en and it. Written, not run (Owner rule: checks at the end).
 * (A .ts file: the web's vitest reads `*.vitest.test.ts` only.)
 */

const row = (id: string, files: ApproveRow['files'] = []): ApproveRow => ({
  id,
  label: `Sample · PP · ${id}`,
  orders: 'Your order 1',
  question: 'Do you approve the sample?',
  dueAt: '2026-12-28T09:00:00.000Z',
  facts: [],
  files,
  held: null,
})
const model = (rows: readonly ApproveRow[]): BulkApproveDialogModel => ({ state: 'ready', readProblem: null, orders: 2, rows, ticked: [], more: null, undo: 'A signed approval cannot be undone here.', phase: 'edit', held: null, problem: null, results: null, doneLine: null, file: null })
const textIn = (rows: readonly ApproveRow[], locale: 'en' | 'it') => textOf(render(createElement(BulkApproveDialog, { model: model(rows) }), locale))
const PHOTO = { id: 'f-1', name: 'campione.jpg', picture: true, pdf: false } as const

describe('R1 CUS-07 — the bulk approve hint says "photo or PDF" only when one exists', () => {
  it('no row has a file: only "tick each approval", no photo, no PDF', () => {
    expect(textIn([row('A'), row('B')], 'en')).toContain('Tick each approval you give.')
    expect(textIn([row('A'), row('B')], 'it')).toContain('Spuntate ogni approvazione che date.')
    for (const locale of ['en', 'it'] as const) {
      const text = textIn([row('A'), row('B')], locale)
      expect(text, locale).not.toMatch(/photo|PDF|foto/i)
    }
  })

  it('one row has a photo: the hint says to open it first, where there is one', () => {
    expect(textIn([row('A'), row('B', [PHOTO])], 'en')).toContain('Tick each approval you give; where it has a photo or PDF, open it first.')
    expect(textIn([row('A'), row('B', [PHOTO])], 'it')).toContain('Spuntate ogni approvazione che date; dove c’è una foto o un PDF, apritelo prima.')
  })

  it('the two texts exist in en and it (the same keys)', async () => {
    const { readFileSync } = await import('node:fs')
    for (const lang of ['en', 'it'] as const) {
      const bulk = (JSON.parse(readFileSync(new URL(`../../../../messages/${lang}/portal-waiting.json`, import.meta.url), 'utf8')) as { bulk: Record<string, string> }).bulk
      expect(typeof bulk.hint, lang).toBe('string')
      expect(typeof bulk.hintNoFiles, lang).toBe('string')
      expect(bulk.hintNoFiles, lang).not.toMatch(/photo|PDF|foto/i)
    }
  })
})
