import { OVERRIDE_ISSUE, OVERRIDE_REASON, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { poNumberIn } from '@nexus/factory-domain/parties/company-terms/terms'
import { SIZE_ON_LINE_ONLY, sizeOnLineOnlyIn } from '@nexus/factory-domain/sales/other-products/custom-size'
import { OWN_DESIGN_COMPLETED, ownDesignIn } from '@nexus/factory-domain/sales/other-products/own-design'
import { SIZE_NOT_NAMED, sizeNotNamedIn } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { ApiError, issuePath } from '../api/errors'
import type { Locale } from '../i18n/locales'

/**
 * owr-b-61 — THE OVERRIDE KIT's web side (pure; wave 0 of design/finish-audit-2026-12-03/plan-overrides.md). An act the API refused
 * with warnings that may be passed (409, every issue `override/<CODE>`, packages/factory-domain core/overrides.ts) opens the ONE
 * "Do it anyway…" window (view/DoItAnywayWindow.tsx): the warnings, a reason, the act's own button; the act is sent again with
 * `override: { reason, codes }`. A refusal with a hard stop (`check/<CODE>`) stays a refusal, shown as today.
 */
export interface OverrideWarning {
  readonly code: string
  readonly words: string
}

/** The warnings a refusal may be passed with; null: not such a refusal (a hard stop in it, another error). */
export function overrideWarningsOf(error: unknown): OverrideWarning[] | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.issues.length === 0) return null
  const issues = error.issues.map((issue) => ({ path: issuePath(issue), words: issue.message ?? '' }))
  if (!issues.every((issue) => issue.path.startsWith(OVERRIDE_ISSUE) && issue.path.length > OVERRIDE_ISSUE.length)) return null
  return issues.map((issue) => ({ code: issue.path.slice(OVERRIDE_ISSUE.length), words: issue.words }))
}

/**
 * s2-lines-tabs: the warnings the domain reads back in both languages (a custom size of an order line, a customer's own design completed,
 * a size in words that names none). FR-2 (R2 #17): and a PO number the customer's terms want (PO_NUMBER_REQUIRED).
 */
const WORDS_IN: Readonly<Record<string, (words: string, locale: Locale) => string | null>> = {
  [SIZE_ON_LINE_ONLY]: sizeOnLineOnlyIn,
  [OWN_DESIGN_COMPLETED]: ownDesignIn,
  [SIZE_NOT_NAMED]: sizeNotNamedIn,
  PO_NUMBER_REQUIRED: poNumberIn,
}

/** A warning's words in the reader's language where the domain knows them; else as the API says them. */
export const warningWordsIn = (warning: OverrideWarning, locale: Locale): string => WORDS_IN[warning.code]?.(warning.words, locale) ?? warning.words

/** The reason is long enough (3 characters, trimmed). */
export const reasonReady = (reason: string): boolean => reason.trim().length >= OVERRIDE_REASON.min

/** What the act sends again: the reason and every warning's code. */
export const overrideOf = (warnings: readonly OverrideWarning[], reason: string): OverrideInput => ({ reason: reason.trim(), codes: warnings.map((warning) => warning.code) })
