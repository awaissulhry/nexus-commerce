import { NOTHING_STOPS } from '@nexus/factory-domain/product/new-product/rules'
import { OVERRIDE_ISSUE, OVERRIDE_REASON, tickPasses, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { poNumberIn } from '@nexus/factory-domain/parties/company-terms/terms'
import { SIZE_ON_LINE_ONLY, sizeOnLineOnlyIn } from '@nexus/factory-domain/sales/other-products/custom-size'
import { OWN_DESIGN_COMPLETED, ownDesignIn } from '@nexus/factory-domain/sales/other-products/own-design'
import { SIZE_NOT_NAMED, sizeNotNamedIn } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { changeWaitsIn, PACKAGE_CHANGE_WAITS } from '@nexus/factory-domain/shipping-packages/words'
import { CHAT_DOOR_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { ApiError, issuePath } from '../api/errors'
import type { Locale } from '../i18n/locales'

/**
 * owr-b-61 — THE OVERRIDE KIT's web side (pure; wave 0 of design/finish-audit-2026-12-03/plan-overrides.md). An act the API refused
 * with warnings that may be passed (409, every issue `override/<CODE>`, packages/factory-domain core/overrides.ts) opens the ONE
 * "Do it anyway…" window (view/DoItAnywayWindow.tsx): each stop with its own yes, a reason when one of them needs words, the act's own
 * button; the act is sent again with `override: { reason, codes, ticked? }`. Which stops a tick passes is the domain's one list
 * (core/overrides.ts OVERRIDE_TICK_CODES), never a page's. A refusal with a hard stop (`check/<CODE>`) stays a refusal, shown as today.
 */
export interface OverrideWarning {
  readonly code: string
  readonly words: string
  /** The sentence in both languages, where the server sent both. */
  readonly said?: { readonly en: string; readonly it: string } | undefined
}

/** The warnings a refusal may be passed with; null: not such a refusal (a hard stop in it, another error). */
export function overrideWarningsOf(error: unknown): OverrideWarning[] | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.issues.length === 0) return null
  const issues = error.issues.map((issue) => ({ path: issuePath(issue), words: issue.message ?? '', said: issue.words }))
  if (!issues.every((issue) => issue.path.startsWith(OVERRIDE_ISSUE) && issue.path.length > OVERRIDE_ISSUE.length)) return null
  return issues.map((issue) => ({ code: issue.path.slice(OVERRIDE_ISSUE.length), words: issue.words, ...(issue.said ? { said: issue.said } : {}) }))
}

/**
 * s2-lines-tabs: the warnings the domain reads back in both languages (a custom size of an order line, a customer's own design completed,
 * a size in words that names none). FR-2 (R2 #17): and a PO number the customer's terms want (PO_NUMBER_REQUIRED); a change of a package the
 * customer has not answered.
 */
const WORDS_IN: Readonly<Record<string, (words: string, locale: Locale) => string | null>> = {
  [SIZE_ON_LINE_ONLY]: sizeOnLineOnlyIn,
  [OWN_DESIGN_COMPLETED]: ownDesignIn,
  [SIZE_NOT_NAMED]: sizeNotNamedIn,
  PO_NUMBER_REQUIRED: poNumberIn,
  [PACKAGE_CHANGE_WAITS]: changeWaitsIn,
  SAME_FILE_KNOWN: (_words, locale) => CHAT_DOOR_WORDS.SAME_FILE_ASK.office[locale === 'it' ? 'it' : 'en'],
}

/** A warning's words in the reader's language where the domain knows them; else as the API says them. */
export const warningWordsIn = (warning: OverrideWarning, locale: Locale): string => WORDS_IN[warning.code]?.(warning.words, locale) ?? warning.said?.[locale === 'it' ? 'it' : 'en'] ?? warning.words

/** The reason is long enough (3 characters, trimmed). */
export const reasonReady = (reason: string): boolean => reason.trim().length >= OVERRIDE_REASON.min

/** One stop of the window: its code, and every sentence the refusal said under it (two lines with the same stop have one yes). */
export interface AnywayStop {
  readonly code: string
  readonly words: readonly string[]
}

/** The refusal's warnings as the window's stops, in their order. */
export function stopsOf(warnings: readonly OverrideWarning[], locale: Locale): AnywayStop[] {
  const stops = new Map<string, string[]>()
  for (const warning of warnings) stops.set(warning.code, [...new Set([...(stops.get(warning.code) ?? []), warningWordsIn(warning, locale)])])
  return [...stops].map(([code, words]) => ({ code, words }))
}

/** "Cancel" beside "Cancel the order": which one keeps the order? Then the way out has another word ("Go back"). */
export const sameWord = (act: string, cancel: string): boolean => act.trim().split(/\s+/)[0]?.toLowerCase() === cancel.toLowerCase()

/** Whether a stop needs typed words (else its tick is enough). */
export const needsWords = (stop: Pick<AnywayStop, 'code'>): boolean => !tickPasses(stop.code)

/** The words beside a stop's tick (window-shell.json `override.…`): what going on means there; else "Go on anyway". */
const TICK_KEYS: Readonly<Record<string, string>> = {
  PO_NUMBER_REQUIRED: 'override.withoutIt',
  MATERIAL: 'override.startAnyway',
  PACK_WITHOUT_WEIGHTS: 'override.withoutWeight',
  [PACKAGE_CHANGE_WAITS]: 'override.asAgreed',
  SIZES_TO_FOLLOW: 'override.comesLater',
  ADDRESS_LATER: 'override.comesLater',
  INVOICE_ADDRESS_LATER: 'override.comesLater',
  ADDRESSES_LATER: 'override.comesLater',
  OLD_VERSION: 'override.thisVersion',
  SAME_FILE_KNOWN: 'override.rightForThem',
  ...Object.fromEntries(NOTHING_STOPS.map((code) => [code, 'override.leaveEmpty'])),
}
export const tickKeyOf = (code: string): string => TICK_KEYS[code] ?? 'override.goOn'

/** The person's own ticks so far, by code (absent: not touched). */
export type StopTicks = Readonly<Record<string, boolean>>

/**
 * Whether a stop has its yes: its tick. The ONLY stop that needs words ticks itself once the reason is written (the words are its yes: no
 * press more than before), and a person may take that tick off again.
 */
export function stopSaid(stop: AnywayStop, stops: readonly AnywayStop[], reason: string, ticks: StopTicks): boolean {
  return ticks[stop.code] ?? (needsWords(stop) && reasonReady(reason) && stops.filter(needsWords).length === 1)
}

/** What still holds the act: a stop without its yes, or the words missing; null: it may go. */
export function anywayHeld(stops: readonly AnywayStop[], reason: string, ticks: StopTicks): 'override.tickFirst' | 'override.reasonFirst' | null {
  const wordsMissing = stops.some(needsWords) && !reasonReady(reason)
  const open = stops.filter((stop) => !stopSaid(stop, stops, reason, ticks))
  if (open.some((stop) => !(wordsMissing && needsWords(stop)))) return 'override.tickFirst'
  return wordsMissing ? 'override.reasonFirst' : open.length > 0 ? 'override.tickFirst' : null
}

/** What the window sends: every code, the words when a stop needs them, and the stops passed with their tick alone. */
export function anywayOf(stops: readonly AnywayStop[], reason: string): OverrideInput {
  const ticked = stops.filter((stop) => !needsWords(stop)).map((stop) => stop.code)
  return { reason: ticked.length === stops.length ? '' : reason.trim(), codes: stops.map((stop) => stop.code), ...(ticked.length > 0 ? { ticked } : {}) }
}

/** What an act with ONE reason for all its stops sends again (a page's own window): the reason and every warning's code. */
export const overrideOf = (warnings: readonly OverrideWarning[], reason: string): OverrideInput => ({ reason: reason.trim(), codes: warnings.map((warning) => warning.code) })
