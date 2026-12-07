import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { lineCan, lineReads, NOT_THE_LEADS } from './model'
import { LineViewScreen } from './view/LineViewScreen'

/**
 * owr-a-gh10 (glitch hunt 2026-12-07, BASE's page sweep, row "BUILD-A · P3"): an operator who opened /floor/lineview by its address saw
 * the honest "You may not do this here", but the page still sent its 7 reads on open and every 30 s, each answered 403. The Line view is
 * the team leader's (`floor.lead`: its tile and a LINE tablet's landing): without it the page shows the design's "No permission" step at
 * once and asks the office nothing. Made-up rights.
 */

const source = readFileSync(new URL('./LineView.tsx', import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-lineview', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (locale: 'en' | 'it') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, createElement(LineViewScreen, { model: { ...designScreen.cases.find((entry) => entry.id === 'no-permission')!.model, step: { kind: 'problem', problem: NOT_THE_LEADS } } })))

describe('owr-a-gh10 — the Line view asks nothing of a person who may not lead', () => {
  it('waits for the person, reads for a team leader, says "not yours" to anyone else', () => {
    expect(lineReads(false, lineCan(['floor.lead']))).toBe('wait')
    expect(lineReads(true, lineCan(['floor.lead', 'production.calls.answer']))).toBe('read')
    expect(lineReads(true, lineCan(['floor.work', 'production.scan']))).toBe('notYours')
    expect(lineReads(true, lineCan([]))).toBe('notYours')
    expect(NOT_THE_LEADS).toEqual({ kind: 'forbidden', path: null, message: null })
  })

  it('reads, re-reads every 30 s and follows the live changes only for the team leader', () => {
    expect(source).toMatch(/const reads = lineReads\(Boolean\(me\), can\)/)
    expect(source).toMatch(/if \(reads === 'notYours'\) setStep\(\{ kind: 'problem', problem: NOT_THE_LEADS \}\)\s*else if \(reads === 'read'\) void read\(\)/)
    expect(source).toMatch(/if \(reads !== 'read' \|\| !online\) return\s*const again = \(\)/)
    expect(source).toMatch(/useLiveChanges\([^\n]*, reads === 'read' && online\)/)
    expect(source).not.toMatch(/if \(me\) void read\(\)/)
  })

  it('the step it shows is the design\'s "No permission" words, in English and Italian', () => {
    const tasks = (locale: 'en' | 'it') => CATALOGUE[locale]['floor-tasks']!['problem.forbidden.title']!
    expect(tasks('en')).toBe('You may not do this here')
    expect(draw('en')).toContain(tasks('en'))
    expect(draw('it')).toContain(tasks('it'))
  })
})
