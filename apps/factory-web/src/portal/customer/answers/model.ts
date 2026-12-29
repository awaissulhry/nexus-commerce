import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import type { Locale } from '../../../lib/i18n/locales'
import type { WaitingApproval } from '../waiting/api'
import type { Answer, WaitingHold } from './api'

/**
 * What the factory asks this person to say yes to, and the window that answers it ("5 designs: your yes?"), pure.
 *
 *   a look      a design, a sample, a colour, a leather, a material: pictures, answered together with one yes; the tick taken off one leaves it
 *               open, or asks for a change in the customer's words
 *   a question  a new date, our suggestion, a changed order: one at a time, in the same window
 *   typed       a concession and a signature: the law asks for the typed name, their own window (home/view/ApproveDialog)
 */

export const NS = 'portal-answers'

const DESIGNS: readonly ApprovalKind[] = ['ARTWORK', 'PROOF']
const MATERIALS: readonly ApprovalKind[] = ['COLOUR', 'LEATHER', 'FABRIC', 'TRIM']
const LOOKS: readonly ApprovalKind[] = [...DESIGNS, 'SAMPLE', ...MATERIALS]
const TYPED: readonly ApprovalKind[] = ['CONCESSION', 'SIGNATURE']
export const isLook = (kind: ApprovalKind): boolean => LOOKS.includes(kind)
export const isTyped = (kind: ApprovalKind): boolean => TYPED.includes(kind)

export interface AskFile {
  readonly id: string
  readonly originalName: string
  readonly contentType: string
}
export const isPictureFile = (file: Pick<AskFile, 'contentType'>): boolean => /^image\/(png|jpe?g|webp|gif|avif)$/i.test(file.contentType)
export const isPdfFile = (file: Pick<AskFile, 'contentType'>): boolean => /^application\/pdf$/i.test(file.contentType)

/** One thing to answer, as the row, the strip and the window show it. */
export interface Ask {
  readonly id: string
  readonly version: number
  readonly kind: ApprovalKind
  /** The product's name; null: the kind's word stands for it. */
  readonly name: string | null
  /** The order's or record's own words for the customer ("#14", "#14 · line 2"). */
  readonly about: string
  readonly question: string
  readonly files: readonly AskFile[]
  /** So many more files of it show prices: this person does not see them, and reads that they are there. */
  readonly moreFiles?: number
  /** Nobody of theirs sees prices: then no colleague is named. */
  readonly moreFilesUnseen?: boolean
  readonly order: { readonly kind: 'order' | 'request'; readonly id: string } | null
  readonly withChanges: boolean
}

/** How far the facts of the one ask in the window are read. */
export type FactsState = 'reading' | 'failed' | 'read'
/** Why a question takes no answer yet (a key of `portal-answers`): what it is about is not on the screen. A picture that is there says it all. */
export const waitsForFacts = (asks: readonly Ask[], facts: FactsState): 'window.reading' | 'window.readFailed' | null =>
  asks.length !== 1 || isPictured(asks[0]!) || facts === 'read' ? null : facts === 'failed' ? 'window.readFailed' : 'window.reading'

/** What this person may answer now, in the list's order (the soonest due first); one that waits with an answer already is not asked again. */
export function asksOf(approvals: readonly WaitingApproval[], locale: Locale): Ask[] {
  return approvals.flatMap((row): Ask[] =>
    row.status === 'OPEN' && row.may?.answer === true && !row.held && row.version !== undefined
      ? [{ id: row.id, version: row.version, kind: row.kind, name: row.name ?? null, about: row.words[locale], question: row.question, files: row.files, ...(row.moreFiles ? { moreFiles: row.moreFiles, ...(row.moreFilesSeen === false ? { moreFilesUnseen: true } : {}) } : {}), order: row.order ?? null, withChanges: row.may.withChanges }]
      : [],
  )
}

/** A question with an amount in it, read by a person who sees no prices: a colleague answers it. */
export interface ColleagueAsk {
  readonly id: string
  readonly kind: ApprovalKind
  readonly about: string
  readonly order: Ask['order']
  readonly colleagues: readonly string[]
}
export const colleagueAsksOf = (approvals: readonly WaitingApproval[], locale: Locale): ColleagueAsk[] =>
  approvals.flatMap((row) => (row.status === 'OPEN' && row.waitingForBuyer && !row.held ? [{ id: row.id, kind: row.kind, about: row.words[locale], order: row.order ?? null, colleagues: row.colleagues }] : []))

/** A question about a design that is another one by now: nobody answers it, and the reader learns why. */
export interface ChangedAsk {
  readonly id: string
  readonly kind: ApprovalKind
  readonly about: string
  readonly order: Ask['order']
}
export const changedAsksOf = (approvals: readonly WaitingApproval[], locale: Locale): ChangedAsk[] =>
  approvals.flatMap((row) => (row.status === 'OPEN' && row.changed === true && !row.held ? [{ id: row.id, kind: row.kind, about: row.words[locale], order: row.order ?? null }] : []))

/** The order's number alone, as the customer reads it ("#14 · line 2" → 14); null: the words name none. */
export function orderNoOf(about: string): number | null {
  const match = /(?:^|\s)#(\d+)\b/.exec(about)
  return match ? Number(match[1]) : null
}

/** "5 designs", "2 samples", "3 materials", "4 things": the word that is true for all of them. */
export type AskNoun = 'design' | 'sample' | 'material' | 'thing'
export function nounOf(kinds: readonly ApprovalKind[]): AskNoun {
  if (kinds.length > 0 && kinds.every((kind) => DESIGNS.includes(kind))) return 'design'
  if (kinds.length > 0 && kinds.every((kind) => kind === 'SAMPLE')) return 'sample'
  if (kinds.length > 0 && kinds.every((kind) => MATERIALS.includes(kind))) return 'material'
  return 'thing'
}

/** The first picture of an ask (else its PDF, else null). */
export const faceOf = (ask: Pick<Ask, 'files'>): AskFile | null => ask.files.find(isPictureFile) ?? ask.files.find(isPdfFile) ?? ask.files[0] ?? null

// ── the window ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Draft {
  /** Ticked: a yes. */
  readonly yes: boolean
  /** What to change, when the tick is off; empty: nothing is said, it stays open. */
  readonly words: string
  /** The field for the words is open. */
  readonly writing: boolean
}
export const START: Draft = Object.freeze({ yes: true, words: '', writing: false })
export type Drafts = Readonly<Record<string, Draft>>
export const draftOf = (drafts: Drafts, id: string): Draft => drafts[id] ?? START

/** The tick: on is a yes and closes the words; off leaves it open. */
export const ticked = (drafts: Drafts, id: string): Drafts => {
  const draft = draftOf(drafts, id)
  return { ...drafts, [id]: draft.yes ? { ...draft, yes: false } : { ...draft, yes: true, writing: false } }
}
export const writing = (drafts: Drafts, id: string): Drafts => ({ ...drafts, [id]: { ...draftOf(drafts, id), yes: false, writing: true } })
export const worded = (drafts: Drafts, id: string, words: string): Drafts => ({ ...drafts, [id]: { yes: false, writing: true, words } })

/** The most one press sends (the server's cap). */
export const ANSWERS_MAX = 50
export const WORDS_MAX = 4000

/** How far a file of an ask is on the screen: `other`: this page cannot draw it, the person opens it first. */
export type Sight = 'loading' | 'failed' | 'other' | 'seen'
/** Why a yes rests (a key of `portal-answers`): a file of what is ticked is not on the screen. What to change can always be said. */
export function waitsForFiles(asks: readonly Ask[], drafts: Drafts, sight: (file: AskFile) => Sight): 'window.reading' | 'window.notSeen' | 'window.notSeenOf' | 'window.openFirst' | null {
  const states = asks.filter((ask) => draftOf(drafts, ask.id).yes).flatMap((ask) => ask.files.map(sight))
  return states.includes('failed') ? (asks.length > 1 ? 'window.notSeenOf' : 'window.notSeen') : states.includes('other') ? 'window.openFirst' : states.includes('loading') ? 'window.reading' : null
}

/**
 * What the press sends: a yes for each tick, "not yet" with its words for each one with words; the rest stays open. A yes names the files that
 * were on the screen, no other: that is what the factory keeps as seen.
 */
export function answersOf(asks: readonly Ask[], drafts: Drafts, sight: (file: AskFile) => Sight = () => 'seen'): Answer[] {
  return asks
    .flatMap((ask): Answer[] => {
      const draft = draftOf(drafts, ask.id)
      if (draft.yes) return [{ requestId: ask.id, version: ask.version, decision: 'APPROVED', answer: null, files: ask.files.filter((file) => sight(file) === 'seen').map((file) => file.id) }]
      const words = draft.words.trim()
      return words === '' ? [] : [{ requestId: ask.id, version: ask.version, decision: 'REFUSED', answer: words }]
    })
    .slice(0, ANSWERS_MAX)
}

export const countsOf = (answers: readonly Answer[]): { readonly yes: number; readonly change: number } => {
  const yes = answers.filter((answer) => answer.decision === 'APPROVED').length
  return { yes, change: answers.length - yes }
}

/** A name as a button has room for it; the window's title says all of it. */
const BUTTON_NAME = 28
const shortName = (name: string): string => (name.length > BUTTON_NAME ? `${name.slice(0, BUTTON_NAME - 1).trimEnd()}…` : name)

/** The main button's words (a key of `portal-answers` with its numbers); null: nothing is said yet. */
export function sendKeyOf(asks: readonly Ask[], answers: readonly Answer[]): { readonly key: string; readonly params: Readonly<Record<string, string | number>> } | null {
  const { yes, change } = countsOf(answers)
  if (yes === 0 && change === 0) return null
  if (change === 0 && asks.length === 1) return asks[0]!.name ? { key: 'window.yesTo', params: { name: shortName(asks[0]!.name) } } : { key: 'window.yesOne', params: {} }
  if (change === 0) return { key: 'window.yesThese', params: { count: yes } }
  if (yes === 0) return { key: 'window.changeOnly', params: { count: change } }
  return { key: 'window.both', params: { yes, change } }
}

/** What the message says after the press: whose yes it was. */
export function saidOf(asks: readonly Ask[], answers: readonly Answer[]): { readonly key: string; readonly params: Readonly<Record<string, string | number>> } {
  const { yes, change } = countsOf(answers)
  const only = answers.length === 1 ? asks.find((ask) => ask.id === answers[0]!.requestId) : undefined
  if (only?.name) return { key: yes === 1 ? 'said.yesTo' : 'said.changeTo', params: { name: only.name } }
  if (change === 0) return { key: 'said.yes', params: { count: yes } }
  if (yes === 0) return { key: 'said.change', params: { count: change } }
  return { key: 'said.both', params: { yes, change } }
}

/** A picture that says it all: a design, a sample or a material with its file (one without a file is asked alone, with its facts). */
export const isPictured = (ask: Pick<Ask, 'kind' | 'files'>): boolean => isLook(ask.kind) && ask.files.length > 0

/** Its one picture is all there is to see: a card shows it whole. */
const isOnePicture = (ask: Ask): boolean => isPictured(ask) && ask.files.length === 1 && isPictureFile(ask.files[0]!)

/**
 * What the window shows, one after the other. The ones with ONE picture (designs, samples, materials) go together with one yes: their card
 * shows all there is to see. One with more pictures or a PDF is asked alone, all of it drawn; so is anything with a day, lines or an amount,
 * with its facts: nobody says yes to what the window did not show. `pressed`: the one whose picture was pressed is asked, and nothing after it: a
 * second quick press must never be a yes to another one. The others stay on the page.
 */
export function stepsOf(asks: readonly Ask[], pressed: string | null = null): readonly (readonly Ask[])[] {
  const first = asks.find((ask) => ask.id === pressed)
  if (first) return [[first]]
  const together = asks.filter(isOnePicture)
  return [...(together.length > 0 ? [together] : []), ...[...asks.filter((ask) => isPictured(ask) && !isOnePicture(ask)), ...asks.filter((ask) => !isPictured(ask))].map((ask) => [ask])]
}

/** The next question of a row takes no answer in its first moment: a quick second press was meant for the one before it. */
export const STEP_REST_MS = 1_000

/** One press is answered within moments; two answers further apart are two presses, each with its own Undo. */
const ONE_PRESS_MS = 1_500
/** The person's own answers that can still be taken back, press by press, the newest press last. */
export function pressesOf(items: readonly WaitingHold[]): readonly (readonly WaitingHold[])[] {
  const own = items.filter((item) => item.mine && item.undoSeconds !== null).sort((a, b) => Date.parse(a.finalAt) - Date.parse(b.finalAt))
  const presses: WaitingHold[][] = []
  for (const item of own) {
    const last = presses.at(-1)
    if (last && Date.parse(item.finalAt) - Date.parse(last.at(-1)!.finalAt) <= ONE_PRESS_MS) last.push(item)
    else presses.push([item])
  }
  return presses
}
/** What a press said, from the kept answers alone. */
export const saidOfHolds = (press: readonly WaitingHold[]) => saidOf([], press.map((item) => ({ requestId: item.requestId, version: 1, decision: item.decision, answer: null })))
/** The seconds of a press: its first answer goes first. */
export const secondsOf = (press: readonly WaitingHold[]): number => Math.min(...press.map((item) => item.undoSeconds ?? 1))
