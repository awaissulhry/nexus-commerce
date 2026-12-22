'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { withPdfPages } from '../../../lib/record-picture/pdf-pages'
import { WithMessages } from '../../../record-panels/i18n'
import { answerAsk, readDesk, takeAsk } from './api'
import { floorAskOfDeskRow, mayAnswerFloor, mayPlaceCode, mayPrintStart, movesDesk, seesPrices, type DeskMockup } from './model'
import { useLiveChanges } from '../../../record-panels/live' // gh-s1-desk (E6)
// owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:176-180, :235-238): the order page's own two acts on a floor ask, on the desk.
import { askFloorCustomer, giveFloorAnswer } from '../../sales/orders/record/production/use-floor-asks'
import { answerProblemOf, type FloorAnswering } from '../../sales/orders/record/production/floor-asks'
import { writeProblem } from '../../sales/orders/model'
import { DESK_NS, DesignDeskView, type DesignDeskModel, type DeskSendCard } from './view/DesignDeskView'
// owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749): "Send the design for approval" at once — the order page's ONE send body and window.
import { useToast } from '@nexus/ui/components'
import { askApproval } from '../../../record-panels/approvals/api'
import { designAskBodyOf, flowProblemOf, maySendDesign } from '../../sales/orders/record/band/model'
import { flowWordsFor, useFlowWords } from '../../sales/orders/record/flow-words'
import { romeToday } from '../../sales/orders/model'
import { useDesignSend } from '../../_shared/design-look/use-design-send' // the look, then the send
import { designerContactApiOf } from '../../../lib/designer-contact/api'

/**
 * Home › Design desk (owb-of7 step 1; replaces the base's stub page) — the container: the desk read (`GET /design-desk`, owb-of2), the
 * floor's two acts (S5's call acts on today's routes), the pictures' batch read, Place the scan code… open. Rights: the page row is
 * `orders.view.own` (the designer; the owner by every()); the read lists only orders the reader may see.
 * owr-s2-5: Mockup (the order's picture big) and "It is clear now" (a "Design not clear" ask answered, then the desk read again).
 */
export function DesignDeskPage() {
  return (
    <WithMessages namespaces={[DESK_NS, 'orders', 'stock' /* the kit's unit words */]}>
      <DeskContainer />
    </WithMessages>
  )
}

function DeskContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(DESK_NS)
  const prefix = companyPrefix(session.company?.code ?? '')
  const [read, setRead] = useState<DesignDeskModel['read']>({ status: 'loading' })
  const [answer, setAnswer] = useState<DesignDeskModel['answer']>(null)
  const [taking, setTaking] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [linkOnce, setLinkOnce] = useState<string | null>(null) // gh-s1-ask-links (E1): the design ask's link, once
  const [place, setPlace] = useState<string | null>(null)
  const [print, setPrint] = useState<string | null>(null) // owb-of-lm1: Print and start the work… (S3's window)
  const [mockup, setMockup] = useState<DeskMockup | null>(null) // owr-s2-5 (O6): the order's picture big
  const [clearing, setClearing] = useState<string | null>(null) // owr-s2-5 (O4): "It is clear now" running
  const [relaying, setRelaying] = useState<string | null>(null) // owr-s5-f1: "Ask the customer" running
  const [relayAnswer, setRelayAnswer] = useState<(FloorAnswering & { readonly orderId: string }) | null>(null) // owr-s5-f1: the answer window
  const words = (error: unknown): string => (isApiError(error) && error.message ? error.message : t('failed'))
  // ---- owr-s1-f12b: the design's send from an order's card (the order page's rule: designAskBodyOf; its "Do it anyway…" window) ----
  const office = useFlowWords()
  const { toast } = useToast()
  const [sending, setSending] = useState<string | null>(null)
  // The designer's wall: a designer's own press gives the design to the office at once; the office looks first, then sends (one way to the customer).
  const designSend = useDesignSend({
    api,
    today: romeToday,
    onSent: ({ url, withOffice }) => {
      toast(t(withOffice ? 'design.withOffice' : 'design.sent'), 'success') // P app.js:224 designAsk
      // gh-s1-ask-links (E1): no recipient here — the portal task, and the link once for the office to pass on.
      setLinkOnce(url)
      load()
    },
    onMoved: () => load(),
  })
  const sendDesign = (card: DeskSendCard) => {
    if (sending) return
    setProblem(null)
    setLinkOnce(null)
    // owr-s1-r5-3: a Draft / Sent order's card asks on its request (a draft has no number yet: the words name the order without one).
    const record = { type: card.record === 'REQUEST' ? ('PortalOrderRequest' as const) : ('SalesOrder' as const), id: card.orderId }
    if (!card.toOffice) return designSend.look({ record, number: card.number, fileId: card.send.pictureFileId, language: card.send.language, customer: card.customer, partyId: null, order: card.number })
    setSending(card.orderId)
    const say = flowWordsFor(card.send.language, 'outside')
    askApproval(api, designAskBodyOf({ orderId: record.id, recordType: record.type, number: card.number, pictureFileId: card.send.pictureFileId, language: card.send.language, today: romeToday(), question: (n) => say('design.question', { number: n }) }))
      .then((answer) => {
        toast(t(answer.request === null ? 'design.withOffice' : 'design.sent'), 'success')
        load()
      })
      .catch((error: unknown) => {
        // gh-s1-words-2 (glitch hunt 12-07, E8): the order page's words by kind, never the API's English; the desk reads itself again when
        // the order moved on or ended.
        const said = flowProblemOf(error, 'design.failed')
        setProblem(office(said.key))
        if (said.reread) load()
      })
      .finally(() => setSending(null))
  }
  /** "Take it back": the design waits no more; the office reads that it was taken back. */
  const takeBack = (waits: { readonly passId: string; readonly version: number }) => {
    if (sending) return
    setSending(waits.passId)
    setProblem(null)
    designerContactApiOf(api)
      .takeBack({ id: waits.passId, version: waits.version })
      .then(() => toast(t('design.takenBack'), 'success'))
      .catch((error: unknown) => setProblem(words(error)))
      .finally(() => {
        setSending(null)
        load()
      })
  }
  // ---- end owr-s1-f12b

  const load = useCallback(
    (signal?: AbortSignal) => {
      readDesk(api, signal)
        .then((value) => setRead({ status: 'ready', value }))
        .catch((error: unknown) => {
          if (signal?.aborted) return
          // gh-s1-desk (E6): a failed live re-read keeps the desk as last read; a failed first read says so.
          setRead((now) => (now.status === 'ready' ? now : { status: 'failed', problem: isApiError(error) && error.message ? error.message : t('failed') }))
        })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api],
  )
  useEffect(() => {
    const abort = new AbortController()
    load(abort.signal)
    return () => abort.abort()
  }, [load])
  // gh-s1-desk (glitch hunt 12-07, E6): the desk follows the live stream and the tab's resync (its fallback poll on a server without the
  // stream) — one read 700 ms after the last change, as the order page coalesces its parts.
  const soon = useRef<ReturnType<typeof setTimeout> | null>(null)
  const again = useCallback(() => {
    if (soon.current) clearTimeout(soon.current)
    soon.current = setTimeout(() => {
      soon.current = null
      load()
    }, 700)
  }, [load])
  useEffect(() => () => {
    if (soon.current) clearTimeout(soon.current)
  }, [])
  useLiveChanges({ onChange: (change) => (movesDesk(change.type) ? again() : undefined), onReconnect: again })
  const pictures = useMemo(() => withPdfPages(api, pictureReader(api)), [api]) // a design is often a PDF: its first page

  return (
    <>
    <DesignDeskView
      model={{ prefix, companyId: session.company?.id ?? null, read, pictures, mayPlace: mayPlaceCode(session.permissions), mayAnswer: mayAnswerFloor(session.permissions), mayPrint: mayPrintStart(session.permissions), seesPrices: seesPrices(session.permissions) /* gh-b-45 */, answer, taking, problem, linkOnce, place, print, mockup, clearing, relaying, relayAnswer, maySend: maySendDesign(session.permissions) /* owr-s1-f12b */, sending: sending ?? designSend.busy }}
      actions={{
        onRetry: () => {
          setRead({ status: 'loading' })
          load()
        },
        onTake: (callId) => {
          if (taking) return
          setTaking(callId)
          setProblem(null)
          takeAsk(api, callId)
            .then(() => load())
            .catch((error: unknown) => setProblem(words(error)))
            .finally(() => setTaking(null))
        },
        onAnswerOpen: (callId) => setAnswer({ callId, words: '', busy: false, failed: null }),
        onAnswerWords: (value) => setAnswer((now) => (now ? { ...now, words: value } : now)),
        onAnswerSend: () => {
          if (!answer || answer.busy) return
          setAnswer({ ...answer, busy: true, failed: null })
          answerAsk(api, answer.callId, answer.words)
            .then(() => {
              setAnswer(null)
              load()
            })
            .catch((error: unknown) => setAnswer((now) => (now ? { ...now, busy: false, failed: words(error) } : now)))
        },
        onAnswerClose: () => setAnswer((now) => (now?.busy ? now : null)),
        onPlace: (orderId) => setPlace(orderId),
        onPrint: (orderId) => setPrint(orderId),
        onMockup: (target) => setMockup(target),
        // "It is clear now": the floor's "Design not clear" ask is answered with no words (S5's solve, as Done — tell the worker).
        onClear: (callId) => {
          if (clearing) return
          setClearing(callId)
          setProblem(null)
          answerAsk(api, callId, '')
            .then(() => load())
            .catch((error: unknown) => setProblem(words(error)))
            .finally(() => setClearing(null))
        },
        // owr-s5-f1: "Ask the customer" — the factory's question in the order's chat (the order page's act); the row turns "With the customer".
        onAskCustomer: (row) => {
          if (relaying || !row.orderId) return
          setRelaying(row.callId)
          setProblem(null)
          askFloorCustomer(api, row.orderId, row.callId)
            .then(() => load())
            .catch((error: unknown) => {
              setProblem(words(error))
              load()
            })
            .finally(() => setRelaying(null))
        },
        // owr-s5-f1: "Give the answer to the floor…" — the order page's window; Give = the call answered, the worker reads it.
        onGiveOpen: (row) => {
          const ask = floorAskOfDeskRow(row)
          if (ask && row.orderId) setRelayAnswer({ ask, orderId: row.orderId, text: '', sending: false, problem: null })
        },
        onGiveText: (text) => setRelayAnswer((now) => (now ? { ...now, text, problem: null } : now)),
        onGiveSend: () => {
          const open = relayAnswer
          if (!open || open.sending) return
          const wrong = answerProblemOf(open.text)
          if (wrong) return setRelayAnswer({ ...open, problem: { key: `productionTab.floorAsks.answer.${wrong}` } })
          setRelayAnswer({ ...open, sending: true, problem: null })
          giveFloorAnswer(api, open.orderId, open.ask.callId, open.text.trim())
            .then(() => {
              setRelayAnswer(null)
              load()
            })
            .catch((error: unknown) => {
              setRelayAnswer((now) => (now && now.ask.callId === open.ask.callId ? { ...now, sending: false, problem: writeProblem(error) } : now))
              load()
            })
        },
        onGiveClose: () => setRelayAnswer((now) => (now?.sending ? now : null)),
        onSendDesign: (card) => sendDesign(card), // owr-s1-f12b
        onTakeBack: (waits) => takeBack(waits),
      }}
    />
    {designSend.windows}
    </>
  )
}
