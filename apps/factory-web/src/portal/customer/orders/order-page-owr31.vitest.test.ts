import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s2-31 (look round 5, LF2/look/S2.md § "Real-side round 5" › "Next PR — S2's" items 5, 6, 7) — the portal order page's windows and
 * tabs as the prototype draws them: the "I paid" window (M-53; P/rec.js moneyModal 'opaid'), the Lines tab (M-109; P/rec.js linesTab),
 * the Overview's Asks & changes, the All changes window and the Ask for a change window (M-7 / M-47 / M-40; P/rec.js changesWindow,
 * waitingOf, P/app.js askchg). Made-up data only. Written, run through heavy.sh with the touched folders.
 */

// ── M-53: "I paid: tell the factory" ───────────────────────────────────────────────────────────────────────────────────────────────
describe('M-53 — "I paid": ONE grey box of three figures, the choice cards, five How pills (P/rec.js moneyModal opaid)', () => {
  const tab = read('./view/MoneyTab.tsx')
  const notice = tab.slice(tab.indexOf('function NoticeWindow('))
  const css = read('./view/order-tabs.css')

  it('the three figures sit in ONE box of three columns (Still to pay red), not three tiles', () => {
    expect(notice).toContain('<div className="fw-pord-money" role="group"')
    expect(notice.match(/className="fw-pord-money-k"/g)).toHaveLength(3)
    expect(notice).toContain('<div className="is-owe">')
    expect(notice).not.toContain('<MetricStrip')
    expect(css).toContain('.fw-pord-money { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));')
    expect(css).toContain('.fw-pord-money .is-owe .fw-pord-money-v { color: var(--nds-danger-text); }')
    // the design's `.cc-money.three` keeps three columns on a phone: no phone rule changes them
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).not.toContain('.fw-pord-money {')
  })

  it('the two choices are the design’s choice cards: the icon tile at the left, the words, the round mark at the right; the picked one filled', () => {
    expect(notice).toContain("choice('step', Check,")
    expect(notice).toContain("choice('part', Hourglass, page('money.mode.partTitle'), page('money.mode.part'))")
    const card = notice.slice(notice.indexOf('const choice = '), notice.indexOf('return (\n    <WindowShell'))
    expect(card.indexOf('fw-pord-choice-i')).toBeLessThan(card.indexOf('fw-pord-choice-t'))
    expect(card.indexOf('fw-pord-choice-t')).toBeLessThan(card.indexOf('type="radio"'))
    expect(card).toContain("className={`fw-pord-choice${on ? ' is-on' : ''}`}")
    expect(notice).not.toContain('<RadioCard')
  })

  it('"How was it paid?" five separate pills (Bank transfer pressed first), 34 high; the amount after its mark; the date 170 wide', () => {
    expect(notice).toContain('<span className="fw-pord-pchips" role="group" aria-labelledby="fw-pord-how">')
    expect(notice).toContain('<FilterChip key={how} pressed={draft.method === words} onClick={() => set({ method: words })}>')
    expect(notice).not.toContain('<SegmentedControl')
    expect(css).toContain('.fw-pord-pchips .nds-fchip { height: 34px; padding: 0 13px; border-radius: 17px;')
    expect(notice).toContain('prefix={mark || undefined} affix="outside" fieldClassName="fw-pord-amt"')
    expect(notice).toContain('<div className="fw-pord-two is-date">')
    expect(css).toContain('.fw-pord-two.is-date { grid-template-columns: 170px minmax(0, 1fr); }')
    expect(read('./OrderPage.tsx')).toContain("method: pageT('money.how.BANK')")
    for (const locale of ['en', 'it'] as const) for (const how of ['BANK', 'CASH', 'CARD', 'PAYPAL', 'OTHER']) expect(CATALOGUE[locale]['portal-order-page']![`money.how.${how}`], `${locale} ${how}`).toBeTruthy()
  })
})
