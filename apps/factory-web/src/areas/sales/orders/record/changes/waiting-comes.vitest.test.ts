import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { ChangesTab } from './view/ChangesTab'

/** "Waiting" while the production read is on its way: what the page knows already has its place, so the card does not grow under the finger for it. */
const record = designScreen.cases.find((item) => item.id === 'design-yes')!.model.record
const order = (record.order as { readonly value: Parameters<typeof ChangesTab>[0]['order'] }).value
const wait = (kind: string, id: string) => ({ kind, door: { type: 'X', id }, since: '2026-11-20T10:00:00Z', late: false, label: { en: `Words of ${id}`, it: `Parole di ${id}` } })
const page = { waits: { rows: { forYou: [wait('CHANGE_REQUEST', 'one')], onOther: [wait('APPROVAL', 'two'), wait('APPROVAL', 'three')] }, other: 'Moto Demo', open: false, onShow: () => undefined, onClose: () => undefined, doors: {}, onAllChanges: null }, message: null, mayReply: false, mark: null, unread: false }
const draw = (more: object) => render(createElement(ChangesTab, { order, model: { ...record, ...more } as unknown as typeof record }))
/** The card "Waiting" alone. */
const card = (html: string) => html.slice(html.indexOf('id="waiting"'), html.indexOf('id="freeze"'))

describe('Waiting, while it is read', () => {
  it('each row that is known has a grey box of its own size, which nobody reads or presses; no address of a row is said twice', () => {
    const html = card(draw({ page, production: { status: 'loading' } }))
    expect(html).toContain('<div class="fw-oc-comes" aria-hidden="true" inert="">')
    expect(html.match(/class="fw-oc-crow( is-mine)?"/g)).toHaveLength(3)
    expect(html).toContain('class="fw-first-read"')
    expect(textOf(html)).toContain('Reading what waits')
    // The door to Production stands in the head before and after: on a phone it takes a line of its own.
    expect(html).toMatch(/fw-pt-head-r">(?:(?!fw-oc-comes).)*tab=production/)
    expect(html).not.toMatch(/fw-oc-crow[^>]* id="/)
  })

  it('nothing known that waits: no rows that go away again; the answer there: no grey box', () => {
    expect(card(draw({ production: { status: 'loading' } }))).not.toContain('fw-oc-comes')
    const ready = card(draw({ page }))
    expect(ready).not.toContain('fw-oc-comes')
    expect(textOf(ready)).toContain('Words of one')
  })

  it('a read that failed says so, and holds nothing', () => {
    const html = card(draw({ page, production: { status: 'failed', problem: 'problem.read.unavailable' } }))
    expect(html).not.toContain('fw-oc-comes')
    expect(html).not.toContain('fw-first-read')
  })

  it('the box is the row itself, its words unseen; what stands under the card waits for it a little longer than elsewhere', () => {
    const css = readFileSync(new URL('./view/changes.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-oc-comes \.fw-oc-crow > \* \{ visibility: hidden; \}/)
    expect(css).toContain('.fw-oc { --fw-still: 2s; }')
  })
})
