import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { CardTabView } from '../plant/ppe/card/view/CardTabView'
import { JobSheetView } from '../plant/jobs/sheet/view/JobSheetView'

/**
 * owr-gh-s2-hydration (glitch hunt 2026-12-07, row SWF-418: the final crawl saw "Minified React error #418 … args[]=text" on a
 * print page). A print page keeps "now" in `useState(() => new Date()…)` (or reads it in the render) and writes it in the FIRST
 * render ("Printed on 07/12/2026, 22:06 by …"), before anything is read: the server draws it, then the browser draws it again at
 * hydration — a minute later, the text differs and React throws #418. The printed time is meant to be "now" and may differ by a
 * minute, so the element that holds it carries `suppressHydrationWarning` (React then keeps the server's text and throws nothing;
 * it works one level deep, so it sits on the element whose text is the time).
 * These pages draw their OWN printed line (not the shared PrintView's). No DOM here (environment node, and renderToStaticMarkup
 * drops the attribute): the attribute is pinned in the source, and two pages are drawn in their first state to show the time is
 * there before any read (why they need it).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

/** Each page's own printed line, as it stands with the attribute (file → the element's opening and the time it holds). */
const PRINTED_LINES: readonly (readonly [string, string])[] = [
  ['./employees/badges/view/BadgeSheetView.tsx', `<p className="fw-pp-hint" suppressHydrationWarning>{t('print.meta', { at: formatDateTime(model.at, { locale, timeZone: TIME_ZONE }), person: model.person })}</p>`],
  ['./employees/print/view/StaffPrintView.tsx', `<p className="fw-pp-hint" suppressHydrationWarning>{t('print.meta', { at: formatDateTime(model.at, place), person: model.person })}</p>`],
  ['./shifts/print/view/RosterPrintView.tsx', `<p className="fw-pp-hint" suppressHydrationWarning>{t('print.meta', { company: model.company, at: formatDateTime(model.at, { locale, timeZone: TIME_ZONE }), person: model.person })}</p>`],
  ['./skills/print/view/MatrixPrintView.tsx', `<p suppressHydrationWarning>{t('print.by', { name: model.person, at: formatDateTime(model.at, { locale, timeZone: TIME_ZONE }) })}</p>`],
  ['./piecerates/sheet/view/RateSheetView.tsx', `<p className="fw-pr8-hint" suppressHydrationWarning>\n            {model.company} · {t('sheet.printed', { when: formatDateTime(model.printedAt, { locale, timeZone: TIME_ZONE }) })}`],
  ['../plant/jobs/sheet/view/JobSheetView.tsx', `<p className="fw-pl-hint" suppressHydrationWarning>{t('print.meta', { at: formatDateTime(model.at, place), person: model.person })}</p>`],
  ['../plant/machines/tags/view/TagsView.tsx', `<p className="fw-pl-hint" suppressHydrationWarning>{t('print.meta', { at: formatDateTime(model.at, { locale, timeZone: TIME_ZONE }), person: model.person })}</p>`],
  ['../plant/ppe/card/view/CardTabView.tsx', `<p className="fw-ppe-muted" suppressHydrationWarning>{t('card.printed', { at: when(model.at), person: model.person })}</p>`],
  ['../plant/requests/print/view/RequestsPrintView.tsx', `<p className="fw-pl-hint" suppressHydrationWarning>{t('print.meta', { at: formatDateTime(model.at, place), person: model.person })}</p>`],
  ['../quality/holds/tag/view/HoldTagsView.tsx', `<p className="fw-q-hint" suppressHydrationWarning>{t('tag.meta', { at: formatDateTime(model.at, { locale }), person: model.person })}</p>`],
]

describe('owr-gh-s2-hydration — a print page’s own printed time never throws #418', () => {
  it.each(PRINTED_LINES)('%s: the element that holds the printed time carries suppressHydrationWarning', (file, line) => {
    expect(source(file)).toContain(line)
  })

  it('every own printed line of these pages carries it (none left without)', () => {
    for (const [file] of PRINTED_LINES) {
      const lines = source(file).split('\n')
      const timed = lines.flatMap((text, index) => (/formatDateTime\(model\.(at|printedAt)\b|when\(model\.at\)/.test(text) ? [index] : []))
      expect(timed.length, file).toBeGreaterThan(0)
      for (const index of timed) {
        // The time sits on the same line as its <p …> (or one line under it: the rate sheet's two-line <p>).
        const own = lines[index]!.includes('<p') ? lines[index]! : (lines[index - 1] ?? '')
        expect(own, `${file}: ${lines[index]!.trim()}`).toContain('suppressHydrationWarning')
      }
    }
  })

  it('the job sheet writes its printed time before the job is read (the first render: the server and the browser both draw it)', () => {
    const at = '2026-12-07T21:06:00.000Z' // 22:06 in Rome
    const html = render(createElement(JobSheetView, { model: { person: 'Otto Owner', at, address: '/w/SCA/plant/jobs/j1', job: { value: null, problem: null } } }))
    expect(textOf(html)).toContain('22:06')
    expect(textOf(html)).toContain('Otto Owner')
  })

  it('the PPE card writes its printed time while the card is still read', () => {
    const at = '2026-12-07T21:06:00.000Z'
    const html = render(createElement(CardTabView, { model: { canView: true, at, person: 'Otto Owner', cards: [{ id: 'e1', value: null, problem: null }] } }))
    expect(textOf(html)).toContain('22:06')
    expect(textOf(html)).toContain('Otto Owner')
  })
})
