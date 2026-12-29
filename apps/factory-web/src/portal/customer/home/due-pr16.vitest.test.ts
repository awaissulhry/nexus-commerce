import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { ApprovalRead } from './api'
import { NS } from './model'
import { ApproveDialog, type ApproveDialogModel } from './view/ApproveDialog'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * PR-16 (video look CUS-02 step 5): the Approve pop-up's "Answer by" read "07/11/2026, 18:00Due now" — the date and the countdown ran
 * together (`.fw-pch-due` had no style anywhere, and nothing stood between them). Now the countdown is its own DS Pill beside the date,
 * a space between them in the words too, red once the answer is due, amber before; the class is styled (the samples' `.fw-psmp-due`).
 */

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 10, 7, 17, 0) // 7 Nov 2026, 18:00 in Rome
const page = (dueAt: string, locale: 'it' | 'en', status: ApprovalRead['request']['status'] = 'OPEN'): ApprovalRead => ({
  request: { id: '0190f0e2-1830-7000-8000-000000000101', kind: 'SAMPLE', label: 'JKT-ESEMPIO-01', question: 'Do you approve the sample?', from: { companyName: 'Pelletteria Esempio' }, dueAt, status, answer: null, version: 1 },
  content: { facts: [], revisedOrder: null },
  files: [],
  may: { answer: true, withChanges: false },
  locale,
})
const dialog = (dueAt: string, locale: 'it' | 'en', status: ApprovalRead['request']['status'] = 'OPEN'): ApproveDialogModel => ({ requestId: '0190f0e2-1830-7000-8000-000000000101', state: 'ready', page: page(dueAt, locale, status), position: null, decision: null, comment: '', answer: 'idle', problem: null, field: null, held: null, file: null, now: NOW })
const html = (model: ApproveDialogModel, locale: 'it' | 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS, 'shell', 'portal', 'ds-words']) }, createElement(ApproveDialog, { model })))
/** The "Answer by" value: the `.fw-pch-due` span, tags out, as a person reads it. */
const dueText = (markup: string) => {
  const from = markup.indexOf('class="fw-pch-due"')
  expect(from, 'the answer window is drawn').toBeGreaterThan(0)
  const part = markup.slice(markup.lastIndexOf('<span', from), markup.indexOf('</dd>', from) > 0 ? markup.indexOf('</dd>', from) : from + 1200)
  return { part, text: part.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() }
}

describe('a file with prices that this reader does not see', () => {
  it('is said, in both languages, and never "no files"; with none hidden the window says what it said', () => {
    for (const [locale, said, none] of [['en', 'A file with prices is not shown here. Your buyer sees it.', 'No files come with this request.'], ['it', 'Un file con prezzi non è mostrato qui. Lo vede il vostro buyer.', 'Nessun file accompagna questa richiesta.']] as const) {
      const model = dialog(new Date(NOW + 30 * HOUR).toISOString(), locale)
      const hidden = html({ ...model, page: { ...model.page!, moreFiles: 1 } }, locale)
      expect(hidden).toContain(said)
      const nobody = html({ ...model, page: { ...model.page!, moreFiles: 1, moreFilesSeen: false } }, locale)
      expect(nobody).toContain(`${said.split('.')[0]}.`)
      expect(nobody).not.toMatch(/buyer/i)
      expect(hidden).not.toContain(none)
      expect(html(model, locale)).toContain(none)
      expect(html(model, locale)).not.toContain(said)
    }
  })
})

describe('PR-16 · the Approve pop-up’s answer window: the date and the time left are two things (CUS-02 "18:00Due now")', () => {
  it('past due: "<date> Due now" with a space, "Due now" in a red DS Pill of its own — in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const { part, text } = dueText(html(dialog(new Date(NOW - 2 * HOUR).toISOString(), locale), locale))
      expect(text, locale).toMatch(locale === 'en' ? /\d{2}:\d{2} Due now/ : /\d{2}:\d{2} \S/)
      expect(text, locale).not.toMatch(/\d{2}:\d{2}[^\s]/)
      expect(part, locale).toMatch(/<span class="nds-pill danger[^"]*"><span class="nds-countdown done">/)
    }
  })

  it('still open: the countdown in an amber pill beside the date; once answered, the date alone', () => {
    const open = dueText(html(dialog(new Date(NOW + 30 * HOUR).toISOString(), 'en'), 'en'))
    expect(open.part).toMatch(/<span class="nds-pill warning[^"]*"><span class="nds-countdown">/)
    expect(open.text).toMatch(/\d{2}:\d{2} \S/)
    const answered = dueText(html(dialog(new Date(NOW - 2 * HOUR).toISOString(), 'en', 'APPROVED'), 'en'))
    expect(answered.part).not.toContain('nds-pill')
  })

  it('the class is styled once, in the Home’s own sheet (the family’s one file), and the pop-up brings it to the Waiting page too', () => {
    const css = readFileSync(new URL('./customer-home.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-pch-due \{[^}]*display: inline-flex;[^}]*gap: var\(--nds-space-8\);/)
    const view = readFileSync(new URL('./view/ApproveDialog.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import '../customer-home.css'")
  })
})
