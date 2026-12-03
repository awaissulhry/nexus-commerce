'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { WithMessages } from '../../../record-panels/i18n'
import { answerAsk, readDesk, takeAsk } from './api'
import { floorAskOfDeskRow, mayAnswerFloor, mayPlaceCode, mayPrintStart, type DeskMockup } from './model'
// owr-s5-f1 (FLOOR finish audit row 1; P fplus.js:176-180, :235-238): the order page's own two acts on a floor ask, on the desk.
import { askFloorCustomer, giveFloorAnswer } from '../../sales/orders/record/production/use-floor-asks'
import { answerProblemOf, type FloorAnswering } from '../../sales/orders/record/production/floor-asks'
import { writeProblem } from '../../sales/orders/model'
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'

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
  const [place, setPlace] = useState<string | null>(null)
  const [print, setPrint] = useState<string | null>(null) // owb-of-lm1: Print and start the work… (S3's window)
  const [mockup, setMockup] = useState<DeskMockup | null>(null) // owr-s2-5 (O6): the order's picture big
  const [clearing, setClearing] = useState<string | null>(null) // owr-s2-5 (O4): "It is clear now" running
  const [relaying, setRelaying] = useState<string | null>(null) // owr-s5-f1: "Ask the customer" running
  const [relayAnswer, setRelayAnswer] = useState<(FloorAnswering & { readonly orderId: string }) | null>(null) // owr-s5-f1: the answer window
  const words = (error: unknown): string => (isApiError(error) && error.message ? error.message : t('failed'))

  const load = useCallback(
    (signal?: AbortSignal) => {
      readDesk(api, signal)
        .then((value) => setRead({ status: 'ready', value }))
        .catch((error: unknown) => {
          if (signal?.aborted) return
          setRead({ status: 'failed', problem: isApiError(error) && error.message ? error.message : t('failed') })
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
  const pictures = useMemo(() => pictureReader(api), [api])

  return (
    <DesignDeskView
      model={{ prefix, companyId: session.company?.id ?? null, read, pictures, mayPlace: mayPlaceCode(session.permissions), mayAnswer: mayAnswerFloor(session.permissions), mayPrint: mayPrintStart(session.permissions), answer, taking, problem, place, print, mockup, clearing, relaying, relayAnswer }}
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
      }}
    />
  )
}
