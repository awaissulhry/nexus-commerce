import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import type { PlanModel } from './model'
import { PlanView } from './view/PlanView'

/** The head of What to buy & make while the page opens: its buttons stand where they will stand. */
const ready = designScreen.cases.find((item) => item.id === 'all-lines')!.model.model
const head = (more: Partial<PlanModel>) => {
  const html = render(createElement(PlanView, { model: { ...ready, ...more } }))
  return html.slice(html.indexOf('fw-by-head'), html.indexOf('fw-by-actions'))
}

describe('the head of the plan', () => {
  it('the page joins the live news: the place of "Live", never the longer words for a moment', () => {
    const joins = head({ live: 'connecting' })
    expect(joins).toMatch(/class="fw-kept-place" aria-hidden="true" inert=""> · Live<\/span>/)
    expect(joins).not.toContain('Refreshes every 30 s')
    expect(textOf(head({ live: 'live' }))).toContain(') · Live')
    expect(head({ live: 'live' })).not.toContain('fw-kept-place')
    // That the news are away is said at once.
    expect(textOf(head({ live: 'offline' }))).toContain('Live updates paused')
  })

  it('until the plan is read, when it was made has its place', () => {
    expect(head({ plan: { status: 'loading' } })).toMatch(/class="fw-kept-place" aria-hidden="true" inert="">Plan from [^<]+\(scheduled\)<\/span>/)
    expect(head({ plan: { status: 'error', problem: 'problem.offline' } })).not.toContain('fw-kept-place')
  })
})
