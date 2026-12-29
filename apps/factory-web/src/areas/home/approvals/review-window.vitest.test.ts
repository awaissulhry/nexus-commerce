import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { DEPTH_CASES } from './depth/fixtures'
import { InboxView } from './view/InboxView'
// F-SA-240: the customer request window, one of the inbox's windows, mounted with its own props.
import { openIdOf } from './inbox'
import type { InboxViewModel } from './model'
import { REQUEST_CASES } from './requests/fixtures'

// The DS DetailModal opens only in a browser (after hydration, in a portal): here it draws in place — its title, its tab row's
// labels and its content — so the review window itself is checked.
vi.mock('@nexus/ui/patterns', async (original) => {
  const actual = await original<typeof import('@nexus/ui/patterns')>()
  // F-SA-240: the ‹ › arrows' list drawn as its ids (`data-walk`), to compare the windows' lists.
  const DetailModal = ({ open, title, tabs, children, nav }: { open: boolean; title?: unknown; tabs?: readonly { id: string; label: string }[]; children?: unknown; nav?: { ids: readonly string[]; current: string } }) =>
    open
      ? createElement(
          'section',
          { role: 'dialog' },
          createElement('h2', null, title as never),
          createElement('nav', { 'data-tabs': '' }, ...(tabs ?? []).map((tab) => createElement('span', { key: tab.id, 'data-tab': tab.id }, tab.label))),
          nav ? createElement('p', { 'data-walk': nav.ids.join(','), 'data-at': nav.current }) : null,
          children as never,
        )
      : null
  return { ...actual, DetailModal }
})

/**
 * B-TH-270 (threads plan TH-6, PL6; 08-tabs O-HOME-APV; picture 40): the review window of Home › Approvals drawn — two tabs (Change ·
 * Context & history), Context & history holding the approval history with its signature meanings (R1-G05: its own read), and the
 * request's thread docked in the window's right column, once, beside both tabs, office notes only (an approval has no party).
 */

const View = designScreen.view as ComponentType<{ model: unknown }>
const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
  const found = designScreen.cases.find((entry) => entry.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return render(createElement(View, { model: found.model }), locale)
}
const threadOf = (html: string) => {
  const at = html.indexOf('class="fw-apv-window-thread"')
  return at < 0 ? '' : html.slice(at)
}
const tabsOf = (html: string) => [...html.matchAll(/data-tab="([a-z]+)"/g)].map((match) => match[1])

describe('the second yes to an answer in the name of a customer, about money', () => {
  it('who reads no prices: who says yes stands there by name, in both languages; the no is theirs', () => {
    for (const [locale, held, line] of [['en', 'This question speaks of money. Who reads prices answers it: Lucia Conti.', 'speaks of money'], ['it', 'Questa domanda parla di soldi. Risponde chi legge i prezzi: Lucia Conti.', 'parla di soldi']] as const) {
      const text = textOf(draw('for-customer-money', locale))
      expect(text).toContain(held)
      expect(text.split(line)).toHaveLength(2) // said once
      expect(text).not.toContain('12,400')
    }
  })
  it('who reads prices reads what the customer was asked', () => {
    expect(textOf(draw('for-customer-reads'))).toContain('The customer was asked: “Two jackets more: the order is 12,400.00 € now. Is that right?”')
    expect(textOf(draw('for-customer-reads', 'it'))).toContain('Al cliente abbiamo chiesto: «Two jackets more')
    expect(textOf(draw('for-customer-reads'))).not.toContain('speaks of money')
  })
})

describe('B-TH-270: the review window — Change · Context & history, the request’s thread docked in it (PL6)', () => {
  it('two tabs in the window: Change and Context & history (no Conversation, no History)', () => {
    for (const id of ['w2b-307-review', 'w2b-307-review-context', 'th-270-review-thread']) expect(tabsOf(draw(id)), id).toEqual(['change', 'context'])
    const html = draw('w2b-307-review')
    // The window (the dialog) up to its thread column: its title, its tab row, the tab's content.
    const shown = textOf(html.slice(html.indexOf('role="dialog"'), html.indexOf('class="fw-apv-window-thread"')))
    expect(shown).toContain('Context & history')
    expect(shown).not.toMatch(/\bConversation\b|\bHistory\b/)
    expect(textOf(draw('w2b-307-review', 'it'))).toContain('Contesto e cronologia')
  })

  it('Context & history keeps the facts and Open full page, then the approval history with each signature’s meaning (R1-G05)', () => {
    const text = textOf(draw('w2b-307-review-context'))
    expect(text).toContain('Approval history')
    expect(text).toContain("Marco Demo approved as 'Reviewed'")
    expect(text).toContain('Prices checked against the tannery list.')
    const it_ = textOf(draw('w2b-307-review-context', 'it'))
    expect(it_).toContain('Cronologia delle approvazioni')
    // The history is its own read (the approval history), never the thread's Changes view.
    const html = draw('w2b-307-review-context')
    expect(html.indexOf('Approval history')).toBeLessThan(html.indexOf('class="fw-apv-window-thread"'))
  })

  it('ONE thread docked in the window’s right column beside both tabs, its "⋯" holding Activity’s tools (R-ACT); no record panels', () => {
    for (const id of ['w2b-307-review', 'w2b-307-review-context', 'th-270-review-thread']) {
      const html = draw(id)
      expect(html.match(/class="fw-apv-window-thread"/g)?.length, id).toBe(1)
      expect(html.match(/class="fw-rt-column[ "]/g)?.length, id).toBe(1)
      expect(threadOf(html), id).toContain('aria-label="Thread tools"')
      expect(html, id).not.toContain('fw-rp-tabs')
    }
    // The thread follows the tab's content (the right column), never above it.
    const html = draw('th-270-review-thread')
    expect(html.indexOf('class="fw-apv-window-body"')).toBeLessThan(html.indexOf('class="fw-apv-window-thread"'))
  })

  it('an approval is internal: office notes only — no "Reply to", no e-mail, no customer in its thread (W08, W25)', () => {
    for (const locale of LOCALES) {
      const thread = textOf(threadOf(draw('th-270-review-thread', locale)))
      expect(thread.length, locale).toBeGreaterThan(20)
      expect(thread, locale).not.toMatch(/Reply to (?!the customer)|Rispondi a /)
      expect(thread, locale).not.toMatch(/@[a-z0-9-]+\.example/)
      expect(thread, locale).not.toMatch(/Brand Alpha|Brand Beta/)
    }
  })

  it('without threads.read the page passes no thread: the window is the tabs alone, no empty column, no locked box', () => {
    const found = DEPTH_CASES.find((entry) => entry.id === 'th-270-review-thread')!
    const html = render(createElement(InboxView, { model: found.model }))
    expect(textOf(html)).toContain('Context & history')
    expect(html).not.toContain('fw-apv-window')
    expect(html).not.toContain('aria-label="Thread tools"')
  })
})

describe('F-SA-240: Home › Approvals behaves as before — its windows walk ONE list, the inbox’s rows (P24)', () => {
  const walkOf = (html: string) => /data-walk="([^"]*)"/.exec(html)?.[1]?.split(',') ?? null
  const atOf = (html: string) => /data-at="([^"]*)"/.exec(html)?.[1] ?? null
  const inbox = (model: InboxViewModel) => render(createElement(InboxView, { model, actions: { onOpen: () => undefined } }))

  it('a customer request’s window walks every row that opens a window here, in the list’s order, as the task review does', () => {
    const request = REQUEST_CASES.find((entry) => entry.id === 'f-pr-08-rush')!.model
    const rows = (request.rows.items ?? []).map(openIdOf).filter((id): id is string => id !== null)
    const walked = walkOf(inbox(request))
    expect(walked).toEqual(rows)
    expect(atOf(inbox(request))).toBe(request.requestReview!.id)
    // The task review of the same inbox walks the same rows (one rule for every window of the inbox).
    const task = DEPTH_CASES.find((entry) => entry.id === 'w2b-307-review')!.model
    const taskRows = (task.rows.items ?? []).map(openIdOf).filter((id): id is string => id !== null)
    expect(walkOf(inbox(task))).toEqual(taskRows)
  })

  it('without a way to open another (a design case): no arrows, the window still draws', () => {
    const request = REQUEST_CASES.find((entry) => entry.id === 'f-pr-08-rush')!.model
    const html = render(createElement(InboxView, { model: request }))
    expect(walkOf(html)).toBeNull()
    expect(textOf(html)).toContain('Urgent – asked · SO-DEMO-0101')
  })
})

describe('a quote with a line that nobody priced', () => {
  const found = () => DEPTH_CASES.find((entry) => entry.id === 'w2b-307-quote')!
  const withZero = () => {
    const model = found().model as InboxViewModel
    const open = model.quoteReview!
    const value = (open.quote as { value: { issues: object[]; lines: { id: string; seq: number }[] } }).value
    const line = value.lines[0]!
    return { seq: line.seq, model: { ...model, quoteReview: { ...open, quote: { status: 'ready', value: { ...value, issues: [...value.issues, { code: 'NOT_PRICED', severity: 'WARNING', path: '', message: '', lineId: line.id, size: null }] } } } } }
  }
  it('its review says it before the yes, as the window on the quote does; a priced one says nothing of it', () => {
    const { seq, model } = withZero()
    for (const [locale, title, words] of [['en', `Line ${seq} has no price`, 'The customer pays nothing for it. Approve it only if it is free.'], ['it', `La riga ${seq} non ha un prezzo`, 'Il cliente non paga nulla. Approva solo se è gratis.']] as const) {
      const html = render(createElement(InboxView as never, { model }), locale)
      expect(textOf(html), locale).toContain(title)
      expect(textOf(html), locale).toContain(words)
      expect(textOf(render(createElement(InboxView as never, { model: found().model }), locale)), locale).not.toContain(words)
    }
  })
})
