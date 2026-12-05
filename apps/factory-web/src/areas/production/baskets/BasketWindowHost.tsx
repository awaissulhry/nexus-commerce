'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../record-panels/i18n'
import * as PrintAgainSlot from '../../sales/orders/record/print/PrintAgainWindow'
import { cardSchema, giveBasket, moveBasket, readBasket, solveCall, type BasketRead, type BoardCard, type MoveBody, type MoveReason } from './api'
import { basketAnywayWords, BASKETS_NAMESPACE, BASKETS_NAMESPACES, printAgainReady, type MoveTarget } from './model'
import { BasketWindow } from './view/BasketWindow'

/**
 * owr-ord-fin1 (P/office.js:173-179 modal 'basket'; P/rec.js:450-453 the order page's Baskets rows open the SAME window) — the office
 * basket window with everything it does, ONE container for every page that opens it: the Baskets board and the order page's
 * Production › Baskets. Moved here from the board page (owb-fl9 step 1) unchanged: the basket's route read on opening (fl1), Move it to
 * (fl2; back asks why), Problem solved (today's call answer), Give it to (fl4's seam), Print its card and pages again… (S3's window by
 * the base's slot, shown only once that slot is built), the QR of its code (the `qrcode` library, loaded only when a window opens).
 * Mounted per basket (`key` = the basket): a new basket starts with no move pending and no message. After a change the host's list reads
 * again (`onChanged`) and the window reads its basket again.
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C42, C45; main's yes of 2026-12-04): a move or a give the API
 * stops with the override kit's warnings (409, every issue `override/…`: PACK_FIRST — "Ready to ship anyway" for who holds the route right;
 * NOT_QUALIFIED — a skill hold on "Give it to") opens the ONE "Do it anyway…" window over this one (as Print again stacks); its act closes
 * it first, then sends the SAME act (same body, same client id / key) with `override`. Cancel sends nothing.
 */

/** owr-s5-ov-c4-web: the act "Do it anyway…" holds, as it was sent. */
type HeldAct =
  | { readonly act: 'move'; readonly body: MoveBody; readonly clientEventId: string; readonly warnings: readonly OverrideWarning[] }
  | { readonly act: 'give'; readonly workerId: string; readonly key: string; readonly warnings: readonly OverrideWarning[] }

const { PrintAgainWindow } = PrintAgainSlot
const PRINT_AGAIN_READY = printAgainReady(PrintAgainSlot as unknown as Readonly<Record<string, unknown>>)

export interface BasketWindowHostProps {
  /** The basket to show (a board card: the board's own, or the order page's basket parsed as one). */
  readonly card: BoardCard
  /** Who a basket may be given to (the board read's `people`: only where the site names workers). */
  readonly people: readonly { readonly workerId: string; readonly name: string }[]
  /** The office address of the company (the window's links: Design page, Open the order). */
  readonly prefix: string
  readonly onClose: () => void
  /** A move, a give or a solve went through: the page reads its baskets again. */
  readonly onChanged: () => void
}

/** A basket another read holds (the order page's: the same board answer, its own looser parse) as the window's card; null: not one. */
export function asBoardCard(card: unknown): BoardCard | null {
  const parsed = cardSchema.safeParse(card)
  return parsed.success ? parsed.data : null
}

export function BasketWindowHost(props: BasketWindowHostProps) {
  return (
    <WithMessages namespaces={BASKETS_NAMESPACES}>
      <Host {...props} />
    </WithMessages>
  )
}

/** A move that moved nothing: the server's words for why the basket stays. */
class StayedError extends Error {}

/** A refusal in the API's words (it names what to do), else the page's own. */
function refusalWords(error: unknown, fallback: string): string {
  if (error instanceof StayedError) return error.message || fallback
  if (!isApiError(error)) return fallback
  const refusal = error.issues.find((issue) => issuePath(issue).startsWith('refusal/'))
  return refusal?.message || error.issues[0]?.message || fallback
}

function Host({ card, people, prefix, onClose, onChanged }: BasketWindowHostProps) {
  const t = useT(BASKETS_NAMESPACE)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const [read, setRead] = useState<{ value: BasketRead | null; state: 'loading' | 'ready' | 'failed' }>({ value: null, state: 'loading' })
  const [backTo, setBackTo] = useState<MoveTarget | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [printAgain, setPrintAgain] = useState<string | null>(null)
  const [qr, setQr] = useState<{ readonly code: string; readonly src: string } | null>(null)
  const [anyway, setAnyway] = useState<HeldAct | null>(null)

  const code = card.code
  const loadBasket = useCallback(() => {
    setRead({ value: null, state: 'loading' })
    readBasket(api, code)
      .then((value) => setRead({ value, state: 'ready' }))
      .catch(() => setRead({ value: null, state: 'failed' }))
  }, [api, code])
  useEffect(() => loadBasket(), [loadBasket])

  // The QR of the basket's code (the card's preview), drawn once per code.
  useEffect(() => {
    if (qr?.code === code) return
    let live = true
    void import('qrcode')
      .then(({ toDataURL }) => toDataURL(code, { margin: 0, width: 256, errorCorrectionLevel: 'M' }))
      .then((src) => (live ? setQr({ code, src }) : undefined))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [code, qr?.code])

  /** One act at a time. owr-s5-ov-c4-web: `held` — the act's warnings the person may pass open "Do it anyway…" (else the refusal, as before). */
  const run = async (work: () => Promise<unknown>, doneWords: string, held?: (warnings: OverrideWarning[]) => HeldAct) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      await work()
      setDone(doneWords)
      setBackTo(null)
      onChanged()
      loadBasket()
    } catch (error) {
      const warnings = held ? overrideWarningsOf(error) : null
      if (held && warnings) setAnyway(held(basketAnywayWords(warnings, t)))
      else setProblem(refusalWords(error, t('window.failed')))
    } finally {
      setBusy(false)
    }
  }

  /** The move (a new client id, or the held one again with the override); a move that moved nothing says why. */
  const sendMove = (body: MoveBody, again: { readonly clientEventId: string; readonly override?: OverrideInput }) =>
    moveBasket(api, body, again).then((answer) => {
      if (answer.moved === 0) throw new StayedError(answer.stayWords?.[0] ?? t('window.stayed'))
    })

  const move = (target: MoveTarget, reason?: MoveReason) => {
    if (target.kind === 'BACK' && !reason) return setBackTo(target)
    const body: MoveBody = { bundleIds: [card.bundleId], toOperationId: target.operationId, kind: target.kind, ...(reason ? { reason } : {}) }
    const clientEventId = newIdempotencyKey()
    void run(() => sendMove(body, { clientEventId }), t('window.moved'), (warnings) => ({ act: 'move', body, clientEventId, warnings }))
  }

  const give = (workerId: string) => {
    const key = newIdempotencyKey()
    void run(() => giveBasket(api, workerId, card.bundleId, { key }), t('window.given'), (warnings) => ({ act: 'give', workerId, key, warnings }))
  }

  /** owr-s5-ov-c4-web: "Do it anyway…"'s act — the window closes FIRST, then the same act goes again with the reason. */
  const sendAnyway = (override: OverrideInput) => {
    const held = anyway
    if (!held) return
    setAnyway(null)
    if (held.act === 'move') void run(() => sendMove(held.body, { clientEventId: held.clientEventId, override }), t('window.moved'))
    else void run(() => giveBasket(api, held.workerId, card.bundleId, { key: held.key, override }), t('window.given'))
  }

  const perms = session.permissions
  const can = useMemo(
    () => ({
      move: perms.includes('production.baskets.move') || perms.includes('production.baskets.route'),
      back: perms.includes('production.baskets.route'),
      solve: perms.includes('production.calls.answer'),
      give: perms.includes('production.dispatch.manage'),
      printAgain: PRINT_AGAIN_READY && perms.includes('production.print.start'),
    }),
    [perms],
  )
  const problemCall = read.value?.flags?.problem?.callId ?? card.flags?.problem?.callId ?? null
  const orderId = card.salesOrderId ?? read.value?.basket.salesOrderId ?? null

  return (
    <>
      <BasketWindow
        model={{ card, read: read.value, state: read.state, prefix, can, people, backTo, busy, problem, done, qr: qr?.code === code ? qr.src : null }}
        actions={{
          onClose: () => (busy ? undefined : onClose()),
          onMove: (target) => move(target),
          onReason: (reason) => (backTo ? move(backTo, reason) : undefined),
          onSolve: () => (problemCall ? void run(() => solveCall(api, problemCall), t('window.solvedDone')) : undefined),
          onGive: (workerId) => give(workerId),
          onPrintAgain: () => (orderId ? setPrintAgain(orderId) : undefined),
        }}
      />
      {printAgain && session.company ? <PrintAgainWindow open onClose={() => setPrintAgain(null)} companyId={session.company.id} orderId={printAgain} /> : null}
      <DoItAnywayWindow
        open={anyway !== null}
        onClose={() => setAnyway(null)}
        warnings={anyway?.warnings ?? []}
        act={{ words: anyway?.act === 'give' ? t('window.giveAnyway', { person: people.find((person) => person.workerId === anyway.workerId)?.name ?? '' }) : t('window.readyAnyway'), run: sendAnyway, busy }}
      />
    </>
  )
}
