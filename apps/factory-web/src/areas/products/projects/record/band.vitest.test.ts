import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import type { RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, beforeOwnBody, brokenRulesOf, chipClassesOf, chipsOf, heldLinesOf, linesOf, mainOf } from '../../../_shared/record-frame/band-testing' // the ONE band test kit
import { designScreen } from './fixtures'
import { offersDetails, RECORD_NS } from './model'

/**
 * owr-b-24 (24.2, 24.3; D12 row 40; look B-32; brief owr-b-22 B1–B6; the office band rule, prototype ui.js:164-168 bandHTML — the
 * design never drew a project page) — the project page draws the SAME design band as every record, on the shared RecordFrame with the
 * opt-in `ownBody`, while its body (the docked thread + the side column) stays as it was:
 *   ‹ Projects · the project's name · ref "<outside company │ Office only> · <number>" · ONE status pill + at most ONE flag (the list row's
 *   target state, only while it is true) · ONE main (Reopen on a closed project, for who keeps projects) · ⋯ the page's other acts
 *   (Details below 1280 px, Edit details, Put on hold │ Resume, Close… │ Reopen while it is not the main, Copy link) — no Keyboard line,
 *   no Print, no Chat, no People. The lead, the target date and the season left the band for the side column's Details card.
 */

const seen = vi.hoisted(() => ({ frames: [] as unknown[] }))
vi.mock('../../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.frames.push(props)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

type Locale = 'en' | 'it'
const word = (locale: Locale, ns: string, key: string, params: Readonly<Record<string, string | number>> = {}): string =>
  CATALOGUE[locale][ns]![key]!.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
const SHARED = 'products-projects'
const view = designScreen.view as ComponentType<{ model: unknown }>
const caseOf = (id: string): unknown => designScreen.cases.find((item) => item.id === id)!.model
const draw = (id: string, locale: Locale = 'en'): string => renderView(view, caseOf(id), locale)
/** The page up to its own body (the project's `fw-prjr…`): a frame with `ownBody` draws no `fw-rcf` body column after the band. */
const upToBody = (html: string): string => beforeOwnBody(html, 'fw-prjr')
/** The page's own body: from its first `fw-prjr…` element on. */
const ownBodyOf = (html: string): string => html.slice(upToBody(html).length)
/** The band's title and ref words. */
const partOf = (band: string, cls: string, end: string): string => {
  const at = band.indexOf(`class="${cls}"`)
  return at < 0 ? '' : textOf(band.slice(band.indexOf('>', at) + 1, band.indexOf(end, at))).trim()
}
/** The props the page gave its RecordFrame in its last render. */
const lastFrame = (): RecordFrameProps => seen.frames[seen.frames.length - 1] as RecordFrameProps

const READY = ['customer', 'office-only', 'on-hold', 'overdue', 'closed', 'closed-read-only', 'read-only', 'offline', 'news', 'details-open', 'close-dialog', 'edit-dialog', 'edit-stale', 'no-tasks-files'] as const
const WAITING = { loading: 'page.reading', 'not-found': 'page.notFoundTitle', failed: 'page.failedTitle' } as const

describe('owr-b-24 — the project band is the design band (B1–B5), in every case and both languages', () => {
  it('every ready case keeps the band rule: ONE pill, the flags drawn as the design\'s, ONE main, ONE ⋯ after it, no Live, no Keyboard line', () => {
    for (const id of READY) {
      for (const locale of ['en', 'it'] as const) {
        const html = draw(id, locale)
        expect(brokenRulesOf(upToBody(html)), `${id} ${locale}`).toEqual([])
        const band = bandOf(upToBody(html))
        expect(linesOf(band), `${id} ${locale}`).not.toContain('keys')
        expect(linesOf(band), `${id} ${locale}`).not.toContain('print')
        expect(band, `${id} ${locale}`).not.toContain('Meta+J Control+J') // no Chat door: the thread IS the page
        expect(band, `${id} ${locale}`).not.toMatch(/fw-prjr-meta-item|fw-prjr-title|fw-rcf-people|fw-rcf-pic/)
        expect(chipClassesOf(chipsOf(band)).length, `${id} ${locale}`).toBeLessThanOrEqual(2)
      }
    }
  })

  it('the page hands the shared frame the design band and `ownBody` — no thread, no record, no Chat in the band, no picture, no People', () => {
    for (const id of [...READY, ...Object.keys(WAITING)]) {
      draw(id)
      const frame = lastFrame()
      expect(frame.ownBody, id).toBe(true)
      expect(frame.thread, id).toBeNull()
      expect(frame.record, id).toBeUndefined()
      expect(frame.recordType, id).toBe('Project')
      expect(frame.band.design, id).toBe(true)
      for (const gone of ['chatInBand', 'picture', 'people', 'chat', 'keys', 'doorsOnPage', 'noMore'] as const) expect(frame.band[gone], `${id} ${gone}`).toBeUndefined()
    }
  })

  it('the title is the project\'s name; the ref ONE short line: who · number (the outside company, or Office only)', () => {
    for (const locale of ['en', 'it'] as const) {
      const customer = bandOf(upToBody(draw('customer', locale)))
      expect(partOf(customer, 'fw-rcf-dtitle', '</h1>')).toBe('FW27 airbag line')
      expect(partOf(customer, 'fw-rcf-dref', '</span>')).toBe('Brand Alpha · PRJ-26-012')
      const office = bandOf(upToBody(draw('office-only', locale)))
      expect(partOf(office, 'fw-rcf-dtitle', '</h1>')).toBe('Find a second leather supplier')
      expect(partOf(office, 'fw-rcf-dref', '</span>')).toBe(`${word(locale, SHARED, 'common.officeOnly')} · PRJ-26-015`)
    }
    // The outside company stays a link for who may open it (today's band part was one).
    expect(bandOf(upToBody(draw('customer')))).toMatch(/class="fw-rcf-dref"><a [^>]*href="[^"]+"[^>]*>Brand Alpha<\/a>/)
    // owr-b-30 (look B-32): in the DS link colour (as the invoice band's .fw-fin-link), never the browser's raw blue
    expect(bandOf(upToBody(draw('customer')))).toMatch(/class="fw-rcf-dref"><a [^>]*class="fw-prjband-link"/)
    const css = readFileSync(new URL('./record.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-prjband-link { color: var(--nds-text-link); font-weight: var(--nds-font-weight-medium); text-decoration: none; }')
    expect(css).toContain('.fw-prjband-link:hover, .fw-prjband-link:focus-visible { text-decoration: underline; }')
  })

  it('the chips: ONE status pill in its tone, + the target state flag only while it is true (the list row\'s)', () => {
    const chips = (id: string, locale: Locale = 'en') => chipsOf(bandOf(upToBody(draw(id, locale))))
    expect(chipClassesOf(chips('customer'))).toEqual(['nds-pill info fw-band-chip is-blue'])
    expect(textOf(chips('customer'))).toContain(word('en', SHARED, 'status.ACTIVE'))
    expect(textOf(chips('customer'))).not.toMatch(/Overdue|Due in|Due today/)
    expect(chipClassesOf(chips('on-hold'))).toEqual(['nds-pill warning fw-band-chip is-yellow'])
    expect(chipClassesOf(chips('closed'))).toEqual(['nds-pill neutral fw-band-chip is-slate'])
    for (const locale of ['en', 'it'] as const) {
      expect(chipClassesOf(chips('overdue', locale))).toEqual(['nds-pill info fw-band-chip is-blue', 'nds-tag danger fw-band-chip is-red'])
      expect(textOf(chips('overdue', locale))).toContain(word(locale, SHARED, 'target.overdue', { count: 7 }))
    }
  })

  it('ONE main: Reopen on a closed project for who keeps projects; none while it runs or without the right', () => {
    expect(mainOf(bandOf(upToBody(draw('closed'))))).toBe(word('en', RECORD_NS, 'band.more.reopen'))
    for (const id of ['customer', 'on-hold', 'closed-read-only', 'read-only']) expect(mainOf(bandOf(upToBody(draw(id)))), id).toBe('')
  })

  it('the ⋯: the page\'s other acts in today\'s order — Reopen not twice while it is the main; a held line says why', () => {
    const lines = (id: string) => linesOf(bandOf(upToBody(draw(id))))
    const held = (id: string) => heldLinesOf(bandOf(upToBody(draw(id))))
    expect(lines('customer')).toEqual(['edit', 'hold', 'close', 'copy'])
    expect(held('customer')).toEqual([])
    expect(lines('on-hold')).toEqual(['edit', 'resume', 'close', 'copy'])
    expect(lines('closed')).toEqual(['edit', 'copy'])
    expect(lines('closed-read-only')).toEqual(['edit', 'reopen', 'copy'])
    expect(held('closed-read-only')).toEqual(['edit', 'reopen'])
    expect(held('read-only')).toEqual(['edit', 'hold', 'close'])
    expect(held('offline')).toEqual(['edit', 'hold', 'close'])
  })

  it('Details is a ⋯ line only while the side column is hidden (below 1280 px, not open): from 1280 px it stands beside the thread', () => {
    expect(offersDetails({ beside: false, open: false })).toBe(true)
    expect(offersDetails({ beside: true, open: false })).toBe(false)
    expect(offersDetails({ beside: false, open: true })).toBe(false)
    // A server render is the PC page (the side column beside the thread): no Details line; the open view has its own way back.
    expect(linesOf(bandOf(upToBody(draw('customer'))))).not.toContain('details')
    const open = draw('details-open')
    expect(linesOf(bandOf(upToBody(open)))).not.toContain('details')
    expect(ownBodyOf(open)).toContain('data-view="details"')
    expect(textOf(ownBodyOf(open))).toContain(word('en', RECORD_NS, 'frame.backToThread'))
    // The line opens the side column as the old band button did (`?details=open` on the browser's history).
    const source = readFileSync(new URL('./view/ProjectRecordView.tsx', import.meta.url), 'utf8')
    expect(source).toContain("...(offersDetails(details) ? [{ id: 'details', label: t('details.title'), onSelect: details.openDetails }] : [])")
  })

  it('every state before the read draws the design band too: the state\'s words as its title, no pill, no main, no ⋯', () => {
    for (const [id, key] of Object.entries(WAITING)) {
      for (const locale of ['en', 'it'] as const) {
        const html = draw(id, locale)
        const rule = bandRule(upToBody(html))
        expect(rule, `${id} ${locale}`).toMatchObject({ design: true, oldHeader: false, pills: 0, mains: 0, menus: 0, live: false })
        expect(partOf(bandOf(upToBody(html)), 'fw-rcf-dtitle', '</h1>'), `${id} ${locale}`).toBe(word(locale, RECORD_NS, key))
        expect(ownBodyOf(html), `${id} ${locale}`).toMatch(/^class="fw-prjr-alone"/)
      }
    }
  })
})

describe('owr-b-24 — the body stays as it was (row 40: the docked thread + the side column)', () => {
  it('the page\'s own body right after the band: the thread ~2/3 and the side column, no frame body column, no dock', () => {
    const html = draw('customer')
    const body = ownBodyOf(html)
    expect(body).toMatch(/^class="fw-prjr has-side" data-view="thread"/)
    expect(body.match(/class="fw-prjr-thread"/g)?.length).toBe(1)
    expect(body).toContain('class="fw-prjr-side"')
    expect(body).toContain('id="linked"')
    expect(html).not.toMatch(/class="fw-rcf[ "]/)
    expect(html).not.toContain('fw-rcf-body')
    expect(html).not.toContain('fw-rcf-dock')
  })

  it('the project\'s thread reads no frame: no Width rows in its head, never the compact head (as before the move)', () => {
    for (const id of ['customer', 'office-only', 'closed']) {
      const body = ownBodyOf(draw(id))
      expect(body.indexOf('class="fw-prjr-thread"'), id).toBeGreaterThan(-1)
      expect(body, id).not.toContain('data-line="width-')
      expect(body, id).not.toContain('is-compact')
    }
  })

  it('what left the band is in the side column\'s Details card: the outside company, the lead, the target date, the season', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw('customer', locale)
      const band = textOf(bandOf(upToBody(html)))
      const side = ownBodyOf(html).slice(ownBodyOf(html).indexOf('class="fw-prjr-side"'))
      expect(band, locale).not.toContain('Marco Demo')
      expect(textOf(side), locale).toContain('Marco Demo')
      expect(side, locale).toContain('class="fw-prj-target"')
      expect(bandOf(upToBody(html)), locale).not.toContain('fw-prj-target')
      expect(textOf(side), locale).toContain(word(locale, SHARED, 'field.seasonCode'))
      expect(textOf(side), locale).toContain('Brand Alpha')
    }
  })

  it('the old band\'s words that only it used are gone (en and it): its lead and season lines', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale][RECORD_NS] ?? {}
      expect(words['band.lead'], locale).toBeUndefined()
      expect(words['band.season'], locale).toBeUndefined()
      expect(words['band.moreLabel'], locale).toBeTruthy()
      expect(words['details.title'], locale).toBeTruthy()
    }
  })
})
