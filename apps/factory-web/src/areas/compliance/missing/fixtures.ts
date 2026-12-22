import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { PAPER_TABS } from '../_tabs/PaperTabs'
import type { Missing, Paper, Product } from './api'
import { MissingView } from './MissingView'
import { openWindow } from './certificate'
import type { MissingModel } from './model'

/** Certificates & papers › Missing with made-up products: every paper and state, for who adds them and for who asks. */

const QUINN = { id: 'u-1', name: 'Quinn Quality' }
const paper = (over: Partial<Paper> & Pick<Paper, 'paper'>): Paper => ({ stops: ['SHIPPING'], endsBefore: false, urgency: 'SOON', languages: [], made: null, who: [QUINN], asked: null, acts: ['MAKE', 'ADD_SIGNED'], ...over })
const product = (id: string, name: string, code: string, papers: readonly Paper[], over: Partial<Product> = {}): Product => ({
  style: { id, code, name, companyId: 'c-1' },
  revision: { id: `rev-${id}`, revision: 1 },
  day: '2026-12-30',
  orders: [{ id: 'o-1', number: 'SO-0105', day: '2026-12-30' }, { id: 'o-2', number: 'SO-0109', day: '2027-01-12' }],
  ordersCount: 2,
  workOrdersCount: 1,
  papers: [...papers],
  ...over,
})

export const JACKET = product('jacket', 'Seed Track Jacket', 'SEED-JKT-02', [
  paper({ paper: 'DECLARATION_OF_CONFORMITY', languages: ['it', 'de'] }),
  paper({ paper: 'USER_INFORMATION', languages: ['de'], acts: ['ADD_SIGNED'] }),
])
export const GLOVES = product('gloves', 'Seed Short Gloves', 'SEED-GLV-01', [paper({ paper: 'CERTIFICATE', stops: ['PRODUCTION', 'LABELS', 'SHIPPING'], urgency: 'NOW', acts: ['ADD'] }), paper({ paper: 'LABEL_TEMPLATE', stops: ['PRODUCTION', 'LABELS'], urgency: 'NOW', acts: ['ADD'] })], { day: '2026-12-22' })
export const SUIT = product('suit', 'Seed Race Suit', 'SEED-SUT-04', [
  paper({ paper: 'CERTIFICATE', stops: ['PRODUCTION', 'LABELS', 'SHIPPING'], urgency: 'LATER', endsBefore: true, acts: ['ADD'] }),
  paper({ paper: 'DECLARATION_OF_CONFORMITY', urgency: 'LATER', languages: ['it'], made: { documentId: 'd-1', language: 'it', at: '2026-12-21T09:00:00.000Z' }, acts: ['ADD_SIGNED'] }),
], { day: '2027-03-01', orders: [], ordersCount: 1 })

const missing = (products: readonly Product[], over: Partial<Missing> = {}): Missing => ({ today: '2026-12-22', products: [...products], complete: 12, more: false, ...over })
const model = (over: Partial<MissingModel> = {}): MissingModel => ({ all: missing([GLOVES, JACKET, SUIT]), problem: null, prefix: '/w/SEED%20A', tabs: PAPER_TABS, busy: null, dialog: null, certificate: null, dialogBusy: false, dialogProblem: null, ...over })
const asker = (one: Product, askedToo = false): Product => ({ ...one, papers: one.papers.map((each, index) => ({ ...each, acts: ['ASK'], asked: askedToo && index === 0 ? { taskId: 't-1', who: QUINN.name, at: '2026-12-22T08:30:00.000Z' } : null })) })

const Still = ({ model: still }: { readonly model: MissingModel }) => createElement(MissingView, { model: still, onAction: () => undefined })

export const designScreen = defineDesignScreen<MissingModel>({
  screen: 'SCR-050-missing',
  title: 'Certificates & papers: missing',
  view: Still,
  cases: [
    { id: 'all', label: 'Who adds the papers', model: model() },
    { id: 'asks', label: 'Who asks: Ask Quinn…, one is asked already', model: model({ all: missing([asker(GLOVES, true), asker(JACKET)]), tabs: ['missing', 'certificates', 'declarations', 'labels'] }) },
    { id: 'nobody', label: 'Nobody may add it yet', model: model({ all: missing([{ ...GLOVES, papers: GLOVES.papers.map((each) => ({ ...each, who: [], acts: [] })) }]) }) },
    { id: 'window-certificate', label: 'A certificate from its paper to the register', model: model({ certificate: openWindow(SUIT, 'c', { style: null, bodies: [{ id: 'b1', number: '0302', name: 'Seed Test House', country: 'IT' } as never], register: [] }) }) },
    { id: 'window-certificate-stopped', label: 'It stopped half way', model: model({ certificate: openWindow(SUIT, 'c', { style: null, bodies: [], register: [] }), dialogProblem: 'certificate.stopped' }) },
    { id: 'empty', label: 'Every paper is here', model: model({ all: missing([]) }) },
    { id: 'reading', label: 'Reading', model: model({ all: null }) },
    { id: 'failed', label: 'Could not be read', model: model({ all: null, problem: 'problem.read' }) },
    { id: 'window-1', label: 'Window: the signed paper', model: model({ dialog: { product: JACKET, paper: JACKET.papers[0]!, language: 'it', file: null } }) },
  ],
})
