import type { ReturnsActs, SheetRead } from '../../../lib/returns-grid'
import type { Locale } from '../../../lib/i18n/locales'
import { listBandOf } from './band'
import { complaintsRead, PREFIX, returnWords, shellOf, words } from './design-data'
import type { RepairAskModel } from './repair/RepairAsk'
import { caseItemsOf } from './view/CaseParts'
import type { ReturnsCaseBuilder } from './view/ReturnsCase'
import type { ReturnsListViewModel } from './view/ReturnsListView'

/**
 * s4 (N28) — how every design case of the customer's Returns & claims draws the page (SCR-187, its repairs, SCR-187-safety): the sheet
 * over a made-up read the fixtures hand in (still: its own screen, SCR-returns-grid, is the one to type in), the sections under it, the
 * band. MADE-UP data only.
 */
const nothing = (): void => undefined

/** The list's band as the live page fills it; `startHeld`, `safetyHeld`: why "New return or claim" (a repair too) and the safety report wait. */
export const listBand = (locale: Locale, asOf: string | null, startHeld: string | null = null, safetyHeld: string | null = null) =>
  listBandOf({
    words: returnWords(locale),
    asOf,
    startHeld,
    repair: { label: words(locale, 'returns-repair')('portal.start.title'), held: startHeld, onOpen: nothing },
    safety: { label: words(locale, 'safety-reports')('portal.open'), held: safetyHeld, onOpen: nothing },
  })

export function listCasesOf(made: SheetRead, acts: ReturnsActs) {
  /** The sheet as the page fills it, over a made-up read (null: none yet). */
  const sheet = (locale: Locale, read: SheetRead | null = made, over: Partial<ReturnsListViewModel['sheet']> = {}): ReturnsListViewModel['sheet'] => ({
    read,
    loading: false,
    error: null,
    tab: read?.tab ?? 'OPEN',
    onTab: nothing,
    q: '',
    onQ: nothing,
    acts,
    onNew: nothing,
    onExport: nothing,
    caseItems: (item) => caseItemsOf(item, PREFIX, words(locale)),
    onCustomise: nothing,
    ...over,
  })

  const model = (locale: Locale, over: Partial<ReturnsListViewModel> = {}): ReturnsListViewModel => ({
    sheet: sheet(locale),
    none: false,
    startHeld: null,
    offlineSince: null,
    complaints: { state: 'ready', read: complaintsRead() },
    repairs: { state: 'ready', read: null },
    ...over,
  })

  /** The page as one design case; `ask` draws "Ask for a repair or alteration" over it. */
  const page = (build: (locale: Locale) => Partial<ReturnsListViewModel> = () => ({}), held: (locale: Locale) => string | null = () => null, shellOver: Parameters<typeof shellOf>[2] = {}, ask: RepairAskModel | null = null): ReturnsCaseBuilder => {
    return (locale) => {
      const built = model(locale, { startHeld: held(locale), ...build(locale) })
      return { shell: shellOf(locale, listBand(locale, built.sheet.read?.asOf ?? null, held(locale)), shellOver), body: { kind: 'list', model: built, ask } }
    }
  }

  return { sheet, model, page }
}

export type ListCases = ReturnType<typeof listCasesOf>
