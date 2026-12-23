import { describe, expect, it, vi } from 'vitest'
import type { ComponentType } from 'react'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { gradeDraftOf, gradesOf } from '../view-model'
import { designScreen } from './fixtures'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** The look at what came back: each garment has its own grade, cause and note, the customer's words beside it, and a way to put a grade right. */

type Model = { model: { rma: { lines: Record<string, unknown>[] } } }
const view = designScreen.view as ComponentType<{ model: unknown }>
const modelOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model as unknown as Model
const draw = (id: string, change: Record<string, unknown> = {}, locale: 'it' | 'en' = 'en') => {
  const model = modelOf(id)
  return renderView(view, { ...model, model: { ...model.model, rma: { ...model.model.rma, lines: model.model.rma.lines.map((line) => ({ ...line, ...change })) } } }, locale)
}

describe('the look at each garment', () => {
  it('every line has its own three fields and what the customer said; one press sends those with a grade', () => {
    const html = draw('rma-grade', { reasonNote: 'The seam is open.', wanted: 'REPAIR' })
    const lines = modelOf('rma-grade').model.rma.lines
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) for (const name of ['Grade of line', 'Cause of line', 'What you found on line']) expect(html, `${name} ${String(line.seq)}`).toContain(`aria-label="${name} ${String(line.seq)}"`)
    const text = textOf(html)
    expect(text).toContain('The customer says:')
    expect(text).toContain('“The seam is open.”')
    expect(text).toContain('wants: a repair')
    expect(text).toContain('The customer does not read it.')
  })

  it('the inspection shows their words on each card, and “Change the grade…” until the line is decided', () => {
    const open = textOf(draw('rma-inspection', { grade: 'LIKE_NEW', disposition: null, reasonNote: 'Too small.', wanted: null }))
    expect(open).toContain('“Too small.”')
    expect(open).toContain('wants: you decide')
    expect(open).toContain('Change the grade…')
    expect(textOf(draw('rma-inspection', { grade: null, disposition: null }))).not.toContain('Change the grade…')
    expect(textOf(draw('rma-decided'))).not.toContain('Change the grade…')
    expect(textOf(draw('rma-inspection', { grade: 'LIKE_NEW', disposition: null, reasonNote: 'Too small.', wanted: 'REPLACE' }, 'it'))).toContain('vuole: un altro capo')
  })
})

describe('what is sent', () => {
  it('a line without a grade waits; a note of blanks is none; a grade to put right starts as it stands', () => {
    const line = { id: 'a', grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Seam open.' } as const
    expect(gradeDraftOf(line)).toEqual({ id: 'a', grade: 'DAMAGED', cause: 'OUR_DEFECT', note: 'Seam open.' })
    expect(gradesOf([gradeDraftOf(line), { id: 'b', grade: '', cause: 'NO_FAULT', note: 'x' }, { id: 'c', grade: 'NEW', cause: '', note: '  ' }])).toEqual([
      { lineId: 'a', grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Seam open.' },
      { lineId: 'c', grade: 'NEW', cause: null, conditionNote: null },
    ])
  })
})
