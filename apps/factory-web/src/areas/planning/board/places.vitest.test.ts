import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BOARD, DEPTH, designScreen, SITES } from './fixtures'
import { BoardView } from './view/BoardView'
import type { BoardViewModel } from './view-model'

/** The controls of the board stay where they are when it is read: the site and the line of the plan above them have their place. */
const model = (more: Partial<BoardViewModel>): BoardViewModel => ({ ...designScreen.cases[0]!.model, depth: DEPTH, sites: [], ...more })
const draw = (more: Partial<BoardViewModel>, locale: (typeof LOCALES)[number] = 'en') => render(createElement(BoardView, { model: model(more) }), locale)
const LOADING = { status: 'loading' } as const

describe('the planning board, while it is read', () => {
  it('the line of the plan has its place, in words as long as the real ones, that nobody reads or presses', () => {
    for (const locale of LOCALES) {
      const html = draw({ read: LOADING }, locale)
      const place = /<p class="fw-pb-plan is-coming" aria-hidden="true" inert="">(.*?)<\/p>/.exec(html)
      expect(place, locale).not.toBeNull()
      const real = /<p class="fw-pb-plan">(.*?)<\/p>/.exec(draw({ read: { status: 'ready', value: BOARD }, sites: SITES.slice(0, 1) }, locale))
      expect(Math.abs(textOf(place![1]!).length - textOf(real![1]!).length), locale).toBeLessThan(12)
      expect(place![1]).toContain('tabindex="-1"')
    }
    expect(readFileSync(new URL('./board.css', import.meta.url), 'utf8')).toMatch(/\.fw-pb-plan\.is-coming \{\s+visibility: hidden;/)
  })

  it('the only site is named as soon as it is known, before that it has its place; nothing is said of saving before there is a board', () => {
    expect(draw({ read: LOADING })).toMatch(/<span class="fw-pb-site"><span class="nds-skeleton"/)
    const known = draw({ read: LOADING, sites: SITES.slice(0, 1) })
    expect(known).toContain(`<span class="fw-pb-site">${SITES[0]!.code} · ${SITES[0]!.name}</span>`)
    expect(textOf(known)).toContain('Reading the board…')
    expect(textOf(known)).not.toContain('Moves save as you make them')
  })

  it('read, or not read: no place is left', () => {
    expect(draw({ read: { status: 'ready', value: BOARD }, sites: SITES.slice(0, 1) })).not.toContain('is-coming')
    const failed = draw({ read: { status: 'error', problem: 'offline' } })
    expect(failed).not.toContain('fw-pb-plan')
    expect(failed).not.toContain('fw-pb-site')
  })
})
