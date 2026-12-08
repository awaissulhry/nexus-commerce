import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../lib/i18n/messages'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, brokenRulesOf, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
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
 * ⋯ after it (the page's lines only — owr-b-21: no Print, no Keyboard line; no lines, no ⋯). No Live word, no picture, no People, no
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
// owr-b-21 (pin moved): every record frame here reads the office shell's slot as it is now — no Print in it.
vi.mock('../../shell/office/band-slot', async (original) => {
  const actual = await original<typeof import('../../shell/office/band-slot')>()
  const slot = { element: null, claim: () => () => undefined }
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
// owr-b-22b (brief owr-b-22, B2/B3): the band's chips (the ONE pill, at most 2 state flags) and the page's body (what follows the band).
const flagsOf = (html: string): string[] => chipClassesOf(chipsOf(bandOf(html)))
const chipWordsOf = (html: string): string => textOf(chipsOf(bandOf(html)))
/** owr-b-28: the band's ONE main control — the first button or link from the main's place on; '' with no main. */
const mainControlOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  return at < 0 ? '' : (band.slice(at).match(/<(?:button|a)\b[^>]*>/)?.[0] ?? '')
}
const bodyOf = (html: string): string => textOf(fromBand(html).slice(bandOf(html).length))
/** The words of the DS tags among the chips (the flags beside the ONE pill), in order. */
const tagWordsOf = (html: string): string[] => [...chipsOf(bandOf(html)).matchAll(/class="nds-tag [^"]*">([\s\S]*?)<\/span>/g)].map((match) => textOf(match[1]!).trim())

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
    it(`${page.name}: design band, ONE pill, ONE main, at most ONE ⋯ after it (no Print, no Keyboard line), flags only, no Live`, () => {
      expect(brokenRulesOf(draw(page.screen, page.ready).html), page.name).toEqual([])
    })

    it(`${page.name}: owr-b-22b (B2) — the chips are the ONE status pill and at most 2 state flags`, () => {
      const html = draw(page.screen, page.ready).html
      expect(flagsOf(html).length, page.name).toBeLessThanOrEqual(3)
      expect(chipsOf(bandOf(html)).match(/class="nds-pill /g), page.name).toHaveLength(1)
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

  it('test lot: "Lot <code>" · the item as the ref · ONE quality pill; the same thread (a link) is a fact of the body (owr-b-22b, B3)', () => {
    const { html, band } = draw(screenOf(lotScreen), 'ready')
    expect(textOf(bandOf(html))).toMatch(/^.*Lot /)
    expect(typeof band.ref).toBe('string')
    expect(chipWordsOf(html)).not.toContain('Same conversation as Warehouse › Lots & traceability')
    expect(bodyOf(html)).toContain('Same conversation as Warehouse › Lots & traceability')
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

  it('label: "<code> r<n>" · its kind ("PPE garment label", "Glove marking"…) · the save words in `save`; Print test label the ⋯ TOP line (the main of a retired one); its keys in the band', () => {
    const { html, band } = draw(screenOf(labelScreen), 'draft-ready')
    // owr-gh-s2-nl-compliance (V04-P10, pin moved): the band names the label's OWN kind — this case is the glove label, so "Glove
    // marking" (it said "PPE garment label" on every label); a PPE garment label keeps labels' record.kind.
    expect(band.ref).toBe(en('compliance-labels-depth', 'kind.GLOVE_MARKING'))
    expect(draw(screenOf(labelScreen), 'active').band.ref).toBe(en('labels', 'record.kind'))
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

  it("recall: ‹ the entry's Actions · number · \"kind · style\" · ONE status pill · Start recall / Close… · no ⋯ (owr-b-21); the Builder stays the body", () => {
    const active = draw(screenOf(recallScreen), 'active')
    const band = bandOf(active.html)
    expect(typeof active.band.ref).toBe('string')
    expect(linesOf(band)).toEqual([]) // owr-b-21 (pin moved): its ⋯ held only Print · Keyboard, so it has none
    expect(band).not.toContain('aria-haspopup="menu"')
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

describe('owr-b-22b — the band diet (brief owr-b-22 B1–B5): ONE pill + at most 2 state flags, every other part in the body', () => {
  it('certificate: the validity is a flag only while it warns; the holder, the notified body and the model are Coverage › Details', () => {
    const valid = draw(screenOf(certificateScreen), 'valid')
    const certificate = (modelOf(screenOf(certificateScreen), 'valid') as { model: { detail: { value: { notifiedBodyName: string; modelReference: string | null } } } }).model.detail.value
    // CERT-DEMO-0001 holds for years: no "left" flag — the ONE pill alone.
    expect(flagsOf(valid.html)).toHaveLength(1)
    for (const word of [certificate.notifiedBodyName, certificate.modelReference!]) {
      expect(chipWordsOf(valid.html), word).not.toContain(word)
      expect(bodyOf(valid.html), word).toContain(word)
    }
    expect(bodyOf(valid.html)).toContain(en('certificates', 'field.holder'))
    // CERT-DEMO-0002 (valid, 25 days left on 2026-10-29): ONE pill + the validity as a red flag.
    const ending = draw(screenOf(certificateScreen), 'w2a-renewals').html
    expect(flagsOf(ending)).toHaveLength(2)
    expect(flagsOf(ending)[1]).toContain('fw-band-chip is-red')
    expect(chipWordsOf(ending)).toContain('25 days left')
    // An EXPIRED one: the pill says it (B6, said once) — no "Expired … ago" flag; Valid to's hint in Details keeps the days.
    const expired = draw(screenOf(certificateScreen), 'expired').html
    expect(flagsOf(expired)).toHaveLength(1)
    expect(chipWordsOf(expired)).not.toMatch(/Expired \d+ days? ago/)
    expect(bodyOf(expired)).toMatch(/Expired \d+ days? ago/)
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale].certificates!['record.bodyMeta'], locale).toBeUndefined()
      expect(CATALOGUE[locale].certificates!['record.modelMeta'], locale).toBeUndefined()
    }
  })

  it('product-safety report: only "not seen yet" and "to tell" beside the pill; where it came from and when are Reporter facts', () => {
    const { html } = draw(screenOf(reportScreen), 'report')
    const report = (modelOf(screenOf(reportScreen), 'report') as { report: { source: string } }).report
    const source = en('safety-reports', `source.${report.source}`)
    expect(chipWordsOf(html)).not.toContain(source)
    expect(chipWordsOf(html)).not.toContain(en('safety-reports', 'record.receivedAt'))
    expect(bodyOf(html)).toContain(source)
    expect(bodyOf(html)).toContain(en('safety-reports', 'record.receivedAt'))
    // Every flag beside the pill is one of the two state flags, on every case that draws the band.
    for (const item of screenOf(reportScreen).cases) {
      const drawn = draw(screenOf(reportScreen), item.id).html
      if (!bandOf(drawn)) continue
      expect(tagWordsOf(drawn).every((word) => word === en('safety-reports', 'list.notSeen') || word === en('safety-reports', 'authority.toTell')), item.id).toBe(true)
    }
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['safety-reports']!['record.received'], locale).toBeUndefined()
  })

  it('register entry: the risk is a flag only while it is one or being assessed; the style name and who reported it are Event facts', () => {
    const { html } = draw(screenOf(entryScreen), 'event')
    const entry = (modelOf(screenOf(entryScreen), 'event') as { record: { entry: { risk: 'YES' | 'NO' | 'ASSESSING'; style: { name: string }; party: { name: string } | null } } }).record.entry
    expect(flagsOf(html)).toHaveLength(entry.risk === 'NO' ? 1 : 2)
    if (entry.risk !== 'NO') expect(chipWordsOf(html)).toContain(en('register', `risk.${entry.risk}`))
    expect(chipWordsOf(html)).not.toContain(entry.style.name)
    expect(bodyOf(html)).toContain(entry.style.name)
    if (entry.party) {
      expect(chipWordsOf(html)).not.toContain(entry.party.name)
      expect(bodyOf(html)).toContain(entry.party.name)
    }
    for (const item of screenOf(entryScreen).cases) {
      const risk = (item.model as { record?: { entry?: { risk?: string } } }).record?.entry?.risk
      const drawn = draw(screenOf(entryScreen), item.id).html
      if (risk === 'NO' && bandOf(drawn)) expect(chipWordsOf(drawn), item.id).not.toContain(en('register', 'risk.NO'))
    }
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].register!['record.reportedBy'], locale).toBeUndefined()
  })

  it('technical file: ONE pill, no chip; the PPE category, the certificate (a link), the keeper and the Annex III count head the Annex III tab', () => {
    const { html } = draw(screenOf(techFileScreen), 'annex')
    const file = (modelOf(screenOf(techFileScreen), 'annex') as { record: { record: { file: { style: { ppeCategory: string }; keeper: { name: string } | null; certificate: { number: string } | null } } } }).record.record.file
    expect(flagsOf(html)).toHaveLength(1)
    const ppe = en('compliance-techfiles', `ppe.${file.style.ppeCategory}`)
    const keeper = file.keeper ? file.keeper.name : en('compliance-techfiles', 'record.noKeeper')
    for (const word of [ppe, keeper]) {
      expect(chipWordsOf(html), word).not.toContain(word)
      expect(bodyOf(html), word).toContain(word)
    }
    if (file.certificate) {
      expect(chipWordsOf(html)).not.toContain(file.certificate.number)
      expect(bodyOf(html)).toContain(file.certificate.number)
    } else expect(bodyOf(html)).toContain(en('compliance-techfiles', 'record.noCertificate'))
    expect(bodyOf(html)).toContain(en('compliance-techfiles', 'edit.certificate'))
    expect(source('./techfiles/record/view/AnnexTab.tsx')).toContain("label: t('col.keeper')")
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['compliance-techfiles']!['record.keeper'], locale).toBeUndefined()
  })

  it('test lot: Cr VI is a flag only while it waits or failed; the verdict, the receipt and the PPE mark are Results › Lot facts', () => {
    const ready = draw(screenOf(lotScreen), 'ready').html
    expect(flagsOf(ready)).toHaveLength(1)
    expect(bodyOf(ready)).toContain(en('lab', 'record.facts.crVi'))
    expect(bodyOf(ready)).toContain(en('lab', 'record.facts.receipt'))
    const waiting = draw(screenOf(lotScreen), 'waiting-result').html
    expect(flagsOf(waiting)).toHaveLength(2)
    expect(chipWordsOf(waiting)).toContain(en('lab', 'crVi.PENDING'))
    for (const id of ['ready', 'waiting-result']) {
      const html = draw(screenOf(lotScreen), id).html
      expect(chipWordsOf(html), id).not.toContain(en('lab', 'list.ppeComponent'))
      expect(chipWordsOf(html), id).not.toMatch(/Received with|Opening stock/)
    }
    const view = source('./tests/record/view/LotRecordView.tsx')
    expect(view).toContain("crViWord(lot) === 'PENDING' || crViWord(lot) === 'FAIL'")
    expect(view).toContain('id="lab-lot"')
  })

  it('declaration: the flags while true — draft until checked, the translation while it waits; the style and the origin head Content', () => {
    const { html } = draw(screenOf(declarationScreen), 'signed')
    const row = (modelOf(screenOf(declarationScreen), 'signed') as { model: { read: { value: { row: { style: { code: string; name: string }; origin: string } } } } }).model.read.value.row
    const style = `${row.style.code} · ${row.style.name}`
    const origin = en('compliance-declarations', `origin.${row.origin}`)
    for (const word of [style, origin]) {
      expect(chipWordsOf(html), word).not.toContain(word)
      expect(bodyOf(html), word).toContain(word)
    }
    for (const item of screenOf(declarationScreen).cases) {
      const drawn = draw(screenOf(declarationScreen), item.id).html
      if (!bandOf(drawn)) continue
      expect(flagsOf(drawn).length, item.id).toBeLessThanOrEqual(3)
      expect(chipWordsOf(drawn), item.id).not.toContain(en('compliance-declarations', 'translation.CHECKED'))
    }
  })

  it('label: ONE pill, no chip; the style (a link) or shared, its classes and its name are on Content', () => {
    const { html } = draw(screenOf(labelScreen), 'draft-ready')
    const detail = (modelOf(screenOf(labelScreen), 'draft-ready') as { detail: { value: { name: string; style: { code: string } | null } } }).detail.value
    expect(flagsOf(html)).toHaveLength(1)
    const style = detail.style ? detail.style.code : en('labels', 'list.shared')
    expect(chipWordsOf(html)).not.toContain(style)
    expect(bodyOf(html)).toContain(style)
    expect(chipWordsOf(html)).not.toContain(detail.name)
    expect(fromBand(html).slice(bandOf(html).length)).toContain(detail.name)
    expect(bodyOf(html)).toContain(en('labels', 'list.col.style'))
    const active = draw(screenOf(labelScreen), 'active').html
    expect(flagsOf(active)).toHaveLength(1)
    expect(source('./labels/record/view/LabelRecordView.tsx')).not.toContain('chipClassOf')
  })

  it("recall: ONE pill, no chip; the style's name and the day it started are Review's facts", () => {
    const { html } = draw(screenOf(recallScreen), 'active')
    const recall = (modelOf(screenOf(recallScreen), 'active') as { page: { recall: { value: { style: { name: string } } } } }).page.recall.value
    expect(flagsOf(html)).toHaveLength(1)
    expect(chipWordsOf(html)).not.toContain(recall.style.name)
    expect(bodyOf(html)).toContain(recall.style.name)
    expect(bodyOf(html)).toContain(en('compliance-register-depth', 'review.started'))
    expect(flagsOf(draw(screenOf(recallScreen), 'draft').html)).toHaveLength(1)
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['compliance-register-depth']!['review.started'], locale).toBeTruthy()
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-21): the ONE main is the primary (prototype v2.css:97 `.band .acts .btn.primary`)', () => {
  it('declaration: Check or Issue…, whichever is the main, is the primary button in every case (Issue… was a plain 30 px button)', () => {
    let seenMains = 0
    for (const item of screenOf(declarationScreen).cases) {
      const band = bandOf(draw(screenOf(declarationScreen), item.id).html)
      if (!band || !mainOf(band)) continue
      seenMains += 1
      expect(mainControlOf(band), item.id).toContain('class="nds-btn primary sm"')
    }
    expect(seenMains).toBeGreaterThan(0)
    expect(mainControlOf(bandOf(draw(screenOf(declarationScreen), 'signed').html))).toContain('class="nds-btn primary sm"')
    expect(source('./declarations/view/RecordView.tsx')).not.toContain('variant="secondary" onClick={() => goDialog(\'issue\')}')
  })
})
