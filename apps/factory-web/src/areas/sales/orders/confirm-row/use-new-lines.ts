'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { customerNameOf } from '../../../../lib/order-cells/customer-name'
import type { AgreedSheet } from '../../../../lib/agreed-grid/schema'
import type { AddressShown } from '@nexus/factory-domain/parties/address-approval'
import type { ApiClient } from '../../../../lib/api/client'
import type { Locale } from '../../../../lib/i18n/locales'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { readAgreed } from '../../../finance/agreed-prices/api'
import { getOrder, type Order } from '../api'
import { keepAgreedPrices } from '../keep-agreed'
import { useFlowWords } from '../record/flow-words'
import { readStyleChoices } from './api'
import { codeNowOf, needsOf, priceOf } from './model'
import { addressesNamed, unreadAddressesOf } from '../draft/new-addresses'
import { keepOf, newAddressesOf, newLinesAsked, newLinesBodyOf, newLinesProblemOf, newLinesWhyOf, waitingOf } from './new-lines'
import { confirmNewLines, readNewLines, refuseNewLine, type NewLine, type NewLinesBody, type NewLinesConfirmed, type NewLinesRead } from './new-lines-api'
import { useConfirmLines } from './use-lines'
import type { NewLinesActions, NewLinesModel } from './view/ConfirmNewLinesView'
import type { StyleChoice } from './view/ConfirmLines'
import type { LineWhy, SentLines } from './why'

/** A Confirm as it went: its body, which line stands at each place of it, and the prices to keep as the agreed ones (D6). */
interface SentConfirm {
  readonly body: NewLinesBody
  readonly sent: SentLines
  readonly keep: readonly { readonly askId: string; readonly price: string }[]
}
/** What a Confirm did, for the words after it. `kept`: the prices to keep as agreed; null: none was ticked. */
export interface NewLinesDone {
  readonly confirmed: NewLinesConfirmed['confirmed']
  readonly kept: boolean | null
}

const NO_LINES: readonly NewLine[] = []

/**
 * Session 2 PR 4 (O1, D3, D6, D7; design 4w) — the Confirm window of new lines: the order, the lines that still wait for an answer, what is
 * typed on them (confirm-row/use-lines), one Confirm for all of them and "Refuse…" for one. The server asks the customer to accept a higher
 * total by itself. A price ticked "Keep … as the agreed price" goes to the customer's sheet once the line is in the order, by today's route;
 * if that fails the line stays confirmed, and it is said.
 */
export function useNewLines(input: {
  readonly api: ApiClient
  readonly orderId: string
  /** The lines the window was opened for. */
  readonly ids: readonly string[]
  readonly companyId: string | null
  readonly permissions: readonly string[]
  readonly locale: Locale
  readonly onConfirmed: (done: NewLinesDone) => void
  /** A line was refused; `left`: how many of the window's lines still wait. */
  readonly onRefused: (left: number) => void
}): { readonly model: NewLinesModel; readonly actions: NewLinesActions } {
  const { api, orderId, companyId, permissions, locale } = input
  const f = useFlowWords()
  const [order, setOrder] = useState<Order | null>(null)
  const [read, setRead] = useState<NewLinesRead | null>(null)
  const [styles, setStyles] = useState<readonly StyleChoice[] | null>(null)
  const [sheet, setSheet] = useState<AgreedSheet | null>(null)
  const [unread, setUnread] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [why, setWhy] = useState<readonly LineWhy[]>([])
  const [anyway, setAnyway] = useState<({ readonly warnings: readonly OverrideWarning[] } & SentConfirm) | null>(null)
  /** The addresses a refusal asked to read (as they were then), and that it did. */
  const [late, setLate] = useState<readonly AddressShown[]>([])
  const [readAddress, setReadAddress] = useState(false)
  const [refusing, setRefusing] = useState<NewLinesModel['refusing']>(null)
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({})
  const seesPrices = permissions.includes('money.price')
  const mayKeep = seesPrices && permissions.includes('pricelists.manage') && permissions.includes('pricelists.view')

  const load = useCallback(
    (signal?: AbortSignal) => {
      setUnread(false)
      return Promise.all([getOrder(api, orderId, signal), readNewLines(api, orderId, signal)]).then(
        ([now, lines]) => {
          setOrder(now)
          setRead(lines)
          setLate([])
        },
        () => (signal?.aborted ? undefined : setUnread(true)),
      )
    },
    [api, orderId],
  )
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [load])

  const customerId = order?.partyId ?? null
  // An agreed price is in euro and before the tax: on another order none is offered.
  const agreedHere = mayKeep && order?.priceBasis === 'NET' && order.currency === 'EUR'
  useEffect(() => {
    if (customerId === null) return
    const abort = new AbortController()
    readStyleChoices(api, customerId, abort.signal).then(setStyles, () => (abort.signal.aborted ? undefined : setStyles([])))
    if (agreedHere) readAgreed(api, { partyId: customerId }, abort.signal).then((answer) => setSheet(answer.sheets.find((found) => found.party.id === customerId) ?? null), () => undefined)
    return () => abort.abort()
  }, [api, customerId, agreedHere])

  const idsKey = input.ids.join(' ')
  const asked = useMemo(() => (read ? waitingOf(read.asks, idsKey.split(' ')) : NO_LINES), [read, idsKey])
  const asks = useMemo(() => newLinesAsked(asked), [asked])
  const lines = useConfirmLines({ api, companyId: order?.companyId ?? companyId, customerId, asks, mayMake: read?.mayMakeProducts ?? false, locale })
  const { entries, facts } = lines

  /** The lines whose price can be kept as the agreed one, and the tick now: on when the product has no agreed price yet (D6). */
  const keeps = useMemo(
    () =>
      Object.fromEntries(
        asked.flatMap((line, index) => {
          const keep = keepOf(line, asks[index]!, entries, sheet)
          return keep ? [[line.id, { on: ticks[line.id] ?? keep.startsOn, price: priceOf(entries.lines[line.id]!.unitPrice)! }]] : []
        }),
      ),
    [asked, asks, entries, sheet, ticks],
  )
  const addresses = useMemo(() => newAddressesOf(asked, late), [asked, late])
  const held = asks.map((ask) => ({ id: ask.id, needs: needsOf(ask, entries, facts) })).find((entry) => entry.needs.length > 0) ?? null

  const latest = useRef({ ...input, asked, asks, entries, facts, keeps, held, addresses, sheet, busy, f, mayAnswer: false, openLines: lines.open })
  latest.current = { ...input, asked, asks, entries, facts, keeps, held, addresses, sheet, busy, f, mayAnswer: read?.mayAnswer ?? false, openLines: lines.open }

  const run = useCallback(
    async (confirm: SentConfirm, override?: OverrideInput) => {
      setBusy(true)
      setFailed(null)
      setWhy([])
      try {
        const { confirmed } = await confirmNewLines(api, orderId, override ? { ...confirm.body, override } : confirm.body)
        const keep = confirm.keep.map(({ askId, price }) => ({ lineId: confirmed.lines.find((line) => line.askId === askId)?.lineId ?? '', price }))
        const { sheet: agreed } = latest.current
        // The order is read again: the lines just confirmed, and their pieces, are in it only now.
        const kept = keep.length === 0 || agreed === null ? null : await getOrder(api, orderId).then(async (now) => (await keepAgreedPrices(api, now, agreed, keep)).length === 0, () => false)
        setAnyway(null)
        latest.current.onConfirmed({ confirmed, kept })
      } catch (error) {
        const warnings = overrideWarningsOf(error)
        const now = latest.current
        // An address nobody read, or one that changed since: the lines are read again, it stands above the button, and the next press is its yes.
        const unread = unreadAddressesOf(error)
        setReadAddress(unread.length > 0)
        if (unread.length > 0) setLate(unread)
        const problem = warnings || unread.length > 0 ? null : newLinesProblemOf(error)
        const reasons = warnings ? [] : newLinesWhyOf(error, confirm.sent, now.asked, now.asks.map((ask) => ({ id: ask.id, seq: null, code: codeNowOf(ask, now.entries, now.facts) })), now.f)
        setBusy(false)
        setAnyway(warnings ? { warnings, ...confirm } : null)
        setFailed(problem)
        setWhy(reasons)
        // A line that went as it is and was refused asks its product and colour after all.
        now.openLines(reasons.flatMap((reason) => (reason.lineId === null ? [] : [reason.lineId])))
        if (problem === 'cn.changed' || unread.length > 0) void load()
      }
    },
    [api, orderId, load],
  )

  const actions = useMemo(
    (): NewLinesActions => ({
      lines: lines.actions,
      onReadAgain: () => void load(),
      onKeep: (askId, on) => setTicks((now) => ({ ...now, [askId]: on })),
      onSend: () => {
        const now = latest.current
        if (now.busy || now.held || !now.mayAnswer || now.asks.length === 0) return
        const { body, sent } = newLinesBodyOf(now.asked, now.asks, now.entries, now.facts, now.permissions.includes('money.price'))
        void run({ body: { ...body, ...addressesNamed(now.addresses) }, sent, keep: Object.entries(now.keeps).flatMap(([askId, keep]) => (keep.on ? [{ askId, price: keep.price }] : [])) })
      },
      onAnyway: (override) => {
        if (anyway && !latest.current.busy) void run({ body: anyway.body, sent: anyway.sent, keep: anyway.keep }, override)
      },
      onAnywayClose: () => (latest.current.busy ? undefined : setAnyway(null)),
      onRefuse: (askId) => setRefusing(askId === null ? null : { askId, busy: false, failed: null }),
      onRefuseSend: (askId, reason) => {
        const line = latest.current.asked.find((found) => found.id === askId)
        if (!line) return
        setRefusing({ askId, busy: true, failed: null })
        refuseNewLine(api, orderId, line, reason).then(
          (answer) => {
            setRefusing(null)
            setRead(answer)
            setFailed(null)
            setWhy([])
            latest.current.onRefused(waitingOf(answer.asks, latest.current.ids).length)
          },
          (error: unknown) => {
            const problem = newLinesProblemOf(error)
            setRefusing({ askId, busy: false, failed: problem })
            if (problem !== 'cn.changed') return
            setFailed(problem) // answered meanwhile: its line and this small window go, the window behind says it
            void load()
          },
        )
      },
    }),
    [api, orderId, anyway, lines.actions, load, run],
  )
  return {
    model: {
      ready: order !== null && read !== null,
      unread,
      order,
      customer: order?.party ? customerNameOf(order.party) : null,
      asked,
      asks,
      entries,
      facts,
      coloursUnread: lines.unread,
      styles,
      seesPrices,
      mayAnswer: read?.mayAnswer ?? false,
      keeps,
      held,
      busy,
      failed,
      why,
      anyway: anyway?.warnings ?? null,
      refusing,
      addresses,
      readAddress,
    },
    actions,
  }
}
