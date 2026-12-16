'use client'

/**
 * FBA exceptions (FW-20 Today, FW-22 All exceptions F35, the exception window F36, the phone F43) — a person's fix of one
 * exception, the ONE way every place decides: POST /api/fba/inbound/automation/exceptions/:id/decide, keyed
 * (`sendCommand`, one key per card and fix: a retry of the same pick reuses it), body { code, fixId, version } as read.
 * A fix that books (kind BOOK) asks once in `BookDialog` (the € from GET …/plans/:id/book) and decides with
 * `expectCents`; its refusal is said in that dialog. A 409 ("Decided by someone else…") is the page's ConflictBanner.
 * "A fix on a card and in the window is the same call" (board F36).
 */
import { useCallback, useState, type ReactNode } from 'react'

import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { BookDialog } from '../today/StopVoidDialogs'
import { sendLineOf } from '../today/stopVoidModel'
import { decideBody, decideOutcome, decideSlot, type FixView, type TodayCard } from '../today/todayModel'

/** A person's fix of one exception (FB-13; keyed, 409 when the card changed meanwhile). */
export const decideRoute = (proposalId: string) => `/api/fba/inbound/automation/exceptions/${encodeURIComponent(proposalId)}/decide`

export interface ExceptionDecide {
  /** `<proposalId>:<fixId>` while a pick is being saved. */
  busy: string | null
  /** A refusal per card (its own words, under the card). */
  errors: Record<string, string>
  /** The 409 sentence ("Decided by someone else: …") for the page's ConflictBanner; null when none. */
  conflict: string | null
  clearConflict: () => void
  /** What the server said per decided card ("Decided. …"). */
  done: Record<string, string>
  /** Press a fix: a BOOK fix asks once in the Book dialog, a link is a link (not here), anything else decides now. */
  press: (card: TodayCard, fix: FixView) => void
  /** The Book dialog (mount once on the page). */
  dialog: ReactNode
}

export function useExceptionDecide({ heldReason, timeZone, month, onSettled }: {
  heldReason: string | null
  timeZone: string
  /** F44: this month's € so far and its limit (Today's last night), named in the Book dialog when known. */
  month?: { usedCents: number; limitCents: number } | null
  /** After every answer (good or not): re-read what shows the card. */
  onSettled: () => void
}): ExceptionDecide {
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [conflict, setConflict] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, string>>({})
  /** A BOOK fix asking once (BookDialog); its refusal is said in the dialog. */
  const [book, setBook] = useState<{ card: TodayCard; fixId: string; words: string; planId: string; error: string | null } | null>(null)

  const decide = useCallback(async (card: TodayCard, fixId: string, expectCents?: number) => {
    if (busy) return
    setBusy(`${card.proposalId}:${fixId}`)
    setErrors((e) => { const next = { ...e }; delete next[card.proposalId]; return next })
    try {
      const { response, body, conflict: keyConflict } = await sendCommand(commandKeyFor(decideSlot(card.proposalId, fixId)), `${getBackendUrl()}${decideRoute(card.proposalId)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(decideBody(card, fixId, expectCents)),
      })
      const outcome = keyConflict ? { kind: 'unknown' as const, words: 'Your earlier pick is still running on the server. Wait a few seconds, then load the new numbers.' } : decideOutcome(response.status, body)
      if (outcome.kind === 'ok') { setDone((d) => ({ ...d, [card.proposalId]: outcome.words })); setBook(null) }
      // A book's 409 (another € now, or the card changed) is said in its dialog: nothing was booked.
      else if (expectCents !== undefined) setBook((b) => (b ? { ...b, error: outcome.words } : b))
      else if (outcome.kind === 'conflict') setConflict(outcome.words)
      else setErrors((e) => ({ ...e, [card.proposalId]: outcome.words }))
    } catch {
      if (expectCents !== undefined) setBook((b) => (b ? { ...b, error: decideOutcome(null, null).words } : b))
      else setErrors((e) => ({ ...e, [card.proposalId]: decideOutcome(null, null).words }))
    } finally {
      setBusy(null)
      onSettled()
    }
  }, [busy, onSettled])

  const press = useCallback((card: TodayCard, fix: FixView) => {
    const a = fix.action
    if (a.kind === 'book') setBook({ card, fixId: fix.id, words: fix.words, planId: a.planId, error: null })
    else if (a.kind === 'decide') void decide(card, fix.id)
  }, [decide])

  const dialog = (
    <BookDialog
      planId={book?.planId ?? null}
      fixWords={book?.words ?? ''}
      timeZone={timeZone}
      heldReason={heldReason}
      busy={!!book && busy === `${book.card.proposalId}:${book.fixId}`}
      error={book?.error ?? null}
      context={book ? { send: sendLineOf(book.card), sendLimitCents: book.card.failing.find((c) => c.code === 'EUR_PER_SEND')?.limit ?? null, month: month ?? null } : undefined}
      onClose={() => setBook(null)}
      onBook={(cents) => { if (book) void decide(book.card, book.fixId, cents) }}
    />
  )

  return { busy, errors, conflict, clearConflict: () => setConflict(null), done, press, dialog }
}
