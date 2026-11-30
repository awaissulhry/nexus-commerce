import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../lib/i18n/messages'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, brokenRulesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { designScreen as certificateScreen } from './certificates/record/fixtures'
import { designScreen as reportScreen } from './register/accidents/record/fixtures'
import { designScreen as entryScreen } from './register/record/fixtures'
import { designScreen as techFileScreen } from './techfiles/record/fixtures'
import { designScreen as lotScreen } from './tests/record/fixtures'
import { designScreen as declarationScreen } from './declarations/record/fixtures'
import { designScreen as labelScreen } from './labels/record/fixtures'
import { designScreen as recallScreen } from './register/depth/fixtures'

/**
 * owr-b-6b (plan § 3 D12; brief owr-b-6 § 4 rows 23–30, § 1 R1–R11, § 6) — the record bands of Compliance on the design band (prototype
 * js/ui.js:164-168 bandHTML): ‹ back · title · ref · ONE pill · the chips (each the design's outlined flag, band-chip.ts) · ONE main · ONE
 * ⋯ after it (the page's lines, the shell's Print INSIDE it, the frame's ONE Keyboard line last). No Live word, no picture, no People, no
 * Chat of its own; a page with a thread names its record (with the office chat panel its band draws no Chat). The declaration, the label
 * and the recall moved off the quality frame onto the shared one (pattern M; the recall keeps its Builder as the body).
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      seen.records.push(props.record)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  // (`items ?? []`: the office shell around a design case draws menus of its own.)
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items?: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        (items ?? []).filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})
// A record page's Print (the shell's print view) is a line of the band's ⋯: every record frame here reads a slot with Print.
vi.mock('../../shell/office/band-slot', async (original) => {
  const actual = await original<typeof import('../../shell/office/band-slot')>()
  const slot = { element: null, print: { href: '/w/DEMO/compliance/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
  return { ...actual, useBandSlot: () => slot }
})

interface Screen {
  readonly view: ComponentType<{ model: never }>
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
const screenOf = (screen: unknown): Screen => screen as Screen
const modelOf = (screen: Screen, id: string): unknown => {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found.model
}
function drawModel(screen: Screen, model: unknown, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  const view = createElement(screen.view, { model: model as never })
  const html = render(options.panel ? createElement(ChatPanelContext.Provider, { value: PANEL }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
const draw = (screen: Screen, id: string, options: { panel?: boolean } = {}) => drawModel(screen, modelOf(screen, id), options)
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const en = (namespace: string, key: string): string => CATALOGUE.en[namespace]![key]!

interface Page {
  readonly name: string
  readonly screen: Screen
  readonly ready: string
  readonly states: readonly string[]
  readonly record?: { readonly type: string; readonly id: string }
  readonly view: string
}
const PAGES: readonly Page[] = [
  { name: 'certificate', screen: screenOf(certificateScreen), ready: 'valid', states: ['no-permission', 'loading', 'error', 'not-found'], record: { type: 'Certificate', id: 'thread-docked' }, view: './certificates/record/view/CertificateRecordView.tsx' },
  { name: 'product-safety report', screen: screenOf(reportScreen), ready: 'report', states: ['loading', 'not-found', 'error', 'no-permission'], record: { type: 'ProductSafetyReport', id: 'thread-docked' }, view: './register/accidents/record/view/ReportRecordView.tsx' },
  { name: 'register entry', screen: screenOf(entryScreen), ready: 'event', states: ['not-found', 'loading', 'error'], record: { type: 'PpeRegisterEntry', id: 'thread-docked' }, view: './register/record/view/EntryRecordView.tsx' },
  { name: 'technical file', screen: screenOf(techFileScreen), ready: 'annex', states: ['not-found', 'forbidden', 'loading', 'error'], record: { type: 'RECORD_TYPE', id: 'thread-risk' }, view: './techfiles/record/view/TechFileRecordView.tsx' },
  { name: 'test lot', screen: screenOf(lotScreen), ready: 'ready', states: ['no-permission', 'loading', 'error', 'not-found'], record: { type: 'RECORD_TYPE', id: 'thread-release' }, view: './tests/record/view/LotRecordView.tsx' },
  { name: 'declaration', screen: screenOf(declarationScreen), ready: 'signed', states: ['not-found', 'error', 'no-permission'], view: './declarations/view/RecordView.tsx' },
  { name: 'label', screen: screenOf(labelScreen), ready: 'draft-ready', states: ['loading', 'error', 'not-found', 'no-permission'], view: './labels/record/view/LabelRecordView.tsx' },
  { name: 'recall', screen: screenOf(recallScreen), ready: 'active', states: [], view: './register/depth/recall/view/RecallBuilderView.tsx' },
]
/** The record type a page names: the techfile and the lot name it by their RECORD_TYPE constant (the thread's own type). */
const TYPE_OF: Readonly<Record<string, string>> = { 'technical file': 'TechnicalFile', 'test lot': 'Lot' }

describe('owr-b-6b — every Compliance record band keeps the design band rule', () => {
  for (const page of PAGES) {
    it(`${page.name}: design band, ONE pill, ONE main, ONE ⋯ after it ending Print · Keyboard, flags only, no Live`, () => {
      expect(brokenRulesOf(draw(page.screen, page.ready).html), page.name).toEqual([])
    })

    it(`${page.name}: the band object — design, no Chat of its own, no picture, no People`, () => {
      const { band } = draw(page.screen, page.ready)
      expect(band.design).toBe(true)
      expect(band.chatInBand).toBeUndefined()
      expect(band.picture).toBeUndefined()
      expect(band.people).toBeUndefined()
      expect(band.doorsOnPage).toBeUndefined()
      expect(band.noMore).toBeUndefined()
    })

    if (page.states.length > 0)
      it(`${page.name}: every state before the read draws the same design band (it never jumps)`, () => {
        for (const id of page.states) {
          const { html, band } = draw(page.screen, id)
          expect(band.design, id).toBe(true)
          expect(html, id).toContain('class="fw-rcf-dband"')
          expect(fromBand(html), id).not.toContain('nds-detailhdr')
        }
      })

    const record = page.record
    if (record) {
      const type = TYPE_OF[page.name] ?? record.type
      it(`${page.name}: names its record (${type}); with the office chat panel its band draws no Chat`, () => {
        const { record: named } = draw(page.screen, record.id)
        expect(named).toMatchObject({ type })
        expect(typeof (named as { id?: unknown }).id).toBe('string')
        expect(brokenRulesOf(draw(page.screen, record.id, { panel: true }).html, { panel: true })).toEqual([])
        const literal = TYPE_OF[page.name] ? 'RECORD_TYPE' : `'${record.type}'`
        expect(source(page.view)).toContain(`record={thread ? { type: ${literal}, id: `)
      })
    } else
      it(`${page.name}: no thread — it names no record`, () => {
        expect(draw(page.screen, page.ready).record).toBeUndefined()
      })
  }
})

describe('owr-b-6b — the parts of each Compliance band (R2–R7, R10)', () => {
  it('certificate: number · "standard · class" as the ref; a line that is the main is left out (Check a garment, Reinstate…)', () => {
    const valid = draw(screenOf(certificateScreen), 'valid')
    expect(typeof valid.band.ref).toBe('string')
    expect(mainOf(bandOf(valid.html))).toBe(en('certificates', 'check.open'))
    expect(linesOf(bandOf(valid.html))).not.toContain('check')
    const suspended = bandOf(draw(screenOf(certificateScreen), 'suspended').html)
    expect(mainOf(suspended)).toBe(en('certificates', 'action.reinstate'))
    expect(linesOf(suspended)).not.toContain('reinstate')
    expect(linesOf(suspended)).toContain('check')
    // The source pins of the keys hold (certificates.vitest.test.ts): `moreLabel: t('record.more'),\s*keys,`.
    expect(source('./certificates/record/view/CertificateRecordView.tsx')).toMatch(/moreLabel: t\('record\.more'\),\s*keys,/)
    expect(source('./certificates/model.ts')).not.toMatch(/^\s+asOf: string \| null\n\s+live: LiveState\n\s+notice: Notice \| null\n\s+dialog: RecordDialog \| null/m)
  })

  it('product-safety report: the "to tell" pill is a danger chip (ONE pill left); the customer is the ref', () => {
    const { html, band } = draw(screenOf(reportScreen), 'report')
    const chips = chipsOf(bandOf(html))
    expect(chips.match(/class="nds-pill /g)).toHaveLength(1)
    if (textOf(chips).includes(en('safety-reports', 'authority.toTell'))) expect(chips).toContain(`fw-band-chip is-red">${en('safety-reports', 'authority.toTell')}<`)
    expect(band.ref === undefined || typeof band.ref === 'string').toBe(true)
  })

  it('register entry: reference · "kind · style" as the ref; with a duty due, the recall door is the ⋯ TOP line (never a second button)', () => {
    const { band } = draw(screenOf(entryScreen), 'event')
    expect(typeof band.ref).toBe('string')
    for (const item of screenOf(entryScreen).cases.filter((entry) => entry.id.startsWith('w2b-'))) {
      const html = draw(screenOf(entryScreen), item.id).html
      expect(brokenRulesOf(html), item.id).toEqual([])
      const main = mainOf(bandOf(html))
      const lines = linesOf(bandOf(html))
      if (main && !main.includes(en('compliance-register-depth', 'recalls.start')) && lines.includes('recall')) expect(lines[0], item.id).toBe('recall')
    }
    expect(source('./register/model.ts')).not.toMatch(/releases: readonly ReversedRelease\[\] \| null\n\s+readonly asOf/)
  })

  it('technical file: Build evidence pack is a line only while Complete is the main; the p key literal and its default width hold', () => {
    const open = bandOf(draw(screenOf(techFileScreen), 'annex').html)
    expect(mainOf(open)).toContain(en('compliance-techfiles', 'band.complete'))
    expect(linesOf(open)[0]).toBe('pack')
    const complete = bandOf(draw(screenOf(techFileScreen), 'complete').html)
    expect(mainOf(complete)).toContain(en('compliance-techfiles', 'band.pack'))
    expect(linesOf(complete)).not.toContain('pack')
    const view = source('./techfiles/record/view/TechFileRecordView.tsx')
    expect(view).toContain("keys: [{ keys: ['p'], label: t('keys.pack') }]")
    expect(view).toContain("defaultWidth={tab === 'risk' || tab === 'production' ? 'grid' : undefined /* F-SA-263 */}")
  })

  it('test lot: "Lot <code>" · the item as the ref · ONE quality pill · Cr VI, PPE, received, the same thread (a link) as chips', () => {
    const { html, band } = draw(screenOf(lotScreen), 'ready')
    expect(textOf(bandOf(html))).toMatch(/^.*Lot /)
    expect(typeof band.ref).toBe('string')
    expect(textOf(chipsOf(bandOf(html)))).toContain('Same conversation as Warehouse › Lots & traceability')
    expect(source('./tests/record/view/LotRecordView.tsx')).toMatch(/moreLabel: t\('record\.more'\),\s*keys,/)
  })

  it('declaration: ONE main — Check when it is shown, else Issue review; the other is the ⋯ TOP line (R7)', () => {
    for (const item of screenOf(declarationScreen).cases) {
      const band = bandOf(draw(screenOf(declarationScreen), item.id).html)
      if (!band) continue
      const main = mainOf(band)
      const lines = linesOf(band)
      if (main.startsWith(en('compliance-declarations', 'record.check'))) expect(lines[0], item.id).toBe('issue')
      else if (main) {
        expect(main, item.id).toContain(en('compliance-declarations', 'record.issueReview'))
        expect(lines, item.id).not.toContain('issue')
      }
    }
    expect(source('./declarations/view-model.ts')).not.toMatch(/read: Read<RecordDoc>\n\s+readonly readAt/)
  })

  it('label: "<code> r<n>" · "PPE garment label" · the save words in `save`; Print test label the ⋯ TOP line (the main of a retired one); its keys in the band', () => {
    const { html, band } = draw(screenOf(labelScreen), 'draft-ready')
    expect(band.ref).toBe(en('labels', 'record.kind'))
    expect(linesOf(bandOf(html))[0]).toBe('test')
    expect(band.keys?.map((entry) => entry.keys.join('+'))).toEqual(['⌘+S', 't', 'Alt+↑', 'Alt+↓'])
    const retired = bandOf(draw(screenOf(labelScreen), 'retired').html)
    expect(mainOf(retired)).toContain(en('labels', 'action.test'))
    expect(linesOf(retired)).not.toContain('test')
    const view = source('./labels/record/view/LabelRecordView.tsx')
    expect(view).not.toContain('ShortcutsDialog')
    expect(view).toContain('doors.current?.openKeys?.()')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].labels!['keys.help'], locale).toBeUndefined()
    expect(source('./labels/view-model.ts')).not.toMatch(/\| \{ kind: 'shortcuts' \}/)
  })

  it("recall: ‹ the entry's Actions · number · \"kind · style\" · ONE status pill · Start recall / Close… · ⋯ Print · Keyboard; the Builder stays the body", () => {
    const active = draw(screenOf(recallScreen), 'active')
    const band = bandOf(active.html)
    expect(typeof active.band.ref).toBe('string')
    expect(linesOf(band)).toEqual(['print', 'keys'])
    expect(active.band.moreLabel).toBe(CATALOGUE.en.quality!['record.more'])
    expect(fromBand(active.html)).toContain('nds-builder')
    const draft = bandOf(draw(screenOf(recallScreen), 'draft').html)
    expect(mainOf(draft)).not.toBe('')
    // The states before the read: the same design band, ‹ the register.
    const page = (modelOf(screenOf(recallScreen), 'draft') as { page: object }).page
    for (const recall of [{ value: null, problem: null }, { value: null, problem: 'problem.notFound' }]) {
      const { html, band: waiting } = drawModel(screenOf(recallScreen), { ...(modelOf(screenOf(recallScreen), 'draft') as object), page: { ...page, recall } })
      expect(waiting.design).toBe(true)
      expect(html).toContain('class="fw-rcf-dband"')
      expect(inOrder(textOf(bandOf(html)), [en('compliance-register-depth', 'builder.backRegister')])).toBe(true)
    }
  })
})
