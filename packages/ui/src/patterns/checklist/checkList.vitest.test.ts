import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CheckList, type CheckItem } from './CheckList'
import { checkBlocks, checkListButton, checkListHeld, checkListSummary } from './checkListModel'

/** B-W2b-09 — CheckList / ReadinessChecklist: named checks that hold the action with their count and names. */
const CHECKS: CheckItem[] = [
  { id: 'lot', state: 'pass', name: 'Lot released' },
  { id: 'cert', state: 'fail', name: 'Certificate valid', detail: 'EN 17092 expired on 12 Oct', fix: { label: 'Upload the certificate', href: '/compliance/certificates/9' } },
  { id: 'label', state: 'warning', name: 'Care label', detail: 'Italian text only' },
  { id: 'qty', state: 'skipped', name: 'Quantity check' },
  { id: 'hold', state: 'unknown', name: 'Holds read' },
]
const Link = ({ href, children, ...rest }: { href: string; children?: ReactNode }) => h('a', { href, ...rest }, children)

describe('checkListModel', () => {
  it('holds on fail, checking and unknown; a check may say otherwise', () => {
    expect(CHECKS.map(checkBlocks)).toEqual([false, true, false, false, true])
    expect(checkBlocks({ id: 'w', state: 'warning', blocks: true })).toBe(true)
    expect(checkBlocks({ id: 'u', state: 'unknown', blocks: false })).toBe(false)
  })
  it('sums up, holds with the count and names, and words the primary', () => {
    const summary = checkListSummary(CHECKS)
    expect(summary).toMatchObject({ total: 5, open: 2, ready: false, openNames: ['Certificate valid', 'Holds read'], words: '2 of 5 checks open' })
    expect(checkListHeld(CHECKS)).toBe('2 checks open: Certificate valid, Holds read')
    expect(checkListButton('Release', CHECKS)).toBe('Release · 2 checks open')
    const ready = CHECKS.map((check) => ({ ...check, state: 'pass' as const }))
    expect(checkListHeld(ready)).toBeNull()
    expect(checkListButton('Release', ready)).toBe('Release')
    expect(checkListSummary(ready).words).toBe('All 5 checks pass')
  })
  it('never claims a pass while checks run again, and says when there is nothing to check', () => {
    const running = [{ id: 'a', state: 'checking' as const, name: 'Stock' }]
    expect(checkListSummary(running).words).toBe('Checking again…')
    expect(checkListHeld(running)).toBe('Checking again…')
    expect(checkListSummary([]).words).toBe('No checks')
    expect(checkListSummary([]).ready).toBe(false)
  })
})

describe('CheckList', () => {
  it('draws each state with its word, the reason and the fix only where it does not pass', () => {
    const html = render(h(CheckList, { checks: CHECKS, label: 'Before release', linkAs: Link }))
    expect(html).toContain('aria-label="Before release"')
    for (const word of ['Done', 'Open', 'Warning', 'Not needed', 'Unknown']) expect(html).toContain(`>${word}<`)
    expect(html).toContain('EN 17092 expired on 12 Oct')
    expect(html).toContain('href="/compliance/certificates/9"')
    expect(html).toContain('role="status"')
    expect(html).toContain('2 of 5 checks open')
  })
  it('keeps the live region when the summary is not drawn, and speaks the words it is given', () => {
    const html = render(h(CheckList, { checks: CHECKS, label: 'Prima del rilascio', summary: false, linkAs: Link, labels: { states: { pass: 'Fatto', warning: 'Attenzione', fail: 'Aperto', checking: 'Verifica', skipped: 'Non serve', unknown: 'Non noto' }, open: (o, t) => `${o} su ${t} aperti` } }))
    expect(html).toContain('class="nds-vh" role="status"')
    expect(html).toContain('2 su 5 aperti')
    expect(html).toContain('>Aperto<')
    expect(html).not.toContain('>Open<')
  })
})

/**
 * FR-9 (fix round 2026-12-21, R5 b1) — a fix in WORDS reads under the reason, in the line's wide column. In the fix place at
 * the line's end (a `nowrap` cell) a sentence took the line's width and squeezed the name and reason to a column a few letters
 * wide, broken mid-word (the Factory's Release gate, "Declara/tion", PR-26). A link or a button keeps the line's end.
 */
describe('CheckList — where a fix is drawn', () => {
  const REASON = 'The DoC and user information of revision 3 are not on file.'
  const WORDS = 'Put the signed DoC and user leaflet of this revision on file (Compliance).'
  const draw = (checks: CheckItem[], density?: 'compact') => render(h(CheckList, { checks, label: 'The gate', linkAs: Link, ...(density ? { density } : {}) }))
  /** The line (its `<li>`) that holds this text. */
  const lineOf = (markup: string, text: string): string => {
    const at = markup.indexOf(text)
    expect(at, text).toBeGreaterThan(-1)
    return markup.slice(markup.lastIndexOf('<li', at), markup.indexOf('</li>', at) + '</li>'.length)
  }
  /** The `nds-checklist-body` span of a line (it holds only spans of text, so it ends at the first `</span></span>`). */
  const bodyOf = (line: string): string => {
    const at = line.indexOf('class="nds-checklist-body"')
    expect(at).toBeGreaterThan(-1)
    const end = line.indexOf('</span></span>', at)
    expect(end).toBeGreaterThan(at)
    return line.slice(at, end + '</span></span>'.length)
  }

  it('an open check with a fix in words: the last line of the body, after the reason; nothing at the line’s end', () => {
    for (const state of ['fail', 'warning', 'unknown', 'checking'] as const) {
      const line = lineOf(draw([{ id: 'doc', state, name: 'DoC and user information', detail: REASON, fix: WORDS }]), REASON)
      expect(line, state).not.toContain('nds-checklist-fixes')
      const body = bodyOf(line)
      expect(body, state).toContain(`<span class="nds-checklist-fixtext">${WORDS}</span>`)
      expect(body.indexOf('DoC and user information'), state).toBeLessThan(body.indexOf(REASON))
      expect(body.indexOf(REASON), state).toBeLessThan(body.indexOf(WORDS))
    }
  })

  it('a fix in words with no reason, and in a compact list: still under the name', () => {
    const bare = lineOf(draw([{ id: 'a', state: 'fail', name: 'Certificate valid', fix: WORDS }]), 'Certificate valid')
    expect(bodyOf(bare)).toContain(`<span class="nds-checklist-fixtext">${WORDS}</span>`)
    const compact = lineOf(draw([{ id: 'b', state: 'warning', name: 'Care label', detail: REASON, fix: WORDS }], 'compact'), REASON)
    expect(bodyOf(compact)).toContain(`<span class="nds-checklist-fixtext">${WORDS}</span>`)
    expect(compact).not.toContain('nds-checklist-fixes')
  })

  it('a link, a button and a node stay at the line’s end, out of the body', () => {
    const markup = draw([
      { id: 'href', state: 'fail', name: 'Certificate valid', detail: REASON, fix: { label: 'Upload the certificate', href: '/compliance/certificates/9' } },
      { id: 'click', state: 'fail', name: 'Lot released', detail: 'On hold since 12 Oct', fix: { label: 'Open the hold', onClick: () => undefined } },
      { id: 'node', state: 'unknown', name: 'Holds read', detail: 'Could not read the holds', fix: h('a', { className: 'app-link', href: '#holds' }, 'Go to Holds') },
    ])
    for (const [text, fix] of [[REASON, 'Upload the certificate'], ['On hold since 12 Oct', 'Open the hold'], ['Could not read the holds', 'Go to Holds']]) {
      const line = lineOf(markup, text)
      expect(line, fix).toContain('nds-checklist-fixes')
      expect(line.indexOf('nds-checklist-fixes'), fix).toBeLessThan(line.indexOf(fix))
      expect(bodyOf(line), fix).not.toContain(fix)
      expect(line, fix).not.toContain('nds-checklist-fixtext')
    }
    expect(lineOf(markup, REASON)).toContain('href="/compliance/certificates/9"')
  })

  it('no fix for a check that passes or is not needed; an empty or blank fix draws nothing', () => {
    const markup = draw([
      { id: 'pass', state: 'pass', name: 'Labels', detail: 'Labels printed.', fix: WORDS },
      { id: 'skip', state: 'skipped', name: 'Second person', detail: 'Not asked for this release.', fix: WORDS },
      { id: 'empty', state: 'fail', name: 'Gauge', detail: 'Gauge out of date.', fix: '' },
      { id: 'blank', state: 'fail', name: 'Seal', detail: 'Seal broken.', fix: '   ' },
    ])
    expect(markup).not.toContain(WORDS)
    expect(markup).not.toContain('nds-checklist-fixtext')
    expect(markup).not.toContain('nds-checklist-fixes')
    // The lines themselves draw as before.
    for (const text of ['Labels printed.', 'Not asked for this release.', 'Gauge out of date.', 'Seal broken.']) expect(markup).toContain(text)
  })
})
