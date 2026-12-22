import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { InvoicePaper } from '../api'
import { DOCUMENT, lookId, RACING } from '../fixtures'
import { InvoicePaperView, type InvoicePaperModel } from './view/InvoicePaperView'

/** The paper of a draft invoice, on its page, with made-up data. */
const PAPER: InvoicePaper = {
  invoiceId: lookId(802),
  version: 3,
  number: null,
  draft: true,
  party: RACING,
  paper: 'INVOICE',
  language: 'en',
  lookId: null,
  look: { id: lookId(4), revision: 4, ready: 'CLEAR', own: false },
  ownColumns: [],
  lineNames: ['Race suit 1, kangaroo · 52', 'Race gloves 1, kangaroo · 10'],
  lineKeys: ['RS1-52|52|Race suit', 'GL1-10|10|Race gloves'],
  paperWords: {},
  document: DOCUMENT,
  mayChange: true,
}
const base = (paper: Partial<InvoicePaper> = {}, over: Partial<InvoicePaperModel> = {}): InvoicePaperModel => ({ paper: { ...PAPER, ...paper }, words: paper.paperWords ?? {}, busy: null, problem: null, saved: 'saved', ...over })
const RIDER = { ownColumns: [{ key: 'own:c1', label: { it: 'Pilota', en: 'Rider' } }], paperWords: { 'own:c1': { [PAPER.lineKeys[0]!]: 'No. 27' } } }

export const designScreen = defineDesignScreen<InvoicePaperModel>({
  screen: 'SCR-081-paper',
  title: 'The paper of a draft invoice',
  view: ({ model }: { model: InvoicePaperModel }) => createElement(InvoicePaperView, { model }),
  part: true,
  cases: [
    { id: 'look', label: 'The look everybody has', model: base() },
    { id: 'before', label: 'No look is in use', model: base({ look: null }) },
    { id: 'own', label: 'A look of its own', model: base({ lookId: lookId(9), look: { id: lookId(9), revision: 1, ready: null, own: true } }) },
    { id: 'words', label: 'Own words on each line', model: base(RIDER) },
    { id: 'not-saved', label: 'The words are not saved', model: base(RIDER, { saved: 'failed' }) },
    { id: 'account', label: 'The words name another bank account', model: base(RIDER, { saved: 'account' }) },
    { id: 'read-only', label: 'Read only', model: base({ ...RIDER, mayChange: false }) },
    { id: 'refused', label: 'Something changed it first', model: base({}, { problem: 'problem.conflict' }) },
  ],
})
