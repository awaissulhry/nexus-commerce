import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { defaultSections, keysOf, partnerForbiddenKey, TECH_PACK_AUDIENCES, TECH_PACK_SECTIONS } from '@nexus/factory-domain/product/techpack/rules'
import { SCAN_STATES } from '@nexus/factory-domain/product/techpack/scan'
import { ApiError } from '../../../../lib/api/errors'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { OFFICE_PAGES, WINDOW_PAGES } from '../../../../shell/nav/office-nav'
import { CAN, demoStyle, REV, STYLE_ID } from '../demo/fixtures'
import { abilitiesOf, STYLE_TABS, tabsFor } from '../model'
import { DEMO_PDFS, demoScan, demoTechPack, NOT_ALLOWED_VIEWER, VERSIONS } from './demo/fixtures'
import { ceCertificateOf, lastPdfOf, logoGap, minutesOf, namesColour, nextLabelOf, PART_EDIT, pdfFileName, READER_LOSES, READERS, techFacts, toleranceText, whoBringsWords, ZONES_OF } from './facts'
import { designScreen as tabScreen } from './fixtures'
import {
  bannerWords,
  coverageWords,
  LANGUAGES,
  LEFT_OUT_KINDS,
  NAMESPACES,
  madeWords,
  makeHeld,
  makeProblem,
  pickVersion,
  printedCode,
  readProblem,
  ready,
  scanLanding,
  scanWords,
  scopeWords,
  sizesText,
  techPackCan,
  windowAddress,
  windowTargetOf,
  WINDOW_PATH,
  withSection,
} from './model'
import { artworkProblem } from './use-artwork'
import { LogosBody, mmOf, type LogosModel } from './view/LogosWindow'
import { MakePdfBody, type MakeDialogModel } from './view/MakePdfDialog'
import type { TechPackTabModel } from './view/TechPackTabView'
import { WithMessages } from '../../../../record-panels/i18n'
import type { TechPackView } from './api'
import { designScreen as windowScreen } from './window/fixtures'

/**
 * The tech pack screens' rules and words, with made-up data — owr-s4-7 moved them to round 38 (prototype techpack.js): the readers and
 * their cuts, the 11 parts in order and their gaps, never a cost, the lock lines, the PDFs (label N.x, file name, changes), the windows.
 * Pins that pinned the old face moved here to the new truth (the Contents, the audience select, the party pick, the BOM cost on the
 * internal copy are gone: the design draws none). Written, not run (Owner rule: checks at the end).
 */

const OWNER = techPackCan(['product.bom.view', 'product.techpacks.make', 'product.routing.view', 'compliance.certificates.view', 'product.styles.manage'])
const DESIGNER = techPackCan(['product.bom.view', 'product.drafts.edit'])
const READER = techPackCan(['product.bom.view'])
const RANGE = ['46', '48', '50', '52', '54', '56', '58']

describe('who may do what (round 38 techMayPdf / techMayEdit)', () => {
  it('reads with the BOM, makes with product.techpacks.make, places pins and logos with the product right or the designer\'s', () => {
    expect(OWNER).toEqual({ view: true, make: true, routing: true, certificates: true, edit: true })
    expect(DESIGNER).toMatchObject({ view: true, make: false, edit: true })
    expect(READER).toMatchObject({ make: false, edit: false })
  })
  it('the Tech pack tab follows Cost and opens with the BOM\'s right; sales has none', () => {
    expect(STYLE_TABS.indexOf('techpack')).toBe(STYLE_TABS.indexOf('cost') + 1)
    expect(tabsFor(CAN.owner)).toContain('techpack')
    expect(tabsFor(abilitiesOf(['product.styles.view']))).not.toContain('techpack')
    expect(tabsFor(CAN.sales)).not.toContain('techpack')
  })
  it('the PDF window is a built window page', () => {
    expect(OFFICE_PAGES.has(WINDOW_PATH)).toBe(true)
    expect(WINDOW_PAGES.has(WINDOW_PATH)).toBe(true)
  })
})

describe('the readers and the 11 parts', () => {
  it('Factory · Workshop · Customer, in the design\'s order; English first, then Italian', () => {
    expect(READERS).toEqual(['INTERNAL', 'SUBCONTRACTOR', 'BRAND'])
    expect(LANGUAGES).toEqual(['en', 'it'])
  })
  it('the copy\'s facts are the 11 parts in the design\'s order; each part\'s button goes to its tab or its window', () => {
    const facts = techFacts(demoTechPack({ language: 'en' }), demoStyle())
    expect(facts.parts.map((part) => part.section)).toEqual([...TECH_PACK_SECTIONS])
    expect(facts.total).toBe(11)
    expect(PART_EDIT).toMatchObject({ COVER: { tab: 'overview' }, SKETCHES: { window: 'pins' }, ARTWORK: { window: 'logos' }, BOM: { tab: 'bom' }, SIZE_SPEC: { tab: 'sizes' }, CONSTRUCTION: { tab: 'routing' }, PROTECTION: { tab: 'sizes' }, COMPLIANCE: { tab: 'compliance' }, REVISION_LOG: { tab: 'versions' } })
  })
  it('the pins: 2 on the front, 1 on the back; the logo row without place and size is a gap → Logos…', () => {
    const facts = techFacts(demoTechPack({ language: 'en' }), demoStyle())
    const pics = facts.parts.find((part) => part.section === 'SKETCHES')!
    expect(pics.answer).toEqual({ key: 'techpack.face.pics.answer', params: { count: 3, front: 2, back: 1 } })
    const art = facts.parts.find((part) => part.section === 'ARTWORK')!
    expect(art.miss).toEqual([{ words: { key: 'techpack.face.gap.logoNamed', params: { letter: 'B', name: 'Number plate', what: 'place+size' } }, go: { window: 'logos' } }])
    expect(facts.gaps.some((gap) => 'window' in gap.go && gap.go.window === 'logos')).toBe(true)
    expect(facts.done).toBe(facts.total - facts.parts.filter((part) => part.miss.length > 0).length)
  })
  it('no CE class: ONE gap "No CE class is chosen" → Compliance (it shows in several parts, once at the top)', () => {
    const facts = techFacts(demoTechPack({ language: 'en' }), { ...demoStyle(), ppeClass: null })
    expect(facts.gaps.filter((gap) => gap.words.key === 'techpack.face.gap.noCe')).toEqual([{ words: { key: 'techpack.face.gap.noCe' }, go: { tab: 'compliance' } }])
    expect(facts.parts.filter((part) => part.miss.some((gap) => gap.words.key === 'techpack.face.gap.noCe')).map((part) => part.section)).toEqual(['PROTECTION', 'LABELS', 'COMPLIANCE'])
  })
  it('not protective: Panels and protection says so, no CE gap', () => {
    const facts = techFacts(demoTechPack({ language: 'en' }), { ...demoStyle(), ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null })
    expect(facts.parts.find((part) => part.section === 'PROTECTION')!.answer).toEqual({ key: 'techpack.face.prot.notPpe' })
    expect(facts.gaps.some((gap) => gap.words.key === 'techpack.face.gap.noCe')).toBe(false)
  })
  it('made to measure, no size, an empty material list, < 2 steps: each a gap to its tab', () => {
    const view = demoTechPack({ language: 'en' })
    const mtm = techFacts(view, { ...demoStyle(), sizes: [], baseSize: null, mtmAllowed: true })
    expect(mtm.parts.find((part) => part.section === 'SIZE_SPEC')!.answer).toEqual({ key: 'techpack.face.sizes.mtm' })
    // owr-s4-15b (moved): an empty material list has no main material either — the copy's `mainMaterial` (the server's ONE rule) is empty.
    const none = techFacts({ ...view, style: { ...view.style, mainMaterial: [] }, bom: { sections: [], lines: 0 }, construction: view.construction ? { ...view.construction, steps: view.construction.steps.slice(0, 1) } : null }, { ...demoStyle(), sizes: [], baseSize: null, mtmAllowed: false })
    const keys = none.gaps.map((gap) => gap.words.key)
    expect(keys).toEqual(expect.arrayContaining(['techpack.face.gap.noSize', 'techpack.face.gap.bomEmpty', 'techpack.face.gap.noMaterial', 'techpack.face.gap.noSteps']))
  })
  it('a part held by the person\'s rights says only "Not in your access." (S4 lead Q9)', () => {
    const facts = techFacts(demoTechPack({ language: 'en', notAllowed: NOT_ALLOWED_VIEWER }), demoStyle())
    expect(facts.parts.filter((part) => part.held).map((part) => part.section)).toEqual(['CONSTRUCTION', 'PROTECTION', 'COMPLIANCE'])
  })
  it('the minutes are the Factory\'s only; a workshop and a customer get none', () => {
    expect(minutesOf(demoTechPack({ language: 'en' }))).not.toBeNull()
    expect(minutesOf(demoTechPack({ audience: 'SUBCONTRACTOR' }))).toBeNull()
    expect(minutesOf(demoTechPack({ audience: 'BRAND' }))).toBeNull()
  })
  it('who brings a material (Factory only), a tolerance, a logo gap in words', () => {
    expect(whoBringsWords({ customerSupplied: true, supplierParty: null })).toEqual({ key: 'techpack.face.mats.customerSends' })
    expect(whoBringsWords({ customerSupplied: false, supplierParty: { code: 'S', name: 'Demo Tannery' } })).toEqual({ key: 'techpack.face.mats.supplier', params: { name: 'Demo Tannery' } })
    expect(whoBringsWords({ customerSupplied: false, supplierParty: null })).toEqual({ key: 'techpack.face.mats.factoryBuys' })
    expect(toleranceText({ minus: '10', plus: '10' })).toBe('± 10')
    expect(toleranceText({ minus: '5', plus: '10' })).toBe('− 5 / + 10')
    expect(logoGap({ letter: 'A', name: 'Sponsor logo', place: {}, widthMm: 80, heightMm: 40 })).toBeNull()
    expect(logoGap({ letter: 'C', name: null, place: null, widthMm: null, heightMm: 40 })).toEqual({ key: 'techpack.face.gap.logo', params: { letter: 'C', name: '', what: 'name+place+size' } })
    expect(ZONES_OF.JACKET).toEqual(['SHOULDER', 'ELBOW', 'BACK'])
  })
  it('what a workshop and a customer lose of a part (the Make window\'s ticks)', () => {
    expect(READER_LOSES.CONSTRUCTION).toEqual({ SUBCONTRACTOR: 'techpack.face.pdf.loses.minutes', BRAND: 'techpack.face.pdf.loses.stepNames' })
    expect(READER_LOSES.COVER?.BRAND).toBe('techpack.face.pdf.loses.factoryCode')
  })
})

describe('the PDFs (round 38 "PDFs made")', () => {
  it('the next label counts the PDFs of the revision: 3.3 after three; a new revision starts at N.0', () => {
    expect(nextLabelOf(DEMO_PDFS.pdfs, { id: REV.r3, revision: 3 })).toBe('3.3')
    expect(nextLabelOf(DEMO_PDFS.pdfs, { id: REV.r2, revision: 4 })).toBe('4.0')
  })
  it('the cover\'s "Last PDF" is the reader\'s newest', () => {
    expect(lastPdfOf(DEMO_PDFS.pdfs, 'INTERNAL')?.label).toBe('3.2')
    expect(lastPdfOf(DEMO_PDFS.pdfs, 'BRAND')).toBeNull()
  })
  it('a PDF saves as <Name>-tech-pack-<label>-<reader>-<lang>.pdf', () => {
    expect(pdfFileName('Race suit No. 8', { label: '1.0', audience: 'INTERNAL', language: 'en' })).toBe('Race-suit-No-8-tech-pack-1.0-factory-en.pdf')
    expect(pdfFileName('Giacca Touring Demo', { label: '3.1', audience: 'SUBCONTRACTOR', language: 'it' })).toBe('Giacca-Touring-Demo-tech-pack-3.1-workshop-it.pdf')
    expect(pdfFileName('***', { label: '1.3', audience: 'BRAND', language: 'en' })).toBe('product-tech-pack-1.3-customer-en.pdf')
  })
})

describe('Make the tech pack PDF', () => {
  it('starts at the reader\'s own parts; another reader takes its own (round 38 TECH_DEF)', () => {
    expect(defaultSections('SUBCONTRACTOR')).not.toContain('COMPLIANCE')
    expect(defaultSections('BRAND')).not.toContain('CONSTRUCTION')
    expect(withSection(['COVER', 'BOM'], 'SKETCHES', true)).toEqual(['COVER', 'SKETCHES', 'BOM'])
  })
  it('holds only for no right, an archived product, no revision, offline or a write on its way — no part ticked is said on the press', () => {
    const base = { can: { make: true }, online: true, busy: false, revision: true }
    expect(makeHeld(base)).toBeNull()
    expect(makeHeld({ ...base, can: { make: false } })).toBe('techpack.held.noMake')
    expect(makeHeld({ ...base, archived: true })).toBe('techpack.face.lockArchived')
    expect(makeHeld({ ...base, revision: false })).toBe('techpack.held.noRevision')
    expect(makeHeld({ ...base, online: false })).toBe('techpack.held.offline')
    expect(makeHeld({ ...base, busy: true })).toBe('techpack.held.busy')
  })
  it('says a refusal in its own words: archived and the right in the design\'s lock words', () => {
    expect(makeProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/ARCHIVED', message: 'x' }]))).toBe('techpack.face.lockArchived')
    expect(makeProblem(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBe('techpack.face.lockMake')
    expect(makeProblem(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/sections/2', message: 'x' }]))).toBe('techpack.problem.make.sections')
    expect(makeProblem(new ApiError('conflict', 409, 'conflict', 'x'))).toBe('techpack.problem.make.meanwhile')
    expect(makeProblem(new Error('x'))).toBe('techpack.problem.make.internal')
    expect(readProblem(new ApiError('not_found', 404, 'not_found', 'x'))).toBe('techpack.problem.read.not_found')
  })
  it('a new version, or the newest again when nothing changed', () => {
    const version = { ...VERSIONS[0]!, code: VERSIONS[0]!.code }
    expect(madeWords({ made: true, version })).toEqual({ key: 'techpack.notice.made', params: { version: 3, code: printedCode(version.code) } })
    expect(madeWords({ made: false, version }).key).toBe('techpack.notice.same')
    expect(printedCode(version.code)).toMatch(/^TP [0-9A-Z]{5}-[0-9A-Z]{5}$/)
    expect(printedCode('not a code')).toBe('not a code')
  })
})



describe('Logos and artwork', () => {
  it('a size typed: empty clears it, 1–2000 is kept, anything else is refused (the old value stays)', () => {
    expect(mmOf('')).toBeNull()
    expect(mmOf(' 80 ')).toBe(80)
    expect(mmOf('2000')).toBe(2000)
    expect(mmOf('0')).toBeUndefined()
    expect(mmOf('2001')).toBeUndefined()
    expect(mmOf('8.5')).toBeUndefined()
    expect(mmOf('abc')).toBeUndefined()
  })
  it('a refused write in our words', () => {
    expect(artworkProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/FULL', message: 'x' }]))).toBe('techpack.face.logos.full')
    expect(artworkProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/OUT', message: 'x' }]))).toBe('techpack.face.logos.problem.out')
    expect(artworkProblem(new ApiError('conflict', 409, 'version_conflict', 'x'))).toBe('techpack.face.logos.problem.moved')
    expect(artworkProblem(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBe('techpack.face.logos.problem.right')
    expect(artworkProblem(new Error('x'))).toBe('techpack.face.logos.problem.other')
  })
})

describe('words from facts', () => {
  it('a draft or obsolete revision says so; a released one says nothing', () => {
    expect(bannerWords(demoTechPack())).toEqual({ key: 'techpack.banner.draft', params: { revision: 3 } })
    expect(bannerWords(demoTechPack({ revision: 'obsolete' }))).toEqual({ key: 'techpack.banner.obsoleteInForce', params: { revision: 1, inForce: 2 } })
    expect(bannerWords(demoTechPack({ revision: 'released' }))).toBeNull()
  })

  it('sizes, the release scope and the coverage as people read them', () => {
    expect(sizesText(['50', '46', '48'], RANGE)).toBe('46–50')
    expect(sizesText(['50', '54'], RANGE)).toBe('50, 54')
    expect(sizesText(['46', '48'], RANGE)).toBe('46, 48')
    expect(scopeWords({ scopeColourways: [], scopeSizes: [] }, RANGE).key).toBe('techpack.scope.whole')
    expect(scopeWords({ scopeColourways: ['NERO', 'ANTR'], scopeSizes: [] }, RANGE)).toEqual({ key: 'techpack.scope.colourways', params: { colourways: 'NERO, ANTR' } })
    expect(scopeWords({ scopeColourways: [], scopeSizes: ['46', '48', '50', '52', '54'] }, RANGE)).toEqual({ key: 'techpack.scope.sizes', params: { sizes: '46–54' } })
    expect(coverageWords({ required: false, covered: 0, notCovered: 0 }).key).toBe('techpack.coverage.notRequired')
    expect(coverageWords({ required: true, covered: 0, notCovered: 0 }).key).toBe('techpack.coverage.noSkus')
    expect(coverageWords({ required: true, covered: 6, notCovered: 0 })).toEqual({ key: 'techpack.coverage.all', params: { count: 6 } })
    expect(coverageWords({ required: true, covered: 18, notCovered: 2 })).toEqual({ key: 'techpack.coverage.some', params: { covered: 18, count: 20, notCovered: 2 } })
  })

  it('a scanned page\'s verdict in our words, every state', () => {
    for (const state of SCAN_STATES) expect(scanWords(demoScan(state)).key).toBe(`techpack.scan.${state}`)
    expect(scanWords({ ...demoScan('NEWER_REVISION'), newer: { revisionId: REV.r3, revision: 3, version: null, createdAt: null } }).key).toBe('techpack.scan.NEWER_REVISION_NONE')
    expect(scanWords(demoScan('NEWER_VERSION'))).toMatchObject({ params: { version: 1, revision: 3, newer: 3 }, tone: 'danger' })
    expect(scanWords(demoScan('CURRENT')).tone).toBe('success')
  })
})

describe('the PDF window and the scan', () => {
  it('its address round-trips its terms', () => {
    const address = windowAddress('/w/DEMO', { styleId: STYLE_ID, revisionId: REV.r3, versionId: VERSIONS[0]!.id })
    expect(address).toBe(`/w/DEMO/products/styles/tech-pack?style=${STYLE_ID}&rev=${REV.r3}&version=${VERSIONS[0]!.id}`)
    expect(windowTargetOf(new URL(`http://x${address}`).searchParams)).toEqual({ styleId: STYLE_ID, revisionId: REV.r3, versionId: VERSIONS[0]!.id, scan: null })
    expect(windowAddress('/w/DEMO', {})).toBe('/w/DEMO/products/styles/tech-pack')
  })

  it('a scanned QR lands in the PDF window of the company the person works in', () => {
    expect(scanLanding('0VCTY7BFRV', 'SCA')).toBe('/w/SCA/products/styles/tech-pack?scan=0VCTY7BFRV')
    expect(scanLanding(' TP 0VCTY-7BFRV ', 'S A')).toBe('/w/S%20A/products/styles/tech-pack?scan=TP+0VCTY-7BFRV')
    expect(scanLanding('0VCTY7BFRV', null)).toBeNull()
  })

  it('shows the version asked, else the scanned one, else the newest', () => {
    expect(pickVersion(VERSIONS, VERSIONS[1]!.id)?.version).toBe(2)
    expect(pickVersion(VERSIONS, null, 1)?.version).toBe(1)
    expect(pickVersion(VERSIONS, 'gone', null)?.version).toBe(3)
    expect(pickVersion([], null)).toBeNull()
  })
})

describe('a partner copy has no cost, margin, pay, minutes, supplier or person (Owner W2b-4); no copy has a cost (owr-s4-7s)', () => {
  it('the made-up copies, made by factory-domain\'s rule, carry no forbidden key', () => {
    for (const audience of TECH_PACK_AUDIENCES.filter((entry) => entry !== 'INTERNAL')) {
      const view = demoTechPack({ audience })
      expect([...keysOf(view)].filter(partnerForbiddenKey), audience).toEqual([])
      expect(view.leftOut.map((entry) => entry.kind).every((kind) => (LEFT_OUT_KINDS as readonly string[]).includes(kind))).toBe(true)
    }
    // owr-s4-7s (round 38): no reader gets a cost — the factory's copy neither.
    expect([...keysOf(demoTechPack())].filter((key) => key === 'unitCost' || key === 'lineCost')).toEqual([])
  })
})

// ---- words ----------------------------------------------------------------------------------------------------------------

const SRC = fileURLToPath(new URL('.', import.meta.url))
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') ? [path] : []
  })
}
const has = (key: string) =>
  LOCALES.every((locale) => {
    const dictionary = CATALOGUE[locale]['products-techpack'] ?? {}
    return key in dictionary || (`${key}_one` in dictionary && `${key}_other` in dictionary)
  })

describe('every key the tech pack screens name exists in it and en', () => {
  it('products-techpack', () => {
    const literal = new Set<string>()
    for (const file of sources(SRC)) for (const match of readFileSync(file, 'utf8').matchAll(/['"`](techpack\.[A-Za-z0-9_.]*[A-Za-z0-9_])['"`]/g)) literal.add(match[1]!)
    const built = [
      ...TECH_PACK_AUDIENCES.flatMap((audience) => [`techpack.reader.${audience}`, `techpack.reader.the.${audience}`, `techpack.cut.${audience}`]),
      ...TECH_PACK_SECTIONS.map((section) => `techpack.face.part.${section}`),
      ...['FRONT', 'BACK'].flatMap((side) => [`techpack.face.pics.${side}`, `techpack.face.pics.noPicture.${side}`, `techpack.face.pics.noPin.${side}`, `techpack.face.gap.pinBare.${side}`, `techpack.face.gap.pinsBare.${side}`, `techpack.face.logos.view.${side}`]),
      ...['front', 'back'].map((side) => `techpack.face.pics.warn.${side}`),
      ...['name', 'place', 'size'].map((what) => `techpack.face.gap.what.${what}`),
      ...['width', 'height'].map((side) => `techpack.face.logos.badMm.${side}`),
      ...['PRINT', 'PATCH', 'EMBROIDERY'].map((method) => `techpack.face.logos.method.${method}`),
      ...['SHOULDER', 'ELBOW', 'BACK', 'CHEST', 'HIP', 'KNEE'].map((pocket) => `techpack.face.prot.pocket.${pocket}`),
      ...SCAN_STATES.map((state) => `techpack.scan.${state}`),
      ...['it', 'en'].map((language) => `techpack.language.${language}`),
      ...['DRAFT', 'RELEASED', 'OBSOLETE'].map((status) => `techpack.revisionStatus.${status}`),
      ...['signed_out', 'forbidden', 'not_found', 'unavailable', 'rate_limited', 'contract', 'internal'].map((kind) => `techpack.problem.read.${kind}`),
      ...['signed_out', 'rate_limited', 'unavailable'].map((kind) => `techpack.problem.make.${kind}`),
    ]
    const keys = [...literal, ...built]
    expect(keys.length).toBeGreaterThan(250)
    expect(keys.filter((key) => !has(key))).toEqual([])
  })
  it('the words the design names, word for word (round 38 TECH_CUT, the lock lines, the window\'s refusal)', () => {
    const en = CATALOGUE.en['products-techpack'] ?? {}
    expect(en['techpack.cut.INTERNAL']).toBe('The factory gets every part. No reader gets a price or a cost.')
    expect(en['techpack.cut.SUBCONTRACTOR']).toBe('A workshop gets no minutes, no supplier, no name of a person and no office note. No reader gets a price or a cost.')
    expect(en['techpack.cut.BRAND']).toBe('The customer gets what a workshop gets. Of the route it gets only the names of the steps. No reader gets a price or a cost.')
    expect(en['techpack.face.lockArchived']).toBe('This product is archived. No new PDF is made of it. The PDFs that were made are kept.')
    expect(en['techpack.face.pdf.noPart']).toBe('Tick one part at least. A PDF with no part is not made.')
    // owr-s4-7s left two words without a reader (the BOM cost is gone): dropped here.
    expect('techpack.bom.unitCost' in en).toBe(false)
    expect('techpack.bom.col.cost' in en).toBe(false)
  })
})

// ---- every design case, both languages ---------------------------------------------------------------------------------------------

const LEFT_KEY = /\btechpack\.[a-zA-Z]+\.[a-zA-Z_.]+\b/

function render(screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = screen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
}
const caseHtml = (id: string, locale: (typeof LOCALES)[number] = 'en') => render(tabScreen as DesignScreen<unknown>, tabScreen.cases.find((item) => item.id === id)!.model, locale)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

describe('every design case draws in both languages with no key left on screen', () => {
  for (const screen of [tabScreen, windowScreen] as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(100)
          expect(html.match(LEFT_KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }
})

describe('the tab on the page (round 38 prodTechTab)', () => {
  it('top to bottom: the answer line, Reader, ONE Make, the cut line, the yellow line, the gaps, PDFs made, then 1 · Cover … 11 · What changed', () => {
    const text = textOf(caseHtml('factory'))
    const order = ['The tech pack of version 3 (draft)', 'Reader', 'Make the tech pack PDF…', 'The factory gets every part.', '1 change since PDF 3.2.', 'Logo B (Number plate) has no place and no size', 'PDFs made', '1 · Cover', '2 · Pictures with pins', '3 · Logos and artwork', '4 · Materials', '5 · Colours', '6 · Sizes', '7 · How it is made', '8 · Panels and protection', '9 · Labels and packing', '10 · Compliance', '11 · What changed']
    const at = order.map((words) => text.indexOf(words))
    expect(at.every((index) => index >= 0), JSON.stringify(order.filter((_, i) => at[i]! < 0))).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text.split('Make the tech pack PDF…').length - 1).toBe(1)
  })
  it('no Contents, no audience select, no banner, no cost: the design draws none', () => {
    const html = caseHtml('factory')
    expect(html).not.toContain('<select')
    for (const gone of ['Contents', 'Internal copy', 'This copy leaves out']) expect(textOf(html)).not.toContain(gone)
    for (const id of ['factory', 'workshop', 'customer', 'designer']) expect(textOf(caseHtml(id)), id).not.toMatch(/€|\bEUR\b/)
  })
  it('PDFs made: newest first, Superseded / Newest, Draft revision, Download; "Make" only for who makes PDFs', () => {
    const text = textOf(caseHtml('factory'))
    expect(text.indexOf('PDF 3.2')).toBeLessThan(text.indexOf('PDF 3.1'))
    expect(text.indexOf('PDF 3.1')).toBeLessThan(text.indexOf('PDF 3.0'))
    for (const words of ['Superseded', 'Newest', 'Draft version', 'Download', 'Factory · English · 11 parts']) expect(text).toContain(words)
  })
  it('the designer: the lock line, no Make; Pins… and Logos… there; the archived product: its lock line, no doors', () => {
    const designer = textOf(caseHtml('designer'))
    expect(designer).toContain('Only the production manager or the owner makes a PDF. Ask the owner or the production manager.')
    expect(designer).not.toContain('Make the tech pack PDF…')
    expect(designer).toContain('Pins…')
    expect(designer).toContain('Logos…')
    const archived = textOf(caseHtml('archived'))
    expect(archived).toContain('This product is archived. No new PDF is made of it. The PDFs that were made are kept.')
    expect(archived).not.toContain('Make the tech pack PDF…')
    expect(archived).not.toContain('Pins…')
  })
  it('Workshop: no Who brings it, no Minutes, the customer by its code; Customer: no Code, the steps as names', () => {
    const workshop = textOf(caseHtml('workshop'))
    expect(workshop).toContain('A workshop gets no minutes')
    expect(workshop).not.toContain('Who brings it')
    expect(workshop).not.toContain('Minutes')
    const customer = textOf(caseHtml('customer'))
    expect(customer).not.toMatch(/Code DEMO-JKT-01/)
    expect(customer).not.toContain('What is done there')
  })
  it('a part held by the person\'s rights says "Not in your access."', () => {
    expect(textOf(caseHtml('viewer'))).toContain('Not in your access.')
  })
  it('the Make window: Reader, Language with Urdu drawn and off, 11 of 11 parts two a row, the gaps, the scan line; no part ticked → the refusal words', () => {
    const body = (id: string) => {
      const model = (tabScreen.cases.find((item) => item.id === id)!.model as { tab: { make: MakeDialogModel } }).tab.make
      return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(WithMessages, { namespaces: [...NAMESPACES] }, createElement(MakePdfBody, { model }))))
    }
    const html = body('make')
    const text = textOf(html)
    for (const words of ['Reader', 'Factory', 'Workshop', 'Customer', 'English', 'Italian', 'Urdu. Not yet: a right-to-left page is new work.', 'Parts for this reader', '11 of 11', '1 · Cover', '11 · What changed', 'Scan for the newest version', 'No page has a price or a cost.']) expect(text).toContain(words)
    expect(html).toContain('aria-disabled="true"')
    expect(textOf(body('make-none'))).toContain('Tick one part at least. A PDF with no part is not made.')
    const workshop = textOf(body('make-workshop'))
    expect(workshop).toContain('no minutes')
    expect(workshop).toContain('In Italian: the headings.')
    expect(nextLabelOf(DEMO_PDFS.pdfs, { id: REV.r3, revision: 3 })).toBe('3.3')
  })
  // owr-s4-13 (look S4 K1): the Make window's two notes are the design's (lib/note; prototype js/techpack.js:216 warn, :217 info).
  it('the Make window\'s notes: "Complete: 7 of 11." in bold + the missing words (warn, the alert), the scan line (info, the scan icon) — ONE paragraph each, never the DS Banner', () => {
    const base = (tabScreen.cases.find((item) => item.id === 'make')!.model as { tab: { make: MakeDialogModel } }).tab.make
    const draw = (model: MakeDialogModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(WithMessages, { namespaces: [...NAMESPACES] }, createElement(MakePdfBody, { model }))))
    const html = draw({ ...base, complete: { done: 7, total: 11, gaps: 4 }, problem: null })
    const notes = html.match(/<div class="fw-note [^"]*" role="note">[\s\S]*?<\/div><\/div>/g) ?? []
    expect(notes).toHaveLength(2)
    expect(notes[0]).toContain('class="fw-note is-warn" role="note"')
    expect(notes[0]).toContain('lucide-triangle-alert')
    // owr-s4-17 (moved pin): renderToString writes `<!-- -->` between the space and the rest (two text nodes) — the bold lead, then the words
    expect(notes[0]).toContain('<span class="fw-note-lead">Complete: 7 of 11.</span>')
    expect(textOf(notes[0]!).trim()).toBe('Complete: 7 of 11. 4 things are missing. You can make the PDF now: it says what is missing.')
    expect(notes[1]).toContain('class="fw-note is-info" role="note"')
    expect(notes[1]).toContain('lucide-scan-line')
    expect(textOf(notes[1]!).trim()).toBe('Each page has a head (product, version, copy, reader) and a scan code: “Scan for the newest version”. No page has a price or a cost.')
    expect(html).not.toContain('nds-banner')
    // nothing missing: no warn note; a refused make keeps the DS's danger banner
    const whole = draw({ ...base, complete: { done: 11, total: 11, gaps: 0 }, problem: null })
    expect(whole).not.toContain('is-warn')
    expect(whole.match(/role="note"/g)).toHaveLength(1)
    expect(draw({ ...base, problem: 'techpack.face.pdf.noPart' })).toContain('nds-banner')
    const view = readFileSync(new URL('./view/MakePdfDialog.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import { Note } from '../../../../../lib/note/Note'")
    expect(view.match(/<Banner/g)).toHaveLength(1)
  })
  it('the Logos window: one card per logo, "Not complete" on the one with gaps, six fields, Add a logo, Taken out and kept', () => {
    const model = (tabScreen.cases.find((item) => item.id === 'logos')!.model as { tab: { logos: LogosModel } }).tab.logos
    const text = textOf(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(WithMessages, { namespaces: [...NAMESPACES] }, createElement(LogosBody, { model, pictures: { front: null, back: null } })))))
    for (const words of ['Logo A', 'Logo B', 'Not complete', 'What', 'Where', 'Width, mm', 'Height, mm', 'How', 'Colour reference', 'Add a logo', 'A logo needs its place and its size.', 'Taken out, and kept', 'Put back', 'Left and right are the wearer’s left and right.']) expect(text).toContain(words)
    expect(text.split('Not complete').length - 1).toBe(1)
  })
  it('the band\'s ⋯ has no "Make tech pack PDF…" (one path: the tab\'s button)', () => {
    expect(textOf(caseHtml('factory'))).not.toContain('Make tech pack PDF…')
  })
  // owr-s4-11 (look rows TP-1, TP-5, TP-16): the look of the parts as the design's (q-tech.css, v2.css `.kv`, office.js sbtnEnd).
  it('the facts of 1 Cover and 9 Labels and packing are the design\'s grid with UPPERCASE labels (no sentence-case list); "Edit on … ›" ends with the chevron; Front and Back show their count, 0 too', () => {
    const html = caseHtml('factory')
    const facts = html.match(/<dl[^>]*class="[^"]*fw-tpface-kv[^"]*"/g) ?? []
    expect(facts.length).toBe(2)
    for (const dl of facts) expect(dl).not.toContain('sentence')
    const edits = html.match(/<a\s[^>]*>(?:(?!<\/a>).)*Edit on(?:(?!<\/a>).)*<\/a>/gs) ?? []
    expect(edits.length).toBeGreaterThan(0)
    for (const link of edits) {
      expect(link).toContain('lucide-chevron-right')
      expect(link).not.toContain('lucide-arrow-right')
    }
    const heads = html.match(/<div class="fw-tpface-figh">(?:(?!<\/div>).)*<\/div>/gs) ?? []
    expect(heads.length).toBe(2)
    for (const head of heads) expect(head).toMatch(/<span class="fw-sec-n">\d+<\/span>/)
    expect(readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8')).not.toContain('<SectionCount count={pins.length} />')
  })
  it('the pills as the design\'s: Reader 30 high in the tab, Reader and Language 34 in the Make window, 44 and round on a phone; a tick\'s part name bold; the facts 170 px columns, two in a narrow room', () => {
    const css = readFileSync(join(SRC, 'techpack-face.css'), 'utf8')
    expect(css).toMatch(/\.fw-tpface-reader \.fw-tpface-pills \.nds-fchip \{ height: 30px; padding: 0 13px;/)
    expect(css).toMatch(/\.fw-tpface-win \.fw-tpface-pills \.nds-fchip \{ height: 34px; padding: 0 13px; border-radius: 17px;/)
    expect(css).toMatch(/\.fw-tpface-win \.fw-tpface-pills \.nds-fchip \{ height: 44px; border-radius: 22px; \}/)
    expect(css).toMatch(/\.fw-tpface-reader \.fw-tpface-pills \.nds-fchip \{ min-height: 44px; border-radius: 22px; \}/)
    expect(css).toMatch(/\.fw-tpface-tick-t b \{ font-weight: var\(--nds-font-weight-bold\); \}/)
    expect(css).toMatch(/\.fw-tpface-kv\.nds-kv \{ grid-template-columns: repeat\(auto-fit, minmax\(170px, 1fr\)\);/)
    expect(css).toMatch(/@container pt \(max-width: 653px\) \{\s*\.fw-tpface-kv\.nds-kv \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

// ---- owr-s4-14c (look round 2 TP-1 a–d, TP-4, TP-5, TP-16; prototype techpack.js:80, :94, :106-107, :119, :136, :151, q-tech.css:20-27) ----
describe('owr-s4-14c — the parts as the design draws them (look round 2)', () => {
  const factory = tabScreen.cases.find((item) => item.id === 'factory')!.model as { studio: unknown; tab: TechPackTabModel }
  const draw = (tab: typeof factory.tab) => render(tabScreen as DesignScreen<unknown>, { ...factory, tab }, 'en')
  const part = (html: string, n: number) => {
    const from = html.indexOf(`>${n} · `)
    const to = html.indexOf(`>${n + 1} · `)
    return html.slice(from, to < 0 ? undefined : to)
  }

  it('(a) 7 · How it is made: the Department column is the department\'s toned flag — icon + SHORT name — never a grey pill; a name no department has is a slate flag', () => {
    const route = part(draw(factory.tab), 7)
    expect(route).toContain('class="fw-dept-flag fw-dept-tone-orange"')
    expect(route).toContain('lucide-scissors')
    // "Cucitura" is the department's long name in the copy: the flag says its short name
    expect(route).toContain('<span class="fw-dept-flag-n">Cucito</span>')
    expect(route).toContain('class="fw-dept-flag fw-dept-tone-slate"')
    expect(route).not.toContain('nds-tag')
    const source = readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8')
    expect(source).not.toContain('<Tag tone="neutral">')
    expect(source).toContain('departmentByName(departments, name)')
  })

  it('TP-4: the customer\'s steps are the departments\' toned flags with an arrow between, never grey pills', () => {
    const customer = tabScreen.cases.find((item) => item.id === 'customer')!.model as typeof factory
    const steps = part(render(tabScreen as DesignScreen<unknown>, customer, 'en'), 7)
    expect(steps).toContain('class="fw-tpface-steps"')
    expect(steps).toContain('class="fw-dept-flag fw-dept-tone-cyan"')
    expect(steps).toContain('lucide-arrow-right')
    expect(steps).not.toContain('nds-tag')
  })

  it('(b) 9 · Labels and packing, CE label: the standard · the class · THE FACTORY · the product — never the label template\'s legal maker; one function with Compliance\'s "Made by"', () => {
    const labels = textOf(part(draw(factory.tab), 9))
    expect(labels).toContain('EN 17092-4:2020 · class A · Fabbrica Demo Uno · Giacca Touring Demo')
    expect(labels).not.toContain('Fabbrica Esempio S.r.l.')
    const maker = readFileSync(join(SRC, '..', 'maker.ts'), 'utf8')
    expect(maker).toContain('export function factoryNameOf(')
    expect(readFileSync(join(SRC, '..', 'record', 'StyleRecord.tsx'), 'utf8')).toContain('const factoryName = factoryNameOf(session, value?.companyId ?? companyId)')
    expect(readFileSync(join(SRC, 'TechPackTab.tsx'), 'utf8')).toContain('factoryName: factoryNameOf(session, style.companyId ?? session.company?.id ?? null)')
  })

  it('(c) 4 · Materials: "· CE part" after a material a certificate covers as a part; the unit as the Materials tab says it (m², not m2)', () => {
    const mats = textOf(part(draw(factory.tab), 4))
    expect(mats).toContain('Protezione spalla livello 2 · CE part')
    expect(mats).not.toContain('Fodera in rete traspirante · CE part')
    // owr-buildc-ce (pin moved): the mark is certificate coverage (the line's certifiedPart), no longer "a protector": the elbow
    // protector no certificate covers carries no mark
    expect(mats).toContain('Protezione gomito livello 1')
    expect(mats).not.toContain('Protezione gomito livello 1 · CE part')
    expect(mats).toMatch(/m²/)
    expect(mats).not.toMatch(/\bm2\b/)
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-techpack']?.['techpack.face.mats.cePart'], locale).toMatch(/\{name\} · /)
  })

  it('(d) 1 · Cover NAME: the product\'s name (the band\'s) for every reader — never the copy\'s text name of a language', () => {
    const copy = factory.tab.view!.status === 'ready' ? factory.tab.view!.value : null
    const renamed = { ...factory.tab, view: { status: 'ready' as const, value: { ...copy!, style: { ...copy!.style, name: 'Demo text name of the customer' } } } }
    const cover = textOf(part(draw(renamed as typeof factory.tab), 1))
    expect(cover).toContain('Giacca Touring Demo')
    expect(cover).not.toContain('Demo text name of the customer')
  })

  it('TP-16 phone: a table row = its head line, then two fields a line with the label before the value; a long text the whole line; the flag hugs its word; doors 40 px', () => {
    const css = readFileSync(join(SRC, 'techpack-face.css'), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'))
    expect(phone).toContain('.fw-tpface .nds-summary-table.stack-phone tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(phone).toContain('.fw-tpface .nds-summary-table.stack-phone td:first-child { grid-column: 1 / -1; }')
    expect(phone).toContain('.fw-tpface .nds-summary-table.stack-phone td:has(> .fw-tpface-w) { display: block; grid-column: 1 / -1; order: 2; }')
    expect(phone).toContain('.fw-tpface .nds-summary-table.stack-phone td:has(> .fw-dept-flag)::before { display: none; }')
    expect(phone).toContain('.fw-tpface .fw-tpface-c3 .nds-summary-table.stack-phone tr { grid-template-columns: repeat(3, minmax(0, 1fr)); }')
    expect(css).toContain('.fw-tpface .fw-pt-head-r.fw-pt-head-r .nds-btn, .fw-tpface .fw-tpface-miss .nds-btn { min-height: 40px; }')
    // the long texts carry the mark (What is done there, Who brings it, Colour reference, How to measure, Where, What it needs)
    expect(readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8').match(/className="fw-tpface-w"/g)?.length).toBe(6)
  })
})

// owr-s4-18 (A11; Owner 2026-11-30 "remove every Print the design does not draw"; prototype techpack.js:157, :162, :218 — "Make the tech
// pack PDF…" and "Download" on each PDF, never Print): the PDF window page stays (the Owner's answer: a scanned code must open something),
// its Print button goes. "Make new version" stays; the viewer's own Download saves the PDF. Moved from the window's "…, Print" note.
describe('owr-s4-18 — the PDF window draws no Print', () => {
  it('no Print button, no printer icon, no window.print — in it and en, with a PDF open and without; Make new version stays', () => {
    for (const id of ['workshop', 'customer', 'reader', 'none', 'scan-newer-version']) {
      const item = windowScreen.cases.find((entry) => entry.id === id)!
      for (const locale of LOCALES) {
        const html = render(windowScreen as DesignScreen<unknown>, item.model, locale)
        expect(html, `${id} ${locale}`).not.toContain('lucide-printer')
        expect(textOf(html), `${id} ${locale}`).not.toMatch(locale === 'en' ? /\bPrint\b/ : /\bStampa\b/)
      }
    }
    const workshop = render(windowScreen as DesignScreen<unknown>, windowScreen.cases.find((entry) => entry.id === 'workshop')!.model, 'en')
    expect(textOf(workshop)).toContain('Make new version')
    const view = readFileSync(join(SRC, 'window', 'view', 'TechPackWindowView.tsx'), 'utf8')
    expect(view).not.toContain('window.print')
    expect(view).not.toContain('Printer')
    expect(view).not.toContain('fw-tp-noprint')
  })

  it('the words and the CSS only the Print used are gone (it and en)', () => {
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['products-techpack'] ?? {}
      expect('techpack.window.print' in words, locale).toBe(false)
      expect('techpack.window.printHeld' in words, locale).toBe(false)
      expect(words['techpack.window.make'], locale).toBeTruthy()
    }
    const css = readFileSync(join(SRC, 'techpack.css'), 'utf8')
    expect(css).not.toContain('@media print')
    expect(css).not.toContain('.fw-tp-noprint')
  })
})

// ---- owr-s4-15b (look round 3 TP-5 a / b, C4; prototype techpack.js:79-80, :128) ----------------------------------------------------
describe('owr-s4-15b — part 11 and the cover read the ONE truth (look round 3)', () => {
  const factory = tabScreen.cases.find((item) => item.id === 'factory')!.model as { studio: unknown; tab: TechPackTabModel }
  const draw = (tab: typeof factory.tab) => render(tabScreen as DesignScreen<unknown>, { ...factory, tab }, 'en')
  const part = (html: string, n: number) => {
    const from = html.indexOf(`>${n} · `)
    const to = html.indexOf(`>${n + 1} · `)
    return html.slice(from, to < 0 ? undefined : to)
  }
  const line = (code: string, subject: string | null, at: string) => ({ code, subject, from: null, to: null, at, source: 'OFFICE' as const, by: 'Seed Owner' })

  it('TP-5 a: the Factory reader\'s part 11 draws the product history Versions › What changed reads — a released revision a line; never a PDF line', () => {
    const history = { status: 'ready' as const, value: { lines: [line('TECH_PACK_PDF', '1.0', '2026-11-12T10:00:00.000Z'), line('REVISION_RELEASED', '1', '2026-11-10T10:00:00.000Z')], people: [] } }
    const log = textOf(part(draw({ ...factory.tab, history } as TechPackTabModel), 11))
    expect(log).toContain('Version 1 released')
    expect(log).toContain('Seed Owner · 10/11')
    expect(log).not.toContain('1.0')
    // the history's short date, never the long "10/11/2026, 10:00"
    expect(log).not.toMatch(/10\/11\/2026/)
    const source = readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8')
    expect(source).toContain("historyRowsOf({ lines: history.value.lines.filter((line) => line.code !== 'TECH_PACK_PDF') })")
    expect(source).not.toContain('formatDateTime(line.releasedAt')
    expect(readFileSync(join(SRC, 'TechPackTab.tsx'), 'utf8')).toContain("useHistory({ api, styleId: style.id, enabled: can.view && reader === 'INTERNAL'")
  })

  it('TP-5 b / C4: the cover\'s Material is the copy\'s ONE main material (the sheet\'s, the gate\'s); none: "Not chosen yet"', () => {
    const cover = textOf(part(draw(factory.tab), 1))
    expect(cover).toContain('Pelle bovina pieno fiore 1,2 mm')
    const source = readFileSync(join(SRC, 'facts.ts'), 'utf8')
    expect(source).toContain("export const leathersOf = (view: Pick<TechPackView, 'style'>): string[] => [...(view.style.mainMaterial ?? [])]")
    expect(source).toContain('if (lacksLeather(style, leathersOf(view)))')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-techpack']?.['techpack.face.cover.notChosen'], locale).toBeTruthy()
    // the CE row as the sheet: the standard without its part and edition (design techpack.js:80 `${p.ce} · EN 17092`)
    expect(readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8')).toContain('standardWord(style.ppeStandard)')
  })
})

describe('owr-buildc-f12 — 10 · Compliance has P\'s four rows (walk W12); the count and the gap lines agree (walk W13)', () => {
  const factory = tabScreen.cases.find((item) => item.id === 'factory')!.model as { studio: unknown; tab: TechPackTabModel }
  const copy = demoTechPack({ language: 'en' })
  const style = demoStyle()
  const draw = (view: TechPackView, drawn: typeof style = style) => render(tabScreen as DesignScreen<unknown>, { ...factory, tab: { ...factory.tab, view: ready(view), facts: techFacts(view, drawn), style: drawn } }, 'en')
  const part = (html: string, n: number) => {
    const from = html.indexOf(`>${n} · `)
    const to = html.indexOf(`>${n + 1} · `)
    return textOf(html.slice(from, to < 0 ? undefined : to))
  }
  // owr-buildc-ce (pin moved): the states come from Compliance's certificateStates (the style's ACTIVE coverages), no longer from Panels
  // and protection's coverage-grid certificates.
  const certificates = (...states: string[]): TechPackView => ({ ...copy, compliance: { ...copy.compliance!, certificateStates: states } })

  it('W12: Protection class · CE certificate · CE label · Parts of the certificate, then the documents', () => {
    const text = part(draw(copy), 10)
    const order = ['Protection class (EN 17092-4:2020)', 'Class A', 'CE certificate', 'In order', 'CE label', 'Ready', 'Parts of the certificate', 'Protezione spalla livello 2', ' · IT']
    const at = order.map((words) => text.indexOf(words))
    expect(at.every((index) => index >= 0), JSON.stringify(order.filter((_, i) => at[i]! < 0))).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    // P's "Check it again: a part of the certificate changed" is never said (the server has no such fact)
    expect(text).not.toContain('Check it again')
  })

  it('W12: without a class the certificate and the label wait for it (P\'s words); no material marked says so', () => {
    const text = part(draw({ ...copy, compliance: { ...copy.compliance!, certifiedParts: [] } }, { ...style, ppeClass: null }), 10)
    expect(text).toContain('Not chosen yet')
    expect(text.split('Waits for the class').length - 1).toBeGreaterThanOrEqual(2)
    expect(text).not.toContain('In order')
    expect(text).not.toContain('Ready')
    expect(text).toContain('No material is marked')
  })

  it('W12 + owr-buildc-ce (point 1): the CE certificate from Compliance\'s certificate states — In order, the best other state, none; made to measure too; left out only without Compliance', () => {
    expect(ceCertificateOf(copy, { ppeClass: null })).toBe('WAITS')
    expect(ceCertificateOf(copy, style)).toBe('IN_ORDER')
    expect(ceCertificateOf(certificates('DRAFT', 'VALID'), style)).toBe('IN_ORDER')
    expect(ceCertificateOf(certificates('DRAFT', 'SUSPENDED', 'WITHDRAWN'), style)).toBe('SUSPENDED')
    expect(ceCertificateOf(certificates('WITHDRAWN', 'EXPIRED'), style)).toBe('EXPIRED')
    expect(ceCertificateOf(certificates('DRAFT', 'WITHDRAWN'), style)).toBe('WITHDRAWN')
    expect(ceCertificateOf(certificates('DRAFT'), style)).toBe('DRAFT')
    // no certificate on the style's coverages: truly none
    expect(ceCertificateOf(certificates(), style)).toBe('NONE')
    // owr-buildc-ce (pin moved): made to measure (no size) or no colourway is no longer "not known" — the states are the style's own
    // coverages (any colourway or size), so the row is never left out while Compliance is in the copy
    const noSize = (view: TechPackView): TechPackView => ({ ...view, style: { ...view.style, sizes: [] } })
    const noColourway = (view: TechPackView): TechPackView => ({ ...view, colourways: [] })
    const noProtection: TechPackView = { ...copy, protection: null }
    expect(ceCertificateOf(noSize(certificates()), style)).toBe('NONE')
    expect(ceCertificateOf(noSize(certificates('VALID')), style)).toBe('IN_ORDER')
    expect(ceCertificateOf(noColourway(certificates()), style)).toBe('NONE')
    expect(ceCertificateOf(noColourway(certificates('EXPIRED')), style)).toBe('EXPIRED')
    // owr-buildc-ce (pin moved): Panels and protection is not what it reads any more — no protection, the same answer
    expect(ceCertificateOf(noProtection, style)).toBe('IN_ORDER')
    // only Compliance not in the copy leaves the row out
    expect(ceCertificateOf({ ...copy, compliance: null }, style)).toBeNull()
    // the words: P's, and the products catalogue's states (the Compliance tab's)
    expect(part(draw(certificates()), 10)).toContain('No certificate yet')
    expect(part(draw(certificates('SUSPENDED')), 10)).toContain('Suspended')
    // owr-buildc-ce (pin moved): a made-to-measure product draws its CE certificate row (it was left out)
    const mtm = { ...style, sizes: [], baseSize: null, mtmAllowed: true }
    const made = part(draw({ ...certificates('VALID'), style: { ...copy.style, sizes: [] } }, mtm), 10)
    expect(made).toContain('CE certificate')
    expect(made).toContain('In order')
    expect(made).toContain('CE label')
    expect(part(draw({ ...certificates(), style: { ...copy.style, sizes: [] } }, mtm), 10)).toContain('No certificate yet')
    for (const locale of LOCALES) for (const state of ['SUSPENDED', 'EXPIRED', 'WITHDRAWN', 'DRAFT']) expect(CATALOGUE[locale]['products']?.[`certStatus.${state}`], `${locale} ${state}`).toBeTruthy()
  })

  it('W13: a colourway that names no colour and a missing size table are "Missing:" lines to their tabs; "Complete: n of 11" counts them', () => {
    const base = techFacts(copy, style)
    const bare = { ...copy, colourways: [{ ...copy.colourways![0]!, colour: null, colours: copy.colourways![0]!.colours.map((entry) => ({ ...entry, used: false })) }] }
    expect(namesColour(copy.colourways![0]!)).toBe(true)
    expect(namesColour(bare.colourways[0]!)).toBe(false)
    const noColour = techFacts(bare, style)
    expect(noColour.parts.find((entry) => entry.section === 'COLOURWAYS')!.miss).toEqual([{ words: { key: 'techpack.face.gap.noColour' }, go: { tab: 'overview' } }])
    const noTable = techFacts({ ...copy, sizeSpec: null }, style)
    expect(noTable.parts.find((entry) => entry.section === 'SIZE_SPEC')!.miss).toEqual([{ words: { key: 'techpack.face.gap.noSizeTable' }, go: { tab: 'sizes' } }])
    const mtm = techFacts({ ...copy, sizeSpec: null }, { ...style, sizes: [], baseSize: null, mtmAllowed: true })
    expect(mtm.parts.find((entry) => entry.section === 'SIZE_SPEC')!.miss).toEqual([{ words: { key: 'techpack.face.gap.noSizeTable' }, go: { tab: 'sizes' } }])
    // the demo copy names its colours and has its table: no such gap
    expect(base.parts.filter((entry) => entry.section === 'COLOURWAYS' || entry.section === 'SIZE_SPEC').flatMap((entry) => entry.miss)).toEqual([])
    const both = techFacts({ ...bare, sizeSpec: null }, style)
    expect(both.done).toBe(base.done - 2)
    expect(both.gaps.length).toBe(base.gaps.length + 2)
    expect(both.done).toBe(both.total - both.parts.filter((entry) => entry.miss.length > 0).length)
  })

  it('W13: the two quiet sentences became the gap lines — "Missing: No colour is named", "Missing: The size table is empty"', () => {
    const bare = { ...copy, colourways: [{ ...copy.colourways![0]!, colour: null, colours: copy.colourways![0]!.colours.map((entry) => ({ ...entry, used: false })) }], sizeSpec: null }
    const html = draw(bare)
    expect(part(html, 5)).toContain('Missing: No colour is named')
    expect(part(html, 5)).not.toContain('No colour is named yet.')
    expect(part(html, 6)).toContain('Missing: The size table is empty')
    expect(part(html, 6)).not.toContain('No size table yet')
    // owr-buildc-f12 (pin moved; W13): the quiet "No size table yet." has no reader any more: dropped (en and it)
    for (const locale of LOCALES) expect('techpack.face.sizes.noSpec' in (CATALOGUE[locale]['products-techpack'] ?? {}), locale).toBe(false)
    expect(CATALOGUE.en['products-techpack']?.['techpack.face.gap.noColour']).toBe('No colour is named')
    expect(CATALOGUE.en['products-techpack']?.['techpack.face.comp.certificateOk']).toBe('In order')
    expect(CATALOGUE.en['products-techpack']?.['techpack.face.comp.waits']).toBe('Waits for the class')
    expect(CATALOGUE.en['products-techpack']?.['techpack.face.comp.noParts']).toBe('No material is marked')
  })
})

describe('owr-buildc-ce — ONE "CE part" mark = certificate coverage (the lead\'s point 4)', () => {
  const factory = tabScreen.cases.find((item) => item.id === 'factory')!.model as { studio: unknown; tab: TechPackTabModel }
  const copy = demoTechPack({ language: 'en' })
  const style = demoStyle()
  const draw = (view: TechPackView) => render(tabScreen as DesignScreen<unknown>, { ...factory, tab: { ...factory.tab, view: ready(view), facts: techFacts(view, style), style } }, 'en')
  const materials = (html: string) => textOf(html.slice(html.indexOf('>4 · '), html.indexOf('>5 · ')))
  const flagged = (codes: readonly string[]): TechPackView => ({
    ...copy,
    bom: { ...copy.bom!, sections: copy.bom!.sections.map((section) => ({ ...section, lines: section.lines.map((line) => ({ ...line, certifiedPart: codes.includes(line.material.code) })) })) },
  })

  it('4 · Materials marks exactly the lines the server flags: a covered lining gets "· CE part", an uncovered protector none', () => {
    const mats = materials(draw(flagged(['FOD-DEMO-03'])))
    expect(mats).toContain('Fodera in rete traspirante · CE part')
    expect(mats).not.toContain('Protezione spalla livello 2 · CE part')
    expect(mats).not.toContain('Protezione gomito livello 1 · CE part')
    expect(materials(draw(flagged([])))).not.toContain('· CE part')
  })

  it('the Materials part reads the flag (isCertifiedPart), never the old broad rule; "Parts of the certificate" names the same covered material', () => {
    const source = readFileSync(join(SRC, 'view', 'Parts.tsx'), 'utf8')
    expect(source).toContain('isCertifiedPart(line)')
    expect(source).not.toContain('isCeLine')
    expect(source).not.toContain('restsOnCertificate')
    const shoulder = copy.bom!.sections.flatMap((section) => section.lines).find((line) => line.material.code === 'DEMO-PRO-S2')!
    expect(shoulder.certifiedPart).toBe(true)
    expect(copy.compliance!.certifiedParts).toEqual([shoulder.material.name])
  })
})
