import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { LOCALES } from '../../../lib/i18n/locales'
import { I18nProvider } from '../../../lib/i18n/provider'
import { ROLE_PERMISSIONS } from '../../quality/_shared/fixtures'
import { BRANDS, byNumber, CERTIFICATES, COMPANIES, COVERAGE_0001, coveredBy, demoCoverage, demoDetail, designScreen as listScreen, JACKET, refusedFor, STYLE_FACTS, TODAY, TROUSERS } from './fixtures'
import {
  addressOf,
  CERT_BAR,
  CERT_TILES,
  certificateChoices,
  NO_FILTERS,
  type CertFilters,
  blankCheck,
  blankCoverage,
  blankDraft,
  certCan,
  certificatesCsv,
  checkHeld,
  coverageGrid,
  coverageHeld,
  coversUnnamed,
  defaultLapseDate,
  draftFieldOf,
  draftProblems,
  draftSpan,
  filterRows,
  filtersFromAddress,
  firstProblem,
  holderOf,
  inputOf,
  kindOf,
  lapseCells,
  lapseSummary,
  leftOf,
  monthsBetween,
  noticesOf,
  registerChecks,
  registerHeld,
  retainUntil,
  tileCounts,
  // B-TH-267
  MERGED_TABS,
  RECORD_TABS,
  tabOf,
  threadPartyOf,
} from './model'
import { designScreen as recordScreen } from './record/fixtures'
// B-TH-267: the certificate on RecordFrame (tabs 5 → 3, the docked thread).
import { readFileSync } from 'node:fs'
import { textOf } from '../../../lib/record-thread/parts/testing'

const owner = certCan(ROLE_PERMISSIONS.owner)
const production = certCan(ROLE_PERMISSIONS.production)

describe('kinds, states and the validity in words', () => {
  it('names what a standard certifies', () => {
    expect(kindOf('EN 17092-4:2020')).toBe('GARMENT')
    expect(kindOf(' en 1621-2:2014 ')).toBe('PROTECTOR')
    expect(kindOf('EN 13594:2015')).toBe('GLOVE')
    expect(kindOf('EN ISO 20471:2013')).toBe('OTHER')
  })

  it('says how long a certificate still holds, with the tone of its horizon', () => {
    const valid = (validTo: string) => ({ status: 'VALID' as const, validFrom: '2024-01-01', validTo })
    expect(leftOf(valid('2029-03-11'), '2026-10-29')).toEqual({ kind: 'span', tone: 'success', years: 2, months: 4 })
    expect(leftOf(valid('2027-02-26'), '2026-10-29')).toMatchObject({ kind: 'span', tone: 'info', years: 0, months: 3 })
    expect(leftOf(valid('2026-11-23'), '2026-10-29')).toEqual({ kind: 'days', tone: 'danger', days: 25 })
    expect(leftOf(valid('2026-12-20'), '2026-10-29')).toEqual({ kind: 'days', tone: 'warning', days: 52 })
    expect(leftOf(valid('2026-10-29'), '2026-10-29')).toEqual({ kind: 'lastDay', tone: 'danger' })
    expect(leftOf(valid('2026-09-30'), '2026-10-29')).toEqual({ kind: 'expired', tone: 'danger', days: 29 })
    expect(leftOf({ ...valid('2028-01-01'), status: 'WITHDRAWN' }, '2026-10-29').kind).toBe('withdrawn')
    expect(leftOf({ status: 'DRAFT', validFrom: '2026-10-20', validTo: '2031-10-19' }, '2026-10-29')).toMatchObject({ kind: 'notRegistered', years: 4, months: 11 })
    expect(monthsBetween('2026-03-12', '2026-04-11')).toBe(0)
    expect(monthsBetween('2026-03-12', '2026-04-12')).toBe(1)
  })
})

describe('views, tiles and notices: one filter model (a tile is a view)', () => {
  it('reads the filters from the address and writes them back', () => {
    expect(filtersFromAddress(new URLSearchParams('view=expiring&kind=PROTECTOR&q=0000'))).toEqual({ view: 'expiring', f: 'kind:PROTECTOR', q: '0000' })
    expect(filtersFromAddress(new URLSearchParams('view=nonsense&kind=x'))).toEqual({ view: 'all', f: '', q: '' })
    expect(addressOf({ view: 'drafts', f: '', q: ' demo ' })).toBe('?view=drafts&q=demo')
    expect(addressOf({ view: 'all', f: '', q: '' })).toBe('')
  })

  it('counts each tile from the register, and the view shows exactly those rows', () => {
    const counts = tileCounts(CERTIFICATES)
    expect(counts).toEqual({ valid: 4, expiring: 2, suspended: 2, drafts: 1, within90: 1, within30: 1 })
    expect(filterRows(CERTIFICATES, { view: 'expiring', f: '', q: '' }).map((row) => row.number)).toEqual(['CERT-DEMO-0002', 'CERT-DEMO-0003'])
    expect(filterRows(CERTIFICATES, { view: 'suspended', f: '', q: '' }).map((row) => row.number)).toEqual(['CERT-DEMO-0004', 'CERT-DEMO-0007'])
    expect(filterRows(CERTIFICATES, { view: 'expired', f: '', q: '' }).map((row) => row.number)).toEqual(['CERT-DEMO-0006'])
    expect(filterRows(CERTIFICATES, { view: 'all', f: 'kind:PROTECTOR', q: '9990' }).map((row) => row.number)).toEqual(['CERT-DEMO-0003', 'CERT-DEMO-0007'])
    expect(filterRows(CERTIFICATES, { view: 'all', f: '', q: 'touring aa' }).map((row) => row.number)).toEqual(['CERT-DEMO-0001'])
  })

  it('N33: the bar, a view and the search hold together, and a tile counts what it shows when it is pressed', () => {
    const covered = (id: string) => ({ styles: [{ id, code: 'DEMO-JKT-01', name: 'Giacca' }], items: [] })
    const rows = CERTIFICATES.map((row, index) => (index < 2 ? { ...row, covered: covered(JACKET.id) } : row))
    const shown = (filters: Partial<CertFilters>) => filterRows(rows, { ...NO_FILTERS, ...filters }, {}, TODAY).map((row) => row.number.slice(-1))
    expect(shown({ f: 'status:DRAFT,WITHDRAWN' })).toEqual(['5', '7'])
    expect(shown({ f: `product:${JACKET.id}` })).toEqual(['1', '2'])
    expect(shown({ f: `holder:${CERTIFICATES[7]!.holderPartyId}` })).toEqual(['8'])
    expect(shown({ f: 'validUntil:late' })).toEqual(['6'])
    expect(shown({ f: 'standard:EN 17092-3:2020', view: 'valid' })).toEqual(['1', '8'])
    // A state picked in the bar that the view cannot show opens the whole register; one state is its own tile.
    expect(CERT_BAR.change({ view: 'valid', f: '', q: 'x' }, 'status:EXPIRED,DRAFT')).toEqual({ view: 'all', f: 'status:EXPIRED,DRAFT' })
    expect(CERT_BAR.change(NO_FILTERS, 'status:DRAFT')).toEqual({ view: 'drafts', f: '' })
    expect(CERT_BAR.change({ view: 'drafts', f: '', q: '' }, '')).toEqual({ view: 'all', f: '' })
    expect(CERT_BAR.change({ view: 'garment', f: '', q: '' }, 'kind:GLOVE')).toEqual({ view: 'all', f: 'kind:GLOVE' })
    for (const filters of [NO_FILTERS, { view: 'all', f: 'kind:GARMENT;status:VALID', q: '' }, { view: 'expiring', f: '', q: '0624' }] as const) {
      for (const tile of CERT_TILES) expect(tileCounts(rows, filters, TODAY)[tile], `${filters.f} ${tile}`).toBe(filterRows(rows, { ...filters, ...CERT_BAR.view(filters, tile) }, {}, TODAY).length)
    }
    // The address keeps the bar beside the view and the search.
    expect(filtersFromAddress(new URLSearchParams(addressOf({ view: 'valid', f: 'kind:GLOVE,OTHER', q: 'a' }).slice(1)))).toEqual({ view: 'valid', f: 'kind:GLOVE,OTHER', q: 'a' })
    // The choices are the register's own rows; a holder whose name is not known here is no choice.
    const choices = certificateChoices(rows, (row) => (row.companyId ? 'Demo' : null))
    expect(choices.product).toEqual([{ value: JACKET.id, label: 'DEMO-JKT-01 · Giacca' }])
    expect(choices.holder!.map((choice) => choice.label)).toEqual(['Demo'])
    expect(certificateChoices(null, () => null).body).toBeNull()
  })

  it('puts the most serious notice first: a suspension, then a day past validity, then 30 days', () => {
    const notices = noticesOf(CERTIFICATES)
    expect(notices.map((notice) => notice.key)).toEqual(['notice.suspended', 'notice.expiringSoon'])
    expect(notices[0]).toMatchObject({ tone: 'danger', params: { number: 'CERT-DEMO-0004', body: '0000', count: 2 } })
    const past = { ...byNumber('CERT-DEMO-0002'), daysToExpiry: -1 }
    expect(noticesOf([past]).map((notice) => notice.key)).toEqual(['notice.pastValidity'])
  })

  it('names the holder: our company or the brand, unknown without its name', () => {
    expect(holderOf(byNumber('CERT-DEMO-0001'), COMPANIES, BRANDS)).toEqual({ kind: 'company', name: 'Officina Demo S.r.l.' })
    expect(holderOf(byNumber('CERT-DEMO-0008'), COMPANIES, BRANDS)).toEqual({ kind: 'brand', name: 'Demo Moto' })
    expect(holderOf(byNumber('CERT-DEMO-0008'), COMPANIES, null)).toEqual({ kind: 'brand', name: null })
  })

  it('exports one CSV line per certificate with the values as the register holds them', () => {
    const rows = certificatesCsv([byNumber('CERT-DEMO-0003')], ['h'], { status: () => 'Valid', kind: () => 'Protector', holder: () => 'Demo' })
    expect(rows[1]).toEqual(['CERT-DEMO-0003', 'EN 1621-1:2012', '2', 'Protector', 'Demo', 'Demo Certification Office', '9990', 'DEMO PROT SPALLA L2', 1, '2022-02-27', '2027-02-26', 120, 'Valid'])
  })
})

describe('Add certificate: the domain checks in our words, as the person leaves each field', () => {
  const filled = { ...blankDraft('c1'), number: 'CERT-X', notifiedBodyName: 'Demo Test Lab', notifiedBodyNumber: '0000', validFrom: '2026-10-15', validTo: '2031-10-14' }

  it('a complete EN 17092 draft passes; the class follows the part', () => {
    expect(draftProblems(filled)).toEqual({})
    expect(inputOf(filled)).toMatchObject({ companyId: 'c1', holderPartyId: null, standard: 'EN 17092-4:2020', ppeClass: 'A', modelReference: null })
    expect(inputOf({ ...filled, holder: 'brand:b1' })).toMatchObject({ companyId: null, holderPartyId: 'b1' })
    expect(draftSpan(filled)).toEqual({ years: 5, months: 0 })
  })

  it('refuses the sixth year with the latest day, a 3-digit body and a protector without its level', () => {
    expect(draftProblems({ ...filled, validTo: '2031-12-14' }).validTo).toEqual({ key: 'add.problem.fiveYears', params: { years: 5, latest: '2031-10-15' } })
    expect(draftProblems({ ...filled, validTo: '2026-10-01' }).validTo?.key).toBe('add.problem.validToOrder')
    expect(draftProblems({ ...filled, notifiedBodyNumber: '000' }).notifiedBodyNumber?.key).toBe('add.problem.bodyNumber')
    expect(draftProblems({ ...filled, standard: 'EN 1621-1:2012' }).ppeClass?.key).toBe('add.problem.level')
    expect(draftProblems({ ...filled, standard: 'EN 1621-1:2012', ppeClass: '2' })).toEqual({})
    expect(draftProblems({ ...filled, standard: 'EN 17092-1:2020' }).standard?.key).toBe('add.problem.standardPart')
    expect(draftProblems({ ...filled, holder: '' }).holder?.key).toBe('add.problem.holder')
    expect(firstProblem(draftProblems({ ...blankDraft(null) }))?.key).toBe('add.problem.number')
  })

  it('maps the API refusal paths back to the fields', () => {
    expect(draftFieldOf('body/validTo')).toBe('validTo')
    expect(draftFieldOf('body/holderPartyId')).toBe('holder')
    expect(draftFieldOf('body/unknown')).toBeNull()
  })
})

describe('Register: the checklist and its held reasons', () => {
  const draft = byNumber('CERT-DEMO-0005')

  it('holds Register with the first open check, and never for a role without manage', () => {
    const bare = demoDetail(draft, [], false)
    expect(registerChecks(bare, TODAY).map((check) => [check.id, check.ok])).toEqual([
      ['pdf', false],
      ['data', true],
      ['validity', true],
      ['coverage', false],
    ])
    expect(registerHeld(bare, owner, TODAY)).toBe('register.held.pdf')
    expect(registerHeld(demoDetail(draft, [], true), owner, TODAY)).toBe('register.held.coverage')
    const ready = demoDetail(draft, [demoCoverage(90, draft.id, { styleId: JACKET.id })], true)
    expect(registerHeld(ready, owner, TODAY)).toBeNull()
    expect(registerHeld(ready, production, TODAY)).toBe('held.manage')
    expect(registerHeld(demoDetail(byNumber('CERT-DEMO-0001'), COVERAGE_0001), owner, TODAY)).toBe('held.notDraft')
  })
})

describe('the brand wall: a certificate that covers more than the person sees named', () => {
  const render = (certificate: ReturnType<typeof demoDetail>) => {
    const shown = recordScreen.cases.find((item) => item.id === 'some-customers')!.model
    const View = recordScreen.view as ComponentType<{ model: unknown }>
    const model = { ...shown, model: { ...shown.model, detail: { ...shown.model.detail, value: certificate } } }
    return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(View, { model }))).replace(/<!-- -->/g, '')
  }
  const whole = demoDetail(byNumber('CERT-DEMO-0001'), COVERAGE_0001)

  it('says how many it covers in the list’s words, and that some names are not shown; never "It covers nothing yet"', () => {
    expect(coversUnnamed(whole)).toBe(false)
    expect(render(whole)).not.toContain('their names are not shown')
    const none = { ...whole, coverage: [] }
    expect(coversUnnamed(none)).toBe(true)
    const html = render(none)
    expect(html).toContain('It covers 3 styles or parts. Some are of customers outside your role: their names are not shown.')
    expect(html).not.toContain('It covers nothing yet')
  })

  it('a draft may be registered by what it covers, also when the person does not see the name', () => {
    expect(registerChecks({ ...whole, coverage: [] }, TODAY).find((check) => check.id === 'coverage')!.ok).toBe(true)
    expect(registerChecks({ ...whole, coverage: [], coverageCount: 0 }, TODAY).find((check) => check.id === 'coverage')!.ok).toBe(false)
  })
})

describe('the coverage grid of a style', () => {
  it('all colourways and the whole range cover every offered cell; a size a colourway lacks is not offered', () => {
    const grid = coverageGrid({ colourwayIds: [], sizes: [] }, JACKET)
    expect(grid.allColours && grid.wholeRange).toBe(true)
    expect(grid.rows.map((row) => row.code)).toEqual(['BLK', 'GRY', 'RED'])
    expect(grid.rows[1]!.cells.find((cell) => cell.size === '58')!.state).toBe('notOffered')
    expect(grid.covered).toBe(grid.offered)
    expect(grid.offered).toBe(7 + 6 + 4)
  })

  it('some colourways and sizes: the rest is said "not covered"; an archived colourway only when named', () => {
    const grid = coverageGrid({ colourwayIds: [TROUSERS.colourways[0]!.id], sizes: ['46', '48'] }, TROUSERS)
    expect(grid.rows.map((row) => row.code)).toEqual(['BLK', 'SND'])
    expect(grid.rows[0]!.cells.map((cell) => cell.state)).toEqual(['covered', 'covered', 'notCovered', 'notCovered', 'notCovered', 'notCovered'])
    expect(grid.rows[1]!.cells.every((cell) => cell.state !== 'covered')).toBe(true)
    expect(grid.covered).toBe(2)
  })

  it('holds Add coverage until the target is chosen, and refuses a style covered already', () => {
    const certificate = demoDetail(byNumber('CERT-DEMO-0001'), COVERAGE_0001)
    expect(coverageHeld(blankCoverage(), certificate, false)).toBe('coverage.held.style')
    expect(coverageHeld({ ...blankCoverage(), style: { value: JACKET, problem: null } }, certificate, false)).toBe('coverage.held.already')
    expect(coverageHeld({ ...blankCoverage(), style: { value: TROUSERS, problem: null }, allColours: false }, demoDetail(byNumber('CERT-DEMO-0005')), false)).toBe('coverage.held.colourways')
    expect(coverageHeld({ ...blankCoverage(), style: { value: TROUSERS, problem: null } }, demoDetail(byNumber('CERT-DEMO-0005')), false)).toBeNull()
  })
})

describe('the lapse check: what the gate refuses on a later day', () => {
  const certificate = demoDetail(byNumber('CERT-DEMO-0001'), COVERAGE_0001)

  it('asks about every garment it covers today (the day after its last valid day by default)', () => {
    expect(defaultLapseDate('2029-03-11')).toBe('2029-03-12')
    const { cells, capped } = lapseCells(certificate, STYLE_FACTS)
    expect(capped).toBe(false)
    expect(cells.length).toBe(7 + 6 + 4 + 4)
    expect(cells.filter((cell) => cell.styleCode === 'DEMO-PNT-01').map((cell) => cell.size)).toEqual(['46', '48', '50', '52'])
  })

  it('groups the answers by style, colourway and why, refusals first', () => {
    const black = JACKET.colourways[0]!
    const date = '2029-03-12'
    const answers = [
      { cell: { styleId: JACKET.id, styleCode: JACKET.code, colourwayId: black.id, colourwayCode: 'BLK', size: '50' }, result: refusedFor(JACKET, black.id, '50', date, [{ code: 'certificate_expired' as const, message: 'ended' }]) },
      { cell: { styleId: JACKET.id, styleCode: JACKET.code, colourwayId: black.id, colourwayCode: 'BLK', size: '52' }, result: refusedFor(JACKET, black.id, '52', date, [{ code: 'certificate_expired' as const, message: 'ended' }]) },
      { cell: { styleId: JACKET.id, styleCode: JACKET.code, colourwayId: JACKET.colourways[2]!.id, colourwayCode: 'RED', size: '50' }, result: coveredBy(byNumber('CERT-DEMO-0008'), JACKET, JACKET.colourways[2]!.id, '50', date) },
      { cell: { styleId: JACKET.id, styleCode: JACKET.code, colourwayId: JACKET.colourways[2]!.id, colourwayCode: 'RED', size: '52' }, result: null },
    ]
    const summary = lapseSummary(answers)
    expect([summary.total, summary.refused, summary.covered, summary.unknown]).toEqual([4, 2, 1, 1])
    expect(summary.groups.map((group) => [group.outcome, group.colourwayCode, group.sizes.join(','), group.codes.join(','), group.coveredBy])).toEqual([
      ['refused', 'BLK', '50,52', 'certificate_expired', null],
      ['unknown', 'RED', '52', '', null],
      ['covered', 'RED', '50', '', 'CERT-DEMO-0008'],
    ])
    expect(summary.groups[0]!.messages).toEqual(['ended'])
  })

  it('keeps the PDF ten years after the last valid day', () => {
    expect(retainUntil('2029-03-11')).toBe('2039-03-11')
  })
})

describe('Check a garment: held until style, colourway, size and day are given', () => {
  it('says the first thing missing', () => {
    expect(checkHeld(blankCheck(TODAY), certCan(['compliance.certificates.view']))).toBe('check.held.styles')
    expect(checkHeld(blankCheck(TODAY), owner)).toBe('check.held.style')
    const picked = { ...blankCheck(TODAY), style: { value: JACKET, problem: null } }
    expect(checkHeld(picked, owner)).toBe('check.held.colourway')
    expect(checkHeld({ ...picked, colourwayId: 'x' }, owner)).toBe('check.held.size')
    expect(checkHeld({ ...picked, colourwayId: 'x', size: '52' }, owner)).toBeNull()
    expect(checkHeld({ ...picked, colourwayId: 'x', size: '52', date: '' }, owner)).toBe('check.held.date')
  })
})

describe('every design case draws in both languages with no key left on screen', () => {
  const keys = new Set<string>()
  for (const namespace of ['certificates', 'quality']) for (const key of Object.keys(CATALOGUE.en[namespace] ?? {})) keys.add(key.replace(/_(one|other)$/, ''))
  const render = (screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]) => {
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
  }
  const leftKey = (html: string): string | null => {
    for (const key of keys) {
      const at = html.indexOf(key)
      if (at < 0) continue
      const before = html[at - 1] ?? ' '
      const after = html[at + key.length] ?? ' '
      if (!/[\w.-]/.test(before) && !/[\w.]/.test(after)) return key
    }
    return null
  }
  for (const screen of [listScreen, recordScreen] as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(500)
          expect(leftKey(html), `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }

  it('sales sees no certificate: the missing right is said in words (never its code), no number is drawn', () => {
    for (const screen of [listScreen, recordScreen] as DesignScreen<unknown>[]) {
      const html = render(screen, screen.cases.find((item) => item.id === 'no-permission')!.model, 'en')
      expect(html).toContain('the permission to view certificates')
      expect(html).not.toContain('compliance.certificates.view')
      expect(html).not.toContain('CERT-DEMO-0001')
    }
  })

  it('no money anywhere on these screens', () => {
    for (const screen of [listScreen, recordScreen] as DesignScreen<unknown>[]) for (const item of screen.cases) expect(render(screen, item.model, 'en'), item.id).not.toMatch(/€|EUR\b/)
  })
})

// ---- B-TH-267: the certificate on RecordFrame (O-CMP-CERT; the rule of picture 38, the tabs of 08-tabs) ----
describe('B-TH-267: the certificate on RecordFrame — Coverage · Renewals · Notified body & PDF, the thread docked', () => {
  const screen = recordScreen as unknown as DesignScreen<unknown>
  const html = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
    const found = screen.cases.find((item) => item.id === id)
    if (!found) throw new Error(`no case ${id}`)
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: found.model })))
  }
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('three tabs; every old ?tab= keeps working (R-8): Files → Notified body & PDF, Activity → Coverage with the thread opened', () => {
    expect(RECORD_TABS).toEqual(['coverage', 'renewals', 'body'])
    expect(MERGED_TABS).toEqual({ files: 'body', activity: 'coverage' })
    expect(tabOf('files')).toBe('body')
    expect(tabOf('body')).toBe('body')
    expect(tabOf('renewals')).toBe('renewals')
    expect(tabOf('activity')).toBe('coverage')
    expect(tabOf('constructor')).toBe('coverage')
    expect(tabOf(null)).toBe('coverage')
    // No address to a tab that went: the band's "The PDF and files" and Add certificate's failed upload open Notified body & PDF.
    expect(source('./record/view/CertificateRecordView.tsx')).not.toContain("'tab=files'")
    expect(source('./CertificatesPage.tsx')).toContain("'body&pdf=failed'")
    expect(source('./CertificatesPage.tsx')).not.toContain("'files&pdf=failed'")
  })

  it('Notified body & PDF keeps both tabs’ work: the body, then the certificate PDF on its own hash route and status gate (R-2)', () => {
    const text = textOf(html('body-pdf'))
    expect(text).toContain('Notified body & PDF')
    expect(text).toContain('Demo Test Lab')
    expect(text).toContain('demo-cert-0001.pdf')
    expect(textOf(html('body-pdf', 'it'))).toContain('Organismo notificato e PDF')
    expect(textOf(html('body-pdf-empty'))).toContain('Notified body & PDF')
    // The PDF goes up through the certificate's own route (announce → store → confirm, the hash checked), never the thread's
    // generic upload, and opens through its own download: the view hands no file to the frame's file viewer.
    const container = source('./record/CertificateRecord.tsx')
    expect(container).toContain('uploadPdf(api, value.id, picked)')
    expect(container).toContain('listCertificateFiles(api, certificateId)')
    expect(source('./record/view/CertificateRecordView.tsx')).not.toContain('openFiles')
  })

  it('ONE thread docked beside every tab, its "⋯" (R-ACT) on each; no Activity tab, no record panels, no dock copy', () => {
    for (const id of ['valid', 'body-pdf', 'w2a-renewals', 'thread-docked']) {
      const page = html(id)
      expect(page.match(/class="fw-rcf-dock"/g)?.length, id).toBe(1)
      expect(page, id).toContain('aria-label="Thread tools"')
      expect(page, id).not.toContain('fw-rp-tabs')
      expect(page, id).not.toContain('?tab=activity')
      expect(page, id).not.toContain('tab=files')
    }
    // Not for this role, loading, not found: the band stays, no thread.
    for (const id of ['no-permission', 'loading', 'not-found']) expect(html(id), id).not.toContain('class="fw-rcf-dock"')
    const container = source('./record/CertificateRecord.tsx')
    expect(container).toMatch(/<OfficeRecordThread\s+docked/)
    expect(container).toContain('value && record && can.threads ?')
    expect(container).not.toContain('?tab=activity')
    expect(container).not.toContain('fw.ce.dock')
    expect(source('./record/view/CertificateRecordView.tsx')).not.toContain('RecordPanelsView')
  })

  it('the thread’s only party is the brand that holds the certificate (the API’s rule); our own company’s: notes only', () => {
    expect(threadPartyOf(byNumber('CERT-DEMO-0001'), BRANDS)).toBeNull()
    expect(threadPartyOf(byNumber('CERT-DEMO-0008'), BRANDS)).toEqual({ id: BRANDS[0]!.id, name: 'Demo Moto' })
    expect(threadPartyOf(byNumber('CERT-DEMO-0008'), null)).toBeNull()
  })

  it('the wall (W13, W34): the docked thread of a brand-held certificate speaks of that brand only', () => {
    const page = html('thread-brand')
    const dock = textOf(page.slice(page.indexOf('class="fw-rcf-dock"')))
    expect(dock).toContain('Demo Moto')
    expect(dock).not.toMatch(/Brand Alpha|Brand Beta/)
    const own = html('thread-docked')
    expect(textOf(own.slice(own.indexOf('class="fw-rcf-dock"')))).not.toContain('Demo Moto')
  })

  // TH-6 part B (PR-14): the record's own keys (k, r on a draft) are listed in the band menu's ONE Keyboard line — no "?" overlay.
  it('passes its own keys to the band (k, and r on a draft) and has no "?" key handler, no keys line of its own, no keys window', () => {
    const view = source('./record/view/CertificateRecordView.tsx')
    expect(view).toContain("const keys = [{ keys: ['k'], label: t('keys.check') }, ...(certificate.status === 'DRAFT' ? [{ keys: ['r'], label: t('keys.register') }] : [])]")
    expect(view).toMatch(/moreLabel: t\('record\.more'\),\s*keys,/)
    expect(view).not.toContain("event.key === '?'")
    expect(view).not.toContain("id: 'keys'")
    expect(view).not.toMatch(/ShortcutsDialog|kind: 'shortcuts'/)
  })
})
