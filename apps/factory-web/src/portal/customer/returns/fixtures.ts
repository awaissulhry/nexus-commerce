import { defineDesignScreen } from '../../../lib/design/design-screen'
import { localActs, PORTAL_NO_PRICE_READ, PORTAL_READ } from '../../../lib/returns-grid/fixtures'
import type { SheetRead } from '../../../lib/returns-grid/model'
import { at, complaintsRead, PREFIX, shellOf, words } from './design-data'
import { listCasesOf } from './list-cases'
import { repairListCases } from './repair/cases'
import { caseMarkOf } from './view/CaseParts'
import { ReturnsCase, type ReturnsCaseBuilder } from './view/ReturnsCase'

/**
 * SCR-187 › Returns & claims (design portal.customer.returns; B-W2b-197; s4 N28), MADE-UP data only: the sheet with both amounts and the
 * Quality role's complaints under it, the same page without the price right, a buyer who does not follow complaints, a colleague who may
 * only read, nothing yet, nothing found, loading, a failed read (the sheet, the complaints), new messages on two cases, no connection,
 * an office preview, the page for a person without it, the repairs and "Ask for a repair or alteration" (./repair/cases). The sheet's own
 * states (its tabs, a held row, the amounts' window, the fold, the phone) are SCR-returns-grid (lib/returns-grid/fixtures).
 */
const noRows = (tabs: SheetRead['tabs'] = PORTAL_READ.tabs.map((tab) => ({ ...tab, count: 0 }))): SheetRead => ({ ...PORTAL_READ, cases: [], tabs })
const [CASE_7, , CLAIM_3] = PORTAL_READ.cases
const list = listCasesOf(PORTAL_READ, localActs(() => PORTAL_READ, () => undefined))

export const designScreen = defineDesignScreen<ReturnsCaseBuilder>({
  screen: 'SCR-187',
  title: 'Customer Returns & claims (portal.customer.returns)',
  view: ReturnsCase,
  cases: [
    { id: 'normal', label: 'The sheet with both amounts, and the complaints under it', model: list.page(), note: 'Returns and claims as ONE sheet (type in its own screen, SCR-returns-grid); then the Quality role’s complaints with the 8D step reached and the answer due. The band: New return or claim; behind ⋯ Ask for a repair or alteration and Report a safety incident.' },
    { id: 'no-price', label: 'The same page without the price right: no amount anywhere', model: list.page((locale) => ({ sheet: list.sheet(locale, PORTAL_NO_PRICE_READ) })), note: 'The money band is not drawn; one sentence says why. The exported file holds no amount column either.' },
    { id: 'buyer', label: 'A buyer: no complaints section', model: list.page(() => ({ complaints: { state: 'hidden', read: null } })), note: 'A claim shows on the sheet with its status and next step; the investigation, the letter and the 8D are for the Quality role.' },
    { id: 'viewer', label: 'A colleague who may only read', model: list.page(undefined, (locale) => words(locale)('held.mayRequest')), note: '“New return or claim” and “Ask for a repair or alteration” are held and say why.' },
    {
      id: 'empty',
      label: 'A new customer: no returns or claims',
      model: list.page((locale) => ({ sheet: list.sheet(locale, noRows()), none: true, complaints: { state: 'ready', read: complaintsRead({ items: [] }) } })),
      note: '“No returns or claims.” + New return or claim, in place of the sheet; “No complaints.”',
    },
    { id: 'no-match', label: 'Nothing matches the search', model: list.page((locale) => ({ sheet: list.sheet(locale, noRows(), { q: 'BA-RES-99' }) })), note: 'The sheet’s own words: “Nothing matches …” + Clear the search.' },
    { id: 'loading', label: 'Loading', model: list.page((locale) => ({ sheet: list.sheet(locale, null, { loading: true }), complaints: { state: 'loading', read: null }, repairs: { state: 'loading', read: null } })) },
    { id: 'error', label: 'The cases could not be read', model: list.page((locale) => ({ sheet: list.sheet(locale, null, { error: words(locale)('list.failed'), onRetry: () => undefined }), complaints: { state: 'error', read: null } })), note: 'A failed read is never drawn as an empty sheet; the complaints say so too.' },
    // ---- B-TH-275 (P-CUS-RET-LIST.list): the person's own new messages per case; the mark opens the case with its conversation shown.
    {
      id: 'th-275-new-messages',
      label: 'New messages: "● 2 new" beside a return, "● 1 new" beside a claim',
      model: list.page((locale) => ({ sheet: list.sheet(locale, PORTAL_READ, { caseMark: (item) => caseMarkOf(item, PREFIX, { [CASE_7!.id]: { newCount: 2, lastAt: at(-1) }, [CLAIM_3!.id]: { newCount: 1, lastAt: at(-30) } }) }) })),
      note: 'One read for the cases shown: only messages shared with this customer, on its own cases; a case without one shows nothing. The mark and the case’s ⋯ › Messages open the case with its docked conversation shown and the box focused.',
    },
    { id: 'offline', label: 'No connection', model: list.page((locale) => ({ offlineSince: at(-1), sheet: list.sheet(locale, PORTAL_READ, { offline: true }) }), (locale) => words(locale)('held.offline')), note: '“No connection — showing what was loaded at …”; the sheet’s foot says Offline; New return or claim is held with the reason.' },
    { id: 'preview', label: 'An office preview', model: list.page(undefined, (locale) => words(locale)('held.preview'), { preview: true }), note: 'The frame names the preview; New return or claim is held with the reason.' },
    {
      id: 'no-access',
      label: 'Not part of the person’s access',
      model: (locale) => ({ shell: shellOf(locale, { title: words(locale)('list.title') }), body: { kind: 'noAccess', admins: ['Anna Esempio'] } }),
      note: 'A typed or old address (a designer, a supplier): who to ask, and Home. Not in the navigation (fails closed).',
    },
    // B-W2b-342: the page's "Your repairs" and (s4) "Ask for a repair or alteration".
    ...repairListCases(list),
  ],
})
