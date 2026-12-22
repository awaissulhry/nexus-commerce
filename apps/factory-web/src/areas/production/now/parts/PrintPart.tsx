'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useScopedT, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { printAgain, printSheet, printStartPreview, type AgainReason, type SheetCard } from '../../../sales/orders/record/print/api'
import { againBodyOf, againCardsOf, againDoneOf, againHeldOf, againPagesOf, PRINT_NS, type AgainForm, type AgainPage } from '../../../sales/orders/record/print/model'
import { PrintSheet } from '../../../sales/orders/record/print/sheet/PrintSheet'
import { readProblem, writeProblem } from '../../../warehouse/shipments/model'
import type { NowBasket } from '../api'
import { PrintPane } from '../view/PrintPane'

/**
 * Production › Now › Print again…: the cards of the ticked baskets and the design pages of what they are, with one reason. The command and the
 * sheet are the ones of the order page's "Print again" window (the same codes; nothing starts). An order never printed has nothing to print
 * again and says so. A print has no way back, so nothing here says Undo.
 */
export function PrintPart(props: { readonly orderId: string; readonly baskets: readonly NowBasket[]; readonly onChanged: () => void }) {
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Part {...props} />
    </WithMessages>
  )
}

interface Offer {
  readonly printed: boolean
  readonly pages: readonly AgainPage[]
  readonly cards: readonly SheetCard[]
}

function Part({ orderId, baskets, onChanged }: { readonly orderId: string; readonly baskets: readonly NowBasket[]; readonly onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useT('print-start')
  const say = useScopedT('print-start')
  const { toast } = useToast()
  const [offer, setOffer] = useState<Offer | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [withCards, setWithCards] = useState(true)
  const [withPages, setWithPages] = useState(false)
  const [reason, setReason] = useState<AgainReason | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [printed, setPrinted] = useState<{ readonly id: string; readonly words: string } | null>(null)
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setOffer(null)
    setProblem(null)
    printStartPreview(api, orderId, controller.signal)
      .then(async (preview) => {
        const printedOnce = preview.printedAt !== null
        const sheet = printedOnce ? await printSheet(api, orderId, null, controller.signal) : null
        if (!controller.signal.aborted) setOffer({ printed: printedOnce, pages: againPagesOf(preview.pages), cards: againCardsOf(sheet?.cards ?? []) })
      })
      .catch((error: unknown) => (controller.signal.aborted ? undefined : setProblem(say(`shipments:${readProblem(error)}`))))
    return () => controller.abort()
  }, [api, orderId, say])

  const mine = useMemo(() => {
    const ids = new Set(baskets.map((basket) => basket.bundleId))
    const cards = (offer?.cards ?? []).filter((card) => ids.has(card.bundleId))
    const lines = new Set(cards.map((card) => card.salesOrderLineId))
    return { cards, pages: (offer?.pages ?? []).filter((page) => lines.has(page.salesOrderLineId)) }
  }, [baskets, offer])
  const form: AgainForm = { pages: new Set(withPages ? mine.pages.map((page) => page.key) : []), cards: new Set(withCards ? mine.cards.map((card) => card.bundleId) : []), reason, note }
  const held = againHeldOf({ may: true, form, busy })

  const print = async () => {
    const body = held ? null : againBodyOf(form, mine.pages, mine.cards)
    if (!body) return
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const answer = await printAgain(api, orderId, body, key.current.key)
      setPrinted({ id: answer.printId, words: againDoneOf(answer, t) })
    } catch (error) {
      const said = writeProblem(error)
      setProblem(said.detail ?? say(`shipments:${said.key}`))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PrintPane
        model={{ state: offer === null ? (problem ? 'failed' : 'reading') : !offer.printed || mine.cards.length === 0 ? 'none' : 'ready', cards: mine.cards.length, pages: mine.pages.length, withCards, withPages, reason, note, held: held ? t(held.key, held.params) : null, busy, problem }}
        actions={{ onCards: setWithCards, onPages: setWithPages, onReason: setReason, onNote: setNote, onPrint: () => void print() }}
      />
      {printed ? (
        <PrintSheet
          api={api}
          orderId={orderId}
          printId={printed.id}
          onClose={() => {
            toast(printed.words, 'success')
            setPrinted(null)
            setReason(null)
            key.current = null
            onChanged()
          }}
        />
      ) : null}
    </>
  )
}
