import { createElement } from 'react'
import { defaultSections } from '@nexus/factory-domain/product/techpack/rules'
import type { Department } from '../../../../lib/department/model'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { CAN, demoStyle, recordModel, REV, STYLE_ID, styleThread } from '../demo/fixtures'
import { tabsFor } from '../model'
import { PICTURES } from '../record/gallery/fixtures'
import type { StyleRecordViewModel } from '../record/record-model'
import { StyleRecordView } from '../record/view/StyleRecordView'
import { DEMO_PDFS, demoTechPack, NOT_ALLOWED_VIEWER } from './demo/fixtures'
import { lastPdfOf, nextLabelOf, techFacts } from './facts'
import { failed, ready, reading, techPackCan, type MakeDraft, type TechPackAudience } from './model'
import type { MakeDialogModel } from './view/MakePdfDialog'
import { TechPackTabView, type TechPackTabModel } from './view/TechPackTabView'

/**
 * SCR-305 — Style › Tech pack, EXACTLY round 38 (owr-s4-7; prototype techpack.js), inside the Style studio, made-up data only
 * (demo/fixtures.ts: DEMO-JKT-01 revision 3 in draft, two pins on the front and one on the back, a complete logo row and one with gaps,
 * three PDFs). Each reader's copy is made by factory-domain's own rule (what a reader never gets is absent); no reader gets a price or a
 * cost. The three windows (Pins…, Logos…, Make the tech pack PDF), the designer, an archived product, every state.
 */

interface Case {
  studio: StyleRecordViewModel
  tab: TechPackTabModel
}

const OWNER = ['product.bom.view', 'product.techpacks.make', 'product.routing.view', 'compliance.certificates.view', 'product.styles.manage', 'product.drafts.edit']
const DESIGNER = ['product.bom.view', 'product.drafts.edit']
const VIEWER = ['product.bom.view']

const studio = (overrides: Partial<StyleRecordViewModel> = {}) => recordModel('owner', { tab: 'techpack', ...overrides })

/**
 * owr-s4-14c (TP-1 a): the factory's departments as the copy names them (its language: the demo copy's step departments "Taglio",
 * "Cucitura"; "Esterna" — a step done outside — names none), each with its tone, icon and short name. Made up.
 */
export const DEMO_DEPARTMENTS: readonly Department[] = [
  { no: 2, tone: 'orange', icon: 'scissors', name: 'Taglio', shortName: 'Taglio', id: 'dept-demo-2' },
  { no: 4, tone: 'cyan', icon: 'shirt', name: 'Cucitura', shortName: 'Cucito', id: 'dept-demo-4' },
]
/** owr-s4-14c (TP-1 b): the factory that makes the demo product (the CE label's maker; made up). */
export const DEMO_FACTORY = 'Fabbrica Demo Uno'

function tab(permissions: readonly string[], reader: TechPackAudience = 'INTERNAL', overrides: Partial<TechPackTabModel> = {}): TechPackTabModel {
  const can = techPackCan(permissions)
  const style = overrides.style ?? demoStyle()
  const view = demoTechPack({ audience: reader, language: 'en' })
  return {
    prefix: '/w/DEMO',
    styleId: STYLE_ID,
    styleCode: 'DEMO-JKT-01',
    styleName: style.name,
    archived: style.status === 'ARCHIVED',
    revision: { id: REV.r3, revision: 3, status: 'DRAFT' },
    can,
    tabs: tabsFor(CAN.owner),
    reader,
    view: ready(view),
    facts: techFacts(view, style),
    style,
    pdfs: ready(DEMO_PDFS),
    lastPdf: lastPdfOf(DEMO_PDFS.pdfs, reader),
    changes: DEMO_PDFS.changes.find((entry) => entry.audience === reader && entry.count > 0) ?? null,
    pictures: PICTURES,
    online: true,
    make: null,
    logos: null,
    pins: null,
    departments: DEMO_DEPARTMENTS,
    factoryName: DEMO_FACTORY,
    ...overrides,
  }
}

function make(draft: Partial<MakeDraft> = {}, overrides: Partial<MakeDialogModel> = {}): MakeDialogModel {
  const audience = draft.audience ?? 'INTERNAL'
  const facts = techFacts(demoTechPack({ audience }), demoStyle())
  return {
    styleCode: 'DEMO-JKT-01',
    styleName: 'Giacca Touring Demo',
    revision: { revision: 3, status: 'DRAFT' },
    nextLabel: nextLabelOf(DEMO_PDFS.pdfs, { id: REV.r3, revision: 3 }),
    complete: { done: facts.done, total: facts.total, gaps: facts.gaps.length },
    archived: false,
    draft: { audience, language: 'en', sections: defaultSections(audience), ...draft },
    busy: false,
    problem: null,
    ...overrides,
  }
}

const View = ({ model }: { model: Case }) => createElement(StyleRecordView, { model: model.studio, thread: styleThread(model.studio), techPack: createElement(TechPackTabView, { model: model.tab }) })

const owner = tab(OWNER)
const logosOpen = { read: ready({ rows: [], out: [], places: [], mayEdit: true, held: null }), busy: false, said: null }

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-305',
  title: 'Style › Tech pack',
  view: View,
  cases: [
    { id: 'factory', label: 'Reader Factory (the owner)', model: { studio: studio(), tab: owner }, note: 'TP-1/TP-2/TP-5: the answer line, Reader, ONE filled Make, the cut line, "1 change since PDF 3.2", the gaps (a logo without place and size), PDFs made, the 11 parts. No price, no cost.' },
    { id: 'workshop', label: 'Reader Workshop', model: { studio: studio(), tab: tab(OWNER, 'SUBCONTRACTOR') }, note: 'TP-3: no minutes, no supplier, no person; the cover says the customer by its code.' },
    { id: 'customer', label: 'Reader Customer', model: { studio: studio(), tab: tab(OWNER, 'BRAND') }, note: 'TP-4: no Code on the cover; How it is made = the names of the steps with arrows.' },
    { id: 'designer', label: 'The designer', model: { studio: recordModel('designer', { tab: 'techpack' }), tab: tab(DESIGNER, 'INTERNAL', { tabs: tabsFor(CAN.designer) }) }, note: 'TP-12: the lock line instead of Make; Pins… and Logos… there; a part her rights hold says "Not in your access."' },
    { id: 'viewer', label: 'A role without routing and certificates', model: { studio: recordModel('owner', { tab: 'techpack', can: { ...CAN.viewer, complianceView: false, complianceTab: false, routingView: false } }), tab: tab(VIEWER, 'INTERNAL', { view: ready(demoTechPack({ language: 'en', notAllowed: NOT_ALLOWED_VIEWER })), facts: techFacts(demoTechPack({ language: 'en', notAllowed: NOT_ALLOWED_VIEWER }), demoStyle()), tabs: tabsFor({ ...CAN.viewer, complianceView: false, routingView: false }) }) }, note: 'How it is made, Panels and protection, Compliance: "Not in your access."' },
    { id: 'archived', label: 'An archived product', model: { studio: studio({ style: { status: 'ready', value: demoStyle({ status: 'ARCHIVED' }) } }), tab: tab(OWNER, 'INTERNAL', { style: demoStyle({ status: 'ARCHIVED' }), archived: true }) }, note: 'TP-14: the archived lock line; no Make, no Pins…, no Logos….' },
    { id: 'no-pdf', label: 'No PDF yet', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { pdfs: ready({ pdfs: [], changes: [] }), lastPdf: null, changes: null }) }, note: '"PDFs made": "No PDF yet."; the cover says "No PDF yet".' },
    { id: 'make', label: 'Make the tech pack PDF', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { make: make() }) }, note: 'TP-9: "… it will be version 3.3"; Reader, Language (Urdu drawn, off), Parts 11 of 11 two a row, the gaps, the scan line; Cancel · Make the PDF.' },
    { id: 'make-workshop', label: 'Make: Workshop, Italian', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { make: make({ audience: 'SUBCONTRACTOR', language: 'it' }) }) }, note: 'Each tick says what a workshop loses; "In Italian: the headings …".' },
    { id: 'make-none', label: 'Make: no part ticked', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { make: make({ sections: [] }, { problem: 'techpack.face.pdf.noPart' }) }) }, note: 'TP-11: "Tick one part at least. A PDF with no part is not made."' },
    { id: 'make-busy', label: 'Make: being made', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { make: make({}, { busy: true }) }) } },
    { id: 'logos', label: 'Logos and artwork (window)', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { logos: { ...logosOpen, read: ready({ rows: (demoTechPack().artwork ?? []).map((row, index) => ({ ...row, id: `0190f0e2-7408-7000-8000-00000000000${index + 1}`, version: 1 })), out: [{ id: '0190f0e2-7408-7000-8000-000000000009', version: 2, name: 'Old sponsor' }], places: [{ key: 'chestL', words: 'Left chest', view: 'FRONT' }, { key: 'backT', words: 'Back, top', view: 'BACK' }], mayEdit: true, held: null }) } }) }, note: 'TP-8: two small pictures with letters; Logo A complete, Logo B "Not complete"; Add a logo; Taken out, and kept; Close.' },
    { id: 'pins', label: 'Pins on the picture (window)', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { pins: { pictureId: PICTURES[0]!.id, busy: false } }) }, note: 'TP-6: the gallery\'s ONE editor (Front · Back, the hint, the words, Taken out and kept, Close).' },
    { id: 'loading', label: 'Reading', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { view: reading(), facts: null, pdfs: reading() }) } },
    { id: 'error', label: 'The copy could not be read', model: { studio: studio(), tab: tab(OWNER, 'INTERNAL', { view: failed('techpack.problem.read.unavailable'), facts: null, pdfs: failed('techpack.problem.read.unavailable') }) } },
  ],
})
