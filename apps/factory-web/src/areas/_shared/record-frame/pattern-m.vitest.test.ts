import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { PEOPLE_WAITING } from '../../people/_shared/parts'
import { PLANT_WAITING } from '../../plant/_shared/parts'
import { INSTRUCTION_WAITING } from '../../production/instructions/view/parts'
import { LIBRARY_WAITING } from '../../products/library/parts'
import { QUALITY_WAITING } from '../../quality/_shared/parts'
import { bandOf } from './band-testing'
import { RecordTabs, RecordWaiting, waitingOf, waitingStateOf, type RecordWaitingProps } from './pattern-m'

/**
 * owr-b-19 (19.1) — the ONE set of pattern-M parts (areas/_shared/record-frame/pattern-m.tsx): `RecordTabs`, `RecordWaiting`, `FrameDoors`
 * are defined there and nowhere else (the band PRs 5c, 6b and 6c each had made them: library/parts, quality/_shared/record-band,
 * people/_shared/parts PeopleWaiting, plant/_shared/parts PlantWaiting + FrameDoors, instructions/view/parts, the work order's own
 * FrameDoors). Each area keeps its words (its catalogue) and its classes through ONE look constant; the markup is the copies' own.
 */

const SRC = fileURLToPath(new URL('../../../', import.meta.url))
const filesOf = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesOf(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
const EN = (ns: string, key: string): string => CATALOGUE.en[ns]![key]!
const BACK = { href: '/w/DEMO/products/materials', label: 'Materials & trims' }
const draw = (props: RecordWaitingProps): string => render(createElement(RecordWaiting, props))
/** The frame's body (after the band): the state card. */
const bodyOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-body"'))

describe('owr-b-19 19.1 — ONE RecordTabs, ONE RecordWaiting, ONE FrameDoors', () => {
  it('only pattern-m.tsx defines them; the area copies (PeopleWaiting, PlantWaiting, quality record-band.tsx) are gone', () => {
    const defined = filesOf(join(SRC, 'areas'))
      .filter((path) => /\bfunction (RecordTabs|RecordWaiting|FrameDoors|PeopleWaiting|PlantWaiting)\b/.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(SRC.length))
    expect(defined).toEqual(['areas/_shared/record-frame/pattern-m.tsx'])
    expect(filesOf(join(SRC, 'areas/quality/_shared')).some((path) => path.endsWith('record-band.tsx'))).toBe(false)
  })

  it('each area keeps its catalogue and its classes in ONE look', () => {
    expect(LIBRARY_WAITING).toEqual({ ns: 'library', hint: 'fw-lib-hint fw-lib-inline', stack: 'fw-lib-skeleton', skeletonWidth: 240 })
    expect(INSTRUCTION_WAITING).toEqual({ ns: 'production-instructions', hint: 'fw-wi-hint fw-wi-inline', stack: 'fw-wi-skeleton', skeletonWidth: 240 })
    expect(PEOPLE_WAITING).toEqual({ ns: 'people', keys: 'loaded', wrap: 'fw-pp', hint: 'fw-pp-hint', stack: 'fw-pp-stack tight' })
    expect(PLANT_WAITING).toEqual({ ns: 'plant', keys: 'loaded', wrap: 'fw-pl', hint: 'fw-pl-hint', stack: 'fw-pl-stack tight' })
    expect(QUALITY_WAITING.ns).toBe('quality')
    expect(typeof QUALITY_WAITING.card).toBe('function')
  })

  it('a state from a problem key, and from a read (`ready` without its value: missing)', () => {
    expect([null, undefined, 'problem.notFound', 'problem.forbidden', 'problem.unavailable'].map(waitingStateOf)).toEqual(['loading', 'loading', 'notFound', 'forbidden', 'error'])
    expect(waitingOf({ status: 'loading' })).toEqual({ state: 'loading', problem: null })
    expect(waitingOf({ status: 'error', problem: 'problem.network' })).toEqual({ state: 'error', problem: 'problem.network' })
    expect(waitingOf({ status: 'forbidden' })).toEqual({ state: 'forbidden', problem: null })
    expect(waitingOf({ status: 'ready' })).toEqual({ state: 'notFound', problem: null })
  })
})

describe('owr-b-19 19.1 — RecordWaiting draws each copy\'s markup', () => {
  it('the library: the design band, a 240 px title skeleton while read, its hint and skeleton rows', () => {
    const html = draw({ look: LIBRARY_WAITING, recordType: 'Item', back: BACK, state: 'loading' })
    expect(bandOf(html)).toContain('class="fw-rcf-dband"')
    expect(bodyOf(html)).toContain('class="fw-lib-hint fw-lib-inline" role="status"')
    expect(bodyOf(html)).toContain('class="fw-lib-skeleton"')
    expect(textOf(bodyOf(html))).toContain(EN('library', 'record.loading'))
  })

  it('the library: missing → its state title in the band and the card, the way back in its words; failed → the problem and Try again', () => {
    const missing = draw({ look: LIBRARY_WAITING, recordType: 'Item', back: BACK, state: 'notFound' })
    expect(textOf(bandOf(missing))).toContain(EN('library', 'record.state.notFound.title'))
    expect(textOf(bodyOf(missing))).toContain(EN('library', 'record.state.notFound.body'))
    expect(textOf(bodyOf(missing))).toContain(EN('library', 'record.backToList'))
    const failed = draw({ look: LIBRARY_WAITING, recordType: 'Item', back: BACK, state: 'error', problem: null })
    expect(textOf(bodyOf(failed))).toContain(EN('library', 'record.state.error.body'))
    expect(textOf(bodyOf(failed))).toContain(EN('library', 'common.retry'))
  })

  it('People: the record\'s kind as the band\'s title, the note first inside `fw-pp`, its own refusal words, the way back in the back link\'s words', () => {
    const html = draw({ look: PEOPLE_WAITING, recordType: 'Employee', back: { href: '/w/DEMO/people/employees', label: 'Employees' }, state: 'forbidden', title: 'Employee', note: createElement('p', { className: 'note-stand-in' }, 'privacy') })
    expect(textOf(bandOf(html))).toContain('Employee')
    const body = bodyOf(html)
    expect(body).toContain('<div class="fw-pp"><p class="note-stand-in">privacy</p>')
    expect(textOf(body)).toContain(EN('people', 'problem.forbidden'))
    expect(textOf(body)).toContain(EN('people', 'record.forbiddenBody'))
    expect(textOf(body)).toContain('Employees')
  })

  it('Plant: the refusal\'s sentence the page gives (the right it needs), inside `fw-pl`', () => {
    const html = draw({ look: PLANT_WAITING, recordType: 'Incident', back: { href: '/w/DEMO/plant/incidents', label: 'Incidents' }, state: 'forbidden', title: 'Incident', forbidden: 'Needs the incidents right.' })
    expect(bodyOf(html)).toContain('<div class="fw-pl">')
    expect(textOf(bodyOf(html))).toContain('Needs the incidents right.')
    expect(textOf(bodyOf(html))).toContain(EN('plant', 'problem.forbidden'))
  })

  it('Quality: the problem\'s title in the band and its own card (RecordProblem with the way back); while read, its own skeleton', () => {
    const missing = draw({ look: QUALITY_WAITING, recordType: 'Inspection', back: { href: '/w/DEMO/quality/inspections', label: 'Inspections' }, problem: 'problem.notFound' })
    expect(textOf(bandOf(missing))).toContain(EN('quality', 'record.notFoundTitle'))
    expect(bodyOf(missing)).toContain('class="fw-q-link"')
    expect(bodyOf(missing)).toContain('href="/w/DEMO/quality/inspections"')
    const reading = draw({ look: QUALITY_WAITING, recordType: 'Inspection', back: { href: '/w/DEMO/quality/inspections', label: 'Inspections' } })
    expect(bodyOf(reading)).toContain('class="fw-q-loading"')
  })

  it('a page\'s own card with its own band title (a "no access" card)', () => {
    const html = draw({ look: QUALITY_WAITING, recordType: 'LabelTemplate', back: { href: '/w/DEMO/compliance/labels', label: 'Labels & marking' }, state: 'forbidden', title: 'No access here', children: createElement('p', { className: 'own-card' }, 'own') })
    expect(textOf(bandOf(html))).toContain('No access here')
    expect(bodyOf(html)).toContain('<p class="own-card">own</p>')
    expect(bodyOf(html)).not.toContain('fw-q-link')
  })
})

describe('owr-b-19 19.1 — RecordTabs', () => {
  it('one section draws none; two or more draw the DS link tabs named by the page\'s catalogue', () => {
    expect(render(createElement(RecordTabs, { ns: 'library', tabs: [{ id: 'a', label: 'A' }], active: 'a', tabHref: (tab: string) => `?tab=${tab}` }))).toBe('')
    const html = render(createElement(RecordTabs, { ns: 'quality', tabs: [{ id: 'a', label: 'A', count: 2 }, { id: 'b', label: 'B' }], active: 'a', tabHref: (tab: string) => `?tab=${tab}` }))
    expect(html).toContain(`aria-label="${EN('quality', 'record.tabsLabel')}"`)
    expect(html).toContain('href="?tab=b"')
  })
})
