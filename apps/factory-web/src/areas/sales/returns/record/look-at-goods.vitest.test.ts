import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentType } from 'react'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { gradeDraftOf, gradesOf, gradesStillOpen, withoutGrade } from '../view-model'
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

  it('the head says the number that stands on the parcel, beside the customer', () => {
    const screen = modelOf('rma-inspection')
    expect(textOf(renderView(view, { ...screen, model: { ...screen.model, rma: { ...screen.model.rma, customerNumber: '#4' } } }, 'en'))).toContain(' · #4')
  })

  it('the inspection shows their words on each card, and “Change the grade…” until the line is decided', () => {
    const open = textOf(draw('rma-inspection', { grade: 'LIKE_NEW', disposition: null, reasonNote: 'Too small.', wanted: null }))
    expect(open).toContain('“Too small.”')
    // Typed in the office, nobody asked them what they want: nothing is said of it. Asked in the portal, no wish means that we decide.
    expect(open).not.toContain('wants:')
    const asked = modelOf('rma-inspection')
    expect(textOf(renderView(view, { ...asked, model: { ...asked.model, rma: { ...asked.model.rma, channel: 'PORTAL', lines: asked.model.rma.lines.map((line) => ({ ...line, wanted: null })) } } }, 'en'))).toContain('wants: you decide')
    expect(open).toContain('Change the grade…')
    expect(textOf(draw('rma-inspection', { grade: null, disposition: null }))).not.toContain('Change the grade…')
    expect(textOf(draw('rma-decided'))).not.toContain('Change the grade…')
    expect(textOf(draw('rma-inspection', { grade: 'LIKE_NEW', disposition: null, reasonNote: 'Too small.', wanted: 'REPLACE' }, 'it'))).toContain('vuole: un altro capo')
  })
})

describe('the decision', () => {
  it('says before the press that it stays; a repair that is made stands there with its number, not the button again', () => {
    expect(textOf(draw('rma-deciding'))).toContain('A decision stays as it is')
    expect(textOf(draw('rma-inspection', { grade: 'LIKE_NEW', disposition: null }))).not.toContain('A decision stays as it is')
    const model = modelOf('rma-decided') as unknown as { model: { rma: { lines: { id: string; followUp: string | null }[] }; repairs: { items: unknown[] | null } } }
    const line = model.model.rma.lines.find((entry) => entry.followUp === 'REPAIR_ORDER')
    const repairs = (items: unknown[]) => textOf(renderView(view, { ...model, model: { ...model.model, rma: { ...model.model.rma, lines: [{ ...(line ?? model.model.rma.lines[0]!), disposition: 'REPAIR', goodsOutcome: 'REPAIR', followUp: 'REPAIR_ORDER', receivedQuantity: 1 }] }, repairs: { items, problem: null } } }, 'en'))
    const lineId = (line ?? model.model.rma.lines[0]!).id
    expect(repairs([])).toContain('Make repair order')
    const after = repairs([{ id: 'rep-1', number: 'REP-2026-0009', stage: 'RECEIVED', returnLineId: lineId }])
    expect(after).toContain('REP-2026-0009')
    expect(after).not.toContain('Make repair order')
    expect(repairs([{ id: 'rep-1', number: 'REP-2026-0009', stage: 'CANCELLED', returnLineId: lineId }])).toContain('Make repair order')
  })
})

describe('what is sent', () => {
  const line = { id: 'a', grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Seam open.' } as const
  const blank = (id: string) => gradeDraftOf({ id, grade: null, cause: null, conditionNote: null })
  it('a line without a grade waits, one that says nothing new is not sent; a note of blanks is none', () => {
    expect(gradeDraftOf(line)).toMatchObject({ id: 'a', grade: 'DAMAGED', cause: 'OUR_DEFECT', note: 'Seam open.' })
    expect(gradesOf([gradeDraftOf(line)])).toEqual([])
    expect(gradesOf([{ ...gradeDraftOf(line), cause: '' }, blank('b'), { ...blank('c'), grade: 'NEW', note: '  ' }])).toEqual([
      { lineId: 'a', grade: 'DAMAGED', cause: null, conditionNote: 'Seam open.' },
      { lineId: 'c', grade: 'NEW', cause: null, conditionNote: null },
    ])
  })

  it('a cause or a note without a grade holds the button: it would be lost', () => {
    expect(withoutGrade([blank('b'), { ...blank('c'), grade: 'NEW' }])).toBeNull()
    expect(withoutGrade([blank('b'), { ...blank('c'), note: 'Torn.' }])?.id).toBe('c')
    expect(withoutGrade([{ ...blank('b'), cause: 'WEAR' }])?.id).toBe('b')
  })

  it('after a refused press: what somebody graded or decided in the meantime goes out of the window, never written over', () => {
    const typed = [{ ...blank('b'), grade: 'NEW' }, { ...blank('c'), grade: 'DAMAGED' }, { ...blank('d'), grade: 'GOOD' }]
    const still = gradesStillOpen(typed, [
      { id: 'b', grade: null, cause: null, conditionNote: null, disposition: null },
      { id: 'c', grade: 'UNUSABLE', cause: 'TRANSIT', conditionNote: 'Wet.', disposition: null },
      { id: 'd', grade: null, cause: null, conditionNote: null, disposition: 'SCRAP' },
    ])
    expect(still.lines.map((entry) => entry.id)).toEqual(['b'])
    expect(still.gone).toEqual(['c', 'd'])
  })

  it('asked before each press too: the page may have read itself again behind the window, and then the server would take it', () => {
    const source = readFileSync(new URL('./RmaRecord.tsx', import.meta.url), 'utf8')
    const submit = source.slice(source.indexOf('const submitDialog = async'))
    expect(submit.indexOf('if (leaveOut(current)) return')).toBeGreaterThan(0)
    expect(submit.indexOf('if (leaveOut(current)) return')).toBeLessThan(submit.indexOf('await gradeReturn('))
  })
})
