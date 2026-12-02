import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { departmentPickedSchema } from './basket/api'
import { PACKING, QUALITY, STITCHING } from './basket/fixtures'
import { pickOutcome } from './basket/help/model'
import { DepartmentPickWindow, type DepartmentPickModel } from './basket/home/view/DepartmentPick'
import { deptOf } from './basket/model'

/**
 * owr-s5-42 (full list row 6, the Owner's yes of 2026-12-02; design P/core.js:451: ONE tap per department, P has no stations) — the
 * server takes the station of the team's line (POST /floor/session/department `takenBy` TEAM_LINE, or ONLY: the department's one
 * station), so the department window closes on that one tap; "This department has several stations. Which one?" comes only when the
 * server answers `choose` (several or none on the team's line, no team, no line). Both windows read the answer through ONE rule
 * (basket/help/model pickOutcome): the phone's department window (frame/phone-head.ts) and the Help window (basket/help/HelpWindow.tsx).
 * Written, run at the end (Owner rule "checks only at the end").
 *
 * Taps to stand in a department (the head's pill, then the window): P 2 · before 3 where the site has several stations of it · now 2
 * where the team's line has one of them (3 only where it cannot tell, as before).
 */

// fl8's help parts read the floor app (its queue, its person): drawn alone they draw nothing (as look-owr-s5-40).
vi.mock('./basket/help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal opens only in a browser (null until hydrated, then a portal): here it draws in place, so the window's words are read;
// closed, it draws nothing (as look-owr-s5-40).
vi.mock('../lib/i18n/ds-parts', async (original) => {
  const actual = await original<typeof import('../lib/i18n/ds-parts')>()
  const { createElement: h } = await import('react')
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) =>
    open ? h('section', { role: 'dialog' }, h('h2', null, title as never), children as never, h('footer', null, footer as never)) : null
  return { ...actual, Modal }
})

/** A floor screen drawn as the floor app draws it (the floor's language, the base's words). */
const drawIn = (locale: FloorLocale, namespaces: readonly string[], node: ReactElement): string =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...namespaces]), children: node }) }))
const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const QUESTION = CATALOGUE.en['floor-basket']!['dept.chooseStation']!

/** The server's answer as the API sends it (owr-s5-42: with `takenBy`), read by the web's own schema. */
const answerOf = (station: { readonly id: string; readonly name: string } | null, takenBy: string | null, choose: readonly { readonly id: string; readonly name: string }[]) =>
  departmentPickedSchema.parse({ department: STITCHING, station, takenBy, choose })

const SEW_1 = { id: 'st-sew-1', name: 'Sewing station 1' }
const SEW_2 = { id: 'st-sew-2', name: 'Sewing station 2' }
const SEW_L2 = { id: 'st-sew-l2', name: 'Sewing station L2' }

describe('owr-s5-42 — the answer: one tap when the server took the station; the station\'s names only on "choose"', () => {
  it('the server took the station of the team\'s line → taken: no second window', () => {
    expect(pickOutcome(answerOf(SEW_L2, 'TEAM_LINE', []))).toEqual({ kind: 'taken' })
  })

  it('the department\'s only station → taken (one tap, as before); a hand pick → taken', () => {
    expect(pickOutcome(answerOf(SEW_1, 'ONLY', []))).toEqual({ kind: 'taken' })
    expect(pickOutcome(answerOf(SEW_2, 'HAND', []))).toEqual({ kind: 'taken' })
  })

  it('the team\'s line cannot tell (several or none on it, no team, no line) → choose: the names once', () => {
    expect(pickOutcome(answerOf(null, null, [SEW_1, SEW_2, SEW_L2]))).toEqual({ kind: 'choose', stations: [SEW_1, SEW_2, SEW_L2] })
  })

  it('no station of the department at the site → none: the words, as before', () => {
    expect(pickOutcome(answerOf(null, null, []))).toEqual({ kind: 'none' })
  })
})

describe('owr-s5-42 — both windows read the answer through the ONE rule', () => {
  it('the department window (phone-head): the second step only on choose; taken closes the window on the one tap', () => {
    const hook = src('./frame/phone-head.ts')
    expect(hook).toContain("import { pickOutcome } from '../basket/help/model'")
    expect(hook).toContain('const outcome = pickOutcome(answer.value)')
    expect(hook).toContain("if (outcome.kind === 'choose') return setPick({ open: true, stations: outcome.stations, problem: null, busy: false, departmentId })")
    expect(hook).toContain("if (outcome.kind === 'taken') {\n      setPick(CLOSED)\n      setOpen(false)")
    // no second reading of the answer of its own
    expect(hook).not.toContain('names.length')
    expect(hook).not.toMatch(/answer\.value\.choose/)
  })

  it('the Help window: the same rule (unchanged): the station step only on choose', () => {
    const help = src('./basket/help/HelpWindow.tsx')
    expect(help).toContain('const outcome = pickOutcome(answer.value)')
    expect(help).toContain("if (outcome.kind === 'choose') return setStep({ kind: 'station', departmentId, stations: outcome.stations })")
  })
})

describe('owr-s5-42 — the department window as the hook leaves it', () => {
  const model = (over: Partial<DepartmentPickModel> = {}): DepartmentPickModel => ({
    current: deptOf(STITCHING, 'en'),
    open: true,
    departments: [STITCHING, QUALITY, PACKING].map((look) => deptOf(look, 'en')!),
    stations: null,
    problem: null,
    busy: false,
    leader: false,
    ...over,
  })
  const windowOf = (pick: DepartmentPickModel, locale: FloorLocale = 'en'): string => drawIn(locale, ['floor-basket'], createElement(DepartmentPickWindow, { model: pick, onAction: () => undefined }))

  it('after the one tap the server answered with the team\'s line\'s station: closed — no second window', () => {
    expect(windowOf(model({ open: false }))).toBe('')
  })

  it('open with no station question: the departments\' tiles, never "Which one?"', () => {
    const html = windowOf(model())
    expect(html).toContain('class="fw-dpick"')
    expect(html).not.toContain(QUESTION)
    expect(html).not.toContain('fw-bk-picks')
  })

  it('only when the server answered "choose": the question and the names, once', () => {
    const html = windowOf(model({ stations: [SEW_1, SEW_2, SEW_L2] }))
    expect(html).toContain(QUESTION)
    expect(html).toContain('fw-bk-picks')
    for (const name of [SEW_1.name, SEW_2.name, SEW_L2.name]) expect(html.split(name).length - 1).toBe(1)
    expect(html).not.toContain('class="fw-dpick"')
  })

  it('no new words: the question is the one of before, in en and it', () => {
    expect(QUESTION).toBe('This department has several stations. Which one?')
    expect(CATALOGUE.it['floor-basket']!['dept.chooseStation']).toBe('Questo reparto ha più postazioni. Quale?')
  })
})
