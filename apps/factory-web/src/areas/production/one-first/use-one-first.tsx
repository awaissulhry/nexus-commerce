'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OldPiece } from '@nexus/factory-domain/production/one-first/rules'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { ActKeys } from '../../../lib/team-hand/act-keys'
import { useUndo } from '../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { PrintSheet } from '../../sales/orders/record/print/sheet/PrintSheet'
import { usePrintUndo } from '../../sales/orders/record/print/use-print-undo'
import { undoLost } from '../../../lib/undo/model'
import { makeOneFirst, makeTheRest, readOneFirst, takeBackFirst, type OneFirst } from './api'
import { NEWER, offerOf, ONE_FIRST_NS, pickFor, samePick, stopsSaid, type Pick } from './model'
import { OneFirstWindow } from './view/OneFirstWindow'

/**
 * "Make one first" for any page that shows an order (Production › Now, the order's page): `open(orderId)` asks which piece, makes it, prints its
 * papers and says it with its Undo; `makeRest(order)` starts everything else in one press and prints it. Draw `element` once on the page; the
 * catalogue `production-one-first` stands in the page's messages.
 */
export interface OneFirstDoor {
  /** `another`: in place of this piece. */
  readonly open: (orderId: string, another?: string) => void
  /** `withoutYes`: also what still waits for the customer's yes (the press asks why). `words`: the button's own words, for the window that asks. */
  readonly makeRest: (order: { readonly id: string; readonly number: string }, withoutYes?: boolean, words?: string) => void
  readonly busy: boolean
  /** Why "Make the rest" stopped, one sentence each (the window of the first piece says its own). */
  readonly stops: readonly string[]
  readonly element: ReactNode
}

interface Paper {
  readonly orderId: string
  readonly printId: string | null
  readonly firstPieceId: string | null
  readonly said: () => void
}

export function useOneFirst({ onChanged }: { readonly onChanged: () => void }): OneFirstDoor {
  const api = useOfficeApi()
  const t = useT(ONE_FIRST_NS)
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const saidPrint = usePrintUndo(onChanged)
  const { toast } = useToast()
  const [orderId, setOrderId] = useState<string | null>(null)
  const [offer, setOffer] = useState<OneFirst | null>(null)
  const [pick, setPick] = useState<Pick | null>(null)
  const [old, setOld] = useState<OldPiece | null>(null)
  /** The piece that another one is made in place of; null: it is the first of its product. */
  const [another, setAnother] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stops, setStops] = useState<readonly string[]>([])
  const [held, setHeld] = useState<{ readonly words: string; readonly warnings: readonly OverrideWarning[]; readonly go: (override: OverrideInput) => void } | null>(null)
  const [paper, setPaper] = useState<Paper | null>(null)
  const keys = useRef(new ActKeys())
  const changed = useRef(onChanged)
  changed.current = onChanged

  useEffect(() => {
    if (!orderId) return
    const controller = new AbortController()
    readOneFirst(api, orderId, controller.signal)
      .then((answer) => {
        setOffer(answer)
        const open = offerOf(answer, another)
        const fate = !open.piece ? null : open.piece.another.counts ? 'COUNTS' : 'OUT'
        setOld(fate)
        setPick(pickFor(open, fate, samePick(open)))
      })
      .catch(() => (controller.signal.aborted ? undefined : setStops([t('failed')])))
    return () => controller.abort()
  }, [another, api, orderId, t])

  /** One press: the same key after a lost answer; the warnings that may be passed in the one window; what stops it in the server's words. */
  const press = useCallback(
    async <T,>(name: string, body: Readonly<Record<string, unknown>>, words: string, send: (key: string, override: OverrideInput | null) => Promise<T>, done: (answer: T) => void, override: OverrideInput | null = null): Promise<void> => {
      const request = keys.current.keyed({ method: 'POST' as const, path: name, body: { ...body, override }, schema: undefined as never })
      setBusy(true)
      setStops([])
      try {
        const answer = await send(request.idempotencyKey, override)
        keys.current.answered(request, false)
        setHeld(null)
        done(answer)
      } catch (error) {
        const lost = undoLost(error)
        keys.current.answered(request, lost)
        const warnings = overrideWarningsOf(error)
        if (warnings) {
          const codes = [...new Set([...(override?.codes ?? []), ...warnings.map((warning) => warning.code)])]
          return setHeld({ words, warnings, go: (next) => void press(name, body, words, send, done, { ...next, reason: next.reason || (override?.reason ?? ''), codes }) })
        }
        setHeld(null)
        const said = stopsSaid(error, locale)
        setStops(said?.map((one) => (one === NEWER ? t('newer') : one)) ?? [t(lost ? 'lost' : 'failed')])
        // Somebody was faster: the page shows theirs.
        if (said?.includes(NEWER)) changed.current()
      } finally {
        setBusy(false)
      }
    },
    [locale, t],
  )

  const make = () => {
    if (!orderId || !offer || !pick) return
    const body = { ...pick, version: offer.order.version, ...(old && another ? { another: { pieceId: another, old } } : {}) }
    void press('one-first', { orderId, ...body }, t('make'), (key, override) => makeOneFirst(api, orderId, body, override, key), (answer) => {
      setOrderId(null)
      onChanged()
      // Its papers first; the message comes when they are closed (an open sheet covers it).
      // In place of another one there is no way back (the window said so): what the customer said to that one stands.
      const message = t('said.made', { order: offer.order.number, size: pick.size })
      const said = () => {
        if (old) return toast(message, 'success')
        doneWithUndo({
          message,
          undo: async (key) => void (await takeBackFirst(api, answer.piece.id, key)),
          refusal: (error) => stopsSaid(error, locale)?.find((one) => one !== NEWER) ?? null,
          onAnswer: onChanged,
        })
      }
      if (answer.basket) setPaper({ orderId, printId: null, firstPieceId: answer.piece.id, said })
      else said()
    })
  }

  const makeRest = (order: { readonly id: string; readonly number: string }, withoutYes = false, words = t('rest')) =>
    void press('make-the-rest', { orderId: order.id, withoutYes }, words, (key, override) => makeTheRest(api, order.id, withoutYes, override, key), (answer) => {
      onChanged()
      // Its papers first, then the message with its Undo: this start alone, the other parts of the order go on.
      setPaper({ orderId: order.id, printId: answer.printId, firstPieceId: null, said: () => saidPrint({ orderId: order.id, printId: answer.printId, departments: [], cards: answer.baskets > 0 }) })
    })

  return {
    open: (id, again) => {
      setOld(null)
      setAnother(again ?? null)
      setOffer(null)
      setPick(null)
      setStops([])
      setOrderId(id)
    },
    makeRest,
    busy,
    stops: orderId ? [] : stops,
    element: (
      <>
        {orderId ? <OneFirstWindow model={{ offer, another, pick, busy, stops, refusal: !another && offer?.refusal ? offer.refusal[locale === 'it' ? 'it' : 'en'] : null, old }} actions={{ onPick: setPick, onOld: (next) => {
          setOld(next)
          if (offer) setPick((current) => pickFor(offerOf(offer, another), next, current))
        }, onMake: make, onClose: () => setOrderId(null) }} /> : null}
        {held ? <DoItAnywayWindow open onClose={() => setHeld(null)} warnings={held.warnings} act={{ words: held.words, run: held.go, busy }} /> : null}
        {paper ? (
          <PrintSheet
            api={api}
            orderId={paper.orderId}
            printId={paper.printId}
            firstPieceId={paper.firstPieceId}
            onClose={() => {
              paper.said()
              setPaper(null)
            }}
          />
        ) : null}
      </>
    ),
  }
}
