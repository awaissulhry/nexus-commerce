import type { LooksPage, LookView, LookWithDesign } from '@nexus/factory-domain/documents/look/contracts'
import { DEFAULT_COLOUR, READY_LOOKS, readyDesign, type PaperDesign, type ReadyLook } from '@nexus/factory-domain/documents/look/design'
import { PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import type { BankDetails } from '../../../finance/_shared/api'
import type { StepUpModel } from '../../shared/model'
import type { CompanyChoice } from '../branding/model'

/**
 * How the papers look (Documents & numbering, its first tab), pure: what the three cards show, who gets which look, and what stands
 * on every paper whatever its look. The container maps the API's answers here, the view draws them, the tests hold every rule. Words
 * are message keys of `admin-looks`.
 */

/** Six colours that read well on paper as letters and as a band, and any other (`+`). */
export const PAPER_COLOURS = [DEFAULT_COLOUR, '#111a26', '#b42318', '#0b6e69', '#6d28d9', '#a16207'] as const

export type LooksRead = { readonly status: 'loading' } | { readonly status: 'failed'; readonly problem: string } | { readonly status: 'ready'; readonly page: LooksPage }

/** The paper the looks are shown with. `name`: the invoice's number and its customer; null: a made-up one. */
export interface ShownWith {
  readonly document: Readonly<Record<string, unknown>> | null
  readonly language: DocumentLanguage
  readonly name: { readonly number: string | null; readonly party: string } | null
}

export type BankRead = { readonly status: 'hidden' } | { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly details: BankDetails }

export type LooksDialog =
  | { readonly kind: 'customer'; readonly customers: readonly { readonly id: string; readonly name: string }[] | null; readonly problem: string | null }
  | { readonly kind: 'bank'; readonly problem: string | null }
  | { readonly kind: 'versions'; readonly partyId: string | null; readonly party: string | null; readonly looks: readonly LookWithDesign[] | null; readonly problem: string | null }

export interface LooksModel {
  /** `/w/<company>`. */
  readonly prefix: string
  readonly companies: readonly CompanyChoice[]
  readonly companyId: string | null
  readonly read: LooksRead
  readonly shown: ShownWith
  readonly bank: BankRead
  /** companies.bank.manage. */
  readonly mayBank: boolean
  /** Pictures picked just now, by file id, as this browser holds them. */
  readonly fresh: Readonly<Record<string, string>>
  /** What is on its way: `use:CLEAR`, `logo`, `colour`, `foot`, `bank`, `open`; null: nothing. */
  readonly busy: string | null
  /** Why the picked logo is not one (a message key). */
  readonly logoProblem: string | null
  /** Why the last act failed (a message key of `admin`). */
  readonly problem: string | null
  readonly dialog: LooksDialog | null
  readonly stepUp?: StepUpModel
  /** Today, YYYY-MM-DD: the day of a made-up paper. */
  readonly today: string
}

// ── the cards ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LookCard {
  readonly ready: ReadyLook
  readonly design: PaperDesign
  /** The look in use for everybody that still is this ready one; null: not in use. */
  readonly inUse: LookWithDesign | null
}

/** The look everybody's invoice prints with; null: as before. */
export const everybodysLook = (page: Pick<LooksPage, 'inUse'>): LookWithDesign | null => page.inUse.find((look) => look.scope === 'EVERYBODY' && look.dresses.includes('INVOICE')) ?? page.inUse.find((look) => look.scope === 'EVERYBODY') ?? null

export function cardsOf(page: Pick<LooksPage, 'inUse'>): LookCard[] {
  const now = everybodysLook(page)
  return READY_LOOKS.map((ready) => ({ ready, inUse: now?.ready === ready ? now : null, design: now?.ready === ready ? now.design : readyDesign(ready) }))
}

// ── who gets which look ──────────────────────────────────────────────────────────────────────────────────────────────

export interface WhoRow {
  readonly id: string
  /** null: everybody. */
  readonly party: { readonly id: string; readonly name: string } | null
  /** null: the paper as it was before there were looks (for a customer: everybody's look). */
  readonly look: LookWithDesign | null
  readonly papers: readonly Paper[]
  /** The version these people have open and not in use; on their first row. */
  readonly draft: LookView | null
}

/** Everybody first, then each customer; a row for each look that dresses papers, the papers without one last. */
export function whoRows(page: Pick<LooksPage, 'inUse' | 'drafts' | 'asBefore'>): WhoRow[] {
  const rows: WhoRow[] = page.inUse.filter((look) => look.scope === 'EVERYBODY').map((look) => ({ id: look.id, party: null, look, papers: look.dresses, draft: null }))
  if (page.asBefore.length > 0) rows.push({ id: 'before', party: null, look: null, papers: page.asBefore, draft: null })
  const customers = new Map<string, WhoRow[]>()
  for (const look of page.inUse) if (look.party) customers.set(look.party.id, [...(customers.get(look.party.id) ?? []), { id: look.id, party: look.party, look, papers: look.dresses, draft: null }])
  for (const draft of page.drafts) if (draft.party && !customers.has(draft.party.id)) customers.set(draft.party.id, [{ id: `draft-${draft.id}`, party: draft.party, look: null, papers: [], draft: null }])
  const groups = [rows, ...[...customers.values()].sort((a, b) => a[0]!.party!.name.localeCompare(b[0]!.party!.name))]
  return groups.flatMap((group) =>
    group.map((row, index) => (index === 0 ? { ...row, draft: page.drafts.find((draft) => (draft.party?.id ?? null) === (row.party?.id ?? null)) ?? null } : row)),
  )
}

/** The name of a look: a ready one's, else one of the company's own. */
export const lookNameKey = (look: Pick<LookView, 'ready'> | null): string => (look === null ? 'look.before' : look.ready ? `look.${look.ready}` : 'look.own')

/** Papers in words: all nine, or each by its name. */
export function papersWords(papers: readonly Paper[], t: (key: string, params?: Record<string, string | number>) => string): string {
  if (papers.length === PAPERS.length) return t('papers.all', { count: PAPERS.length })
  const names = PAPERS.filter((paper) => papers.includes(paper)).map((paper) => t(`paper.${paper}`))
  return names.map((name, index) => (index === 0 ? name : name.charAt(0).toLocaleLowerCase() + name.slice(1))).join(', ')
}

// ── what stands on every paper ───────────────────────────────────────────────────────────────────────────────────────

/** An IBAN in groups of four, as people read it. */
export const ibanWords = (iban: string): string => iban.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')

export interface BankDraft {
  readonly accountHolder: string
  readonly iban: string
  /** An account named by its number (a bank without IBANs): kept as it is here; it is changed in Settings › Money. */
  readonly accountNumber?: string | null
  readonly bic: string
  readonly bankName: string
}
export const bankDraftOf = (details: BankDetails, companyName: string): BankDraft => ({
  accountHolder: details.bank?.accountHolder ?? companyName,
  iban: details.bank?.iban ? ibanWords(details.bank.iban) : '',
  accountNumber: details.bank?.accountNumber ?? null,
  bic: details.bank?.bic ?? '',
  bankName: details.bank?.bankName ?? '',
})
const orNull = (value: string): string | null => value.trim() || null
/** What the save sends; an empty IBAN takes the account off. */
export const bankBodyOf = (draft: BankDraft): { accountHolder: string | null; iban: string | null; accountNumber?: string | null; bic: string | null; bankName: string | null } =>
  draft.iban.trim() === '' && draft.accountNumber ? { accountHolder: orNull(draft.accountHolder), iban: null, accountNumber: draft.accountNumber, bic: orNull(draft.bic), bankName: orNull(draft.bankName) } : draft.iban.trim() === '' ? { accountHolder: null, iban: null, bic: null, bankName: null } : { accountHolder: orNull(draft.accountHolder), iban: draft.iban.replace(/\s+/g, ''), bic: orNull(draft.bic), bankName: orNull(draft.bankName) }

/** The foot words fit on every paper's foot: at most as many letters as the company keeps. */
export const FOOT_WORDS_MAX = 1000

/** What the law wants, by paper, and whether the tax office gets a file of its own. The words are `law.*`. */
export const LAW_ROWS = ['italy', 'abroad', 'ddt', 'others'] as const
