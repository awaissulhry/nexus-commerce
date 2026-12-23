import { createElement } from 'react'
import type { LooksPage, LookView, LookWithDesign, PaperBasics } from '@nexus/factory-domain/documents/look/contracts'
import { readyDesign, readyOf, type PaperDesign, type ReadyLook } from '@nexus/factory-domain/documents/look/design'
import { PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import type { CompanyLegal } from '@nexus/factory-domain/documents/model'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { at, COMPANIES, inShell } from '../../shared/fixtures'
import type { CompanyChoice } from '../branding/model'
import type { LooksModel } from './model'
import { LooksView } from './view/LooksView'

/**
 * How papers look (Documents & numbering, first tab) with made-up data of the Demo company: its looks, one customer's own, a draft,
 * the company before it has a logo or its tax number, a person who only reads. The designer's cases take the same company.
 */
const [demo] = COMPANIES as [(typeof COMPANIES)[number]]
export const TODAY = '2026-12-22'
export const lookId = (n: number): string => `0190f0e2-7c40-7000-8000-${String(n).padStart(12, '0')}`
const OTTO = { id: '0190f0e2-1111-7000-8000-000000000041', name: 'Otto Owner' }
const FIONA = { id: '0190f0e2-1111-7000-8000-000000000042', name: 'Fiona Finance' }
export const RACING = { id: '0190f0e2-5555-7000-8000-000000000001', name: 'Seed Racing' }
export const LOGO_FILE = lookId(901)

/** A made-up mark as an inline picture. */
export const LOGO = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="210" height="60" viewBox="0 0 210 60"><path d="M8 6h30l12 14v26L38 58H8L0 46V20z" fill="#134da3"/><path d="M34 21c-3-4-17-5-17 3 0 9 17 5 17 13 0 8-15 7-19 2" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><text x="60" y="29" font-family="Arial, sans-serif" font-weight="800" font-size="23" fill="#111a26">SEED</text><text x="60" y="50" font-family="Arial, sans-serif" font-size="17" letter-spacing="2" fill="#48505b">FACTORY</text></svg>')}`

export const LEGAL: CompanyLegal = {
  legalName: 'Seed Factory A S.r.l.',
  tradeName: null,
  address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' },
  country: 'IT',
  vatNumber: 'IT12345670009',
  fiscalCode: '12345670009',
  reaOffice: 'MI',
  reaNumber: '0000001',
  shareCapital: '10000.00',
  currency: 'EUR',
  documentFooter: 'Write to us: office@seed.example.com',
}

export const basics = (over: Partial<PaperBasics> = {}): PaperBasics => ({
  companyId: demo.id,
  companyName: 'Seed Factory A',
  legal: { ...LEGAL },
  missing: [],
  inItaly: true,
  logoFileId: LOGO_FILE,
  logoDarkFileId: null,
  colour: '#134da3',
  footWords: LEGAL.documentFooter ?? null,
  companyVersion: 4,
  ...over,
})

export function look(n: number, over: Partial<LookWithDesign> & { ready?: ReadyLook | null; design?: PaperDesign } = {}): LookWithDesign {
  const design = over.design ?? readyDesign(over.ready ?? 'CLEAR')
  const papers: Paper[] = [...(over.papers ?? PAPERS)]
  return { id: lookId(n), companyId: demo.id, scope: 'EVERYBODY', party: null, revision: n, ready: readyOf(design), papers, dresses: papers, usedAt: at(12, 9), usedBy: OTTO, endedAt: null, invoices: 0, updatedAt: at(12, 9), version: 2, ...over, design }
}
const { design: _design, ...draftFive } = look(5, { usedAt: null, usedBy: null, papers: [], dresses: [], updatedAt: at(22, 10) })
const DRAFT: LookView = draftFive

const page = (over: Partial<LooksPage> = {}): LooksPage => ({ basics: basics(), inUse: [], drafts: [], asBefore: [...PAPERS], ready: { CLEAR: readyDesign('CLEAR'), BAND: readyDesign('BAND'), LETTER: readyDesign('LETTER') }, issuedInvoices: 46, may: { manage: true, branding: true, foot: true }, ...over })
const CLEAR_IN_USE = page({ inUse: [look(4), look(2, { scope: 'CUSTOMER', party: RACING, design: { ...readyDesign('CLEAR'), letters: 'BOOK' }, papers: ['INVOICE', 'CREDIT_NOTE'], usedAt: at(18, 9), usedBy: FIONA })], asBefore: [] })

const companies: CompanyChoice[] = COMPANIES.map((company) => ({ id: company.id, name: company.legalName, status: company.status, legalReady: true }))
/** A real invoice as the API sends what its paper says: made up here. */
export const DOCUMENT = JSON.parse(JSON.stringify({ ...lookSample('INVOICE', 'en', LEGAL, TODAY, false), company: undefined })) as Record<string, unknown>

const base = (over: Partial<LooksModel> = {}): LooksModel => ({
  prefix: '/w/DEMO',
  companies: companies.slice(0, 1),
  companyId: demo.id,
  read: { status: 'ready', page: CLEAR_IN_USE },
  shown: { document: DOCUMENT, language: 'en', name: { number: 'INV-0046', party: RACING.name } },
  bank: { status: 'ready', details: { companyId: demo.id, bank: { accountHolder: LEGAL.legalName, iban: 'IT00X0000000000000000000000', bic: null, bankName: 'Banca Finta' }, version: 3, updatedAt: at(1, 9) } },
  mayBank: true,
  fresh: { [LOGO_FILE]: LOGO },
  busy: null,
  logoProblem: null,
  problem: null,
  dialog: null,
  today: TODAY,
  ...over,
})
const ready = (over: Partial<LooksPage>, more: Partial<LooksModel> = {}): LooksModel => base({ read: { status: 'ready', page: page(over) }, ...more })
const MADE_UP: LooksModel['shown'] = { document: null, language: 'it', name: null }

function LooksDesign({ model }: { model: LooksModel }) {
  return inShell('/admin/documents', createElement(LooksView, { model }))
}

export const designScreen = defineDesignScreen<LooksModel>({
  screen: 'SCR-014-looks',
  title: 'How papers look',
  view: LooksDesign,
  holdsPage: true,
  cases: [
    { id: 'in-use', label: 'A look in use for everybody, one customer with their own', model: base() },
    { id: 'own-in-use', label: 'A look of one’s own in use for everybody, two versions begun', model: ready({ inUse: [look(6, { design: { ...readyDesign('BAND'), colour: '#0b6e69', letters: 'BOOK' } })], drafts: [DRAFT, { ...DRAFT, id: lookId(7), revision: 7 }], asBefore: [] }) },
    { id: 'own-on-some', label: 'A look of one’s own on the quotes, a ready one on the rest', model: ready({ inUse: [look(6, { design: { ...readyDesign('BAND'), letters: 'BOOK' }, papers: ['QUOTE'] }), look(4, { papers: PAPERS.filter((paper) => paper !== 'QUOTE') })], asBefore: [] }) },
    { id: 'as-before', label: 'Nothing in use yet: every paper as before', model: ready({}) },
    { id: 'draft', label: 'A version begun and not in use; some papers as before', model: ready({ inUse: [look(4, { papers: ['INVOICE', 'CREDIT_NOTE'] })], drafts: [DRAFT], asBefore: PAPERS.filter((paper) => paper !== 'INVOICE' && paper !== 'CREDIT_NOTE') }) },
    { id: 'no-logo', label: 'Before there is a logo, a bank account and a complete company', model: ready({ basics: basics({ logoFileId: null, missing: ['company/address', 'company/vatNumber'], legal: { ...LEGAL, address: null, vatNumber: null } }) }, { shown: MADE_UP, bank: { status: 'ready', details: { companyId: demo.id, bank: null, version: 1, updatedAt: at(1, 9) } } }) },
    { id: 'own-colour', label: 'The look in use has a colour of its own', model: ready({ inUse: [look(4, { design: { ...readyDesign('BAND'), colour: '#0b6e69' } })], asBefore: [] }) },
    { id: 'abroad', label: 'A company in another country: no e-invoice note', model: ready({ basics: basics({ inItaly: false, legal: { ...LEGAL, country: 'PK', address: { line1: '1 Example Road', postalCode: '51310', city: 'Sialkot', province: null, country: 'PK' }, reaNumber: null, reaOffice: null } }) }, { shown: MADE_UP }) },
    { id: 'customer', label: 'Own look for one customer: which one', model: base({ dialog: { kind: 'customer', customers: [RACING, { id: '0190f0e2-5555-7000-8000-000000000002', name: 'Seed Riders' }], problem: null } }) },
    { id: 'versions', label: 'The versions, and what the law wants', model: base({ dialog: { kind: 'versions', partyId: null, party: null, problem: null, looks: [look(5, { usedAt: at(22, 10) }), look(4, { ready: 'BAND', dresses: [], endedAt: at(22, 10), invoices: 31 }), look(3, { ready: 'LETTER', dresses: [], usedAt: at(1, 9), endedAt: at(12, 9), invoices: 15 })] } }) },
    { id: 'bank', label: 'The bank account', model: base({ dialog: { kind: 'bank', problem: null } }) },
    { id: 'bank-refused', label: 'The bank account the API refuses', model: base({ dialog: { kind: 'bank', problem: 'problem.invalid' } }) },
    { id: 'picture-refused', label: 'A file that is no picture', model: base({ logoProblem: 'picture.type' }) },
    { id: 'read-only', label: 'Read only: no act, the account hidden', model: ready({ inUse: CLEAR_IN_USE.inUse, asBefore: [], may: { manage: false, branding: false, foot: false } }, { bank: { status: 'hidden' }, mayBank: false }) },
    { id: 'step-up', label: 'A new logo asks a fresh code', model: base({ busy: 'logo', stepUp: { open: true, busy: false, sentence: 'stepUp.sentence.default', problem: null } }) },
    { id: 'refused', label: 'Something changed it first', model: base({ problem: 'problem.conflict' }) },
    { id: 'two-companies', label: 'Two companies: which one', model: base({ companies }) },
    { id: 'loading', label: 'Reading the looks', model: base({ read: { status: 'loading' } }) },
    { id: 'failed', label: 'The looks could not be read', model: base({ read: { status: 'failed', problem: 'problem.unavailable' } }) },
  ],
})
