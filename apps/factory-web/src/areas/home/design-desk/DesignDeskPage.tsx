'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import { AsksPassword } from '../../../lib/pdf/opens-here'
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
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'
import { useDeskSend } from './use-desk-send'
import type { DeskWork } from './work'
import { useCellFiles } from '../../../lib/files-cell/use-cell-files'
import { FILES_CELL_NS } from '../../../lib/files-cell/model'
// owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749): "Send the design for approval" at once — the order page's ONE send body and window.
import { useToast } from '@nexus/ui/components'
import { designAskBodyOf, flowProblemOf, maySendDesign } from '../../sales/orders/record/band/model'
import { bringDesignWords, designQuestion, useFlowWords } from '../../sales/orders/record/flow-words'
import { companyToday } from '../../sales/orders/model'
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
    <WithMessages namespaces={[DESK_NS, FILES_CELL_NS, 'orders', 'stock' /* the kit's unit words */]}>
      <DeskContainer />
    </WithMessages>
  )
}

/** The card names its files; no small picture is read before a file is opened. */
const NO_ROWS: readonly [] = []

function DeskContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(DESK_NS)
  const prefix = companyPrefix(session.company?.code ?? '')
  const [read, setRead] = useState<DesignDeskModel['read']>({ status: 'loading' })
  const [files, setFiles] = useState<DesignDeskModel['files']>(null) // a card's files window
  const [taking, setTaking] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [linkOnce, setLinkOnce] = useState<string | null>(null) // gh-s1-ask-links (E1): the design ask's link, once
  const [place, setPlace] = useState<string | null>(null)
  const [pages, setPages] = useState<string | null>(null)
  const [print, setPrint] = useState<string | null>(null) // owb-of-lm1: Print and start the work… (S3's window)
  const [mockup, setMockup] = useState<DeskMockup | null>(null) // owr-s2-5 (O6): the order's picture big
  const [clearing, setClearing] = useState<string | null>(null) // owr-s2-5 (O4): "It is clear now" running
  const [relaying, setRelaying] = useState<string | null>(null) // owr-s5-f1: "Ask the customer" running
  const [relayAnswer, setRelayAnswer] = useState<(FloorAnswering & { readonly orderId: string }) | null>(null) // owr-s5-f1: the answer window
  const words = (error: unknown): string => (isApiError(error) && error.message ? error.message : t('failed'))
  // ---- owr-s1-f12b: the design's send from an order's card (the order page's rule: designAskBodyOf; its "Do it anyway…" window) ----
  const office = useFlowWords()
  const { toast } = useToast()
  const [takingBack, setTakingBack] = useState<string | null>(null)
  // The designer's wall: a designer's own press gives the design to the office at once; the office looks first, then sends (one way to the customer).
  const designSend = useDesignSend({
    api,
    today: companyToday,
    onSent: ({ url, withOffice }) => {
      toast(t(withOffice ? 'design.withOffice' : 'design.sent'), 'success') // P app.js:224 designAsk
      // gh-s1-ask-links (E1): no recipient here — the portal task, and the link once for the office to pass on.
      setLinkOnce(url)
      load()
    },
    onMoved: () => load(),
  })
  const recordOf = (card: DeskWork) => ({ type: card.kind === 'REQUEST' ? ('PortalOrderRequest' as const) : ('SalesOrder' as const), id: card.id })
  const nameOf = (card: DeskWork) => card.subject ?? card.number ?? t('asked.newOrder')
  const desk = useDeskSend({
    api,
    words: { gone: (name) => t('work.gone', { name }), takenBack: t('design.takenBack'), badFile: (why) => t(`work.bad.${why}`), floorFile: (name) => t('floor.fileSent', { name }), name: nameOf },
    bodyOf: async (card, fileId) => {
      await bringDesignWords()
      const record = recordOf(card)
      const language = card.language
      return designAskBodyOf({ orderId: record.id, recordType: record.type, number: card.number, pictureFileId: fileId, language, today: companyToday(), question: designQuestion })
    },
    noDesign: office('design.noPicture'),
    onLook: (card, { fileIds, saidNoAt }) => designSend.look({ record: recordOf(card), number: card.number, fileId: fileIds[0]!, others: fileIds.slice(1), saidNoAt: saidNoAt ?? null, language: card.language, customer: card.party, partyId: null, order: card.number ?? nameOf(card) }),
    // gh-s1-words-2 (glitch hunt 12-07, E8): the order page's words by kind, never the API's English.
    refused: (error) => {
      if (error instanceof AsksPassword) return { words: t('work.bad.password'), reread: false }
      const said = flowProblemOf(error, 'design.failed')
      return { words: office(said.key), reread: said.reread === true }
    },
    reload: () => load(),
  })
  /** "Take it back": the design waits no more; the office reads that it was taken back. */
  const takeBack = (waits: { readonly passId: string; readonly version: number }) => {
    if (takingBack) return
    setTakingBack(waits.passId)
    setProblem(null)
    designerContactApiOf(api)
      .takeBack({ id: waits.passId, version: waits.version })
      .then(() => toast(t('design.takenBack'), 'success'))
      .catch((error: unknown) => setProblem(words(error)))
      .finally(() => {
        setTakingBack(null)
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
  const { door } = useCellFiles(api, NO_ROWS)

  return (
    <>
    <DesignDeskView
      model={{ prefix, companyId: session.company?.id ?? null, read, pictures, mayPlace: mayPlaceCode(session.permissions), mayAnswer: mayAnswerFloor(session.permissions), mayPrint: mayPrintStart(session.permissions), seesPrices: seesPrices(session.permissions) /* gh-b-45 */, answer: desk.answer, drafts: desk.drafts, files, fileDoor: door, taking, problem, linkOnce, place, pages, print, mockup, clearing, relaying, relayAnswer, maySend: maySendDesign(session.permissions), takingBack }}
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
        onAnswerOpen: desk.openAnswer,
        onAnswerWords: (words) => desk.changeAnswer({ words }),
        onAnswerFile: (file) => desk.changeAnswer({ file }),
        onAnswerSend: () => {
          const row = read.status === 'ready' ? read.value.floor.find((one) => one.callId === desk.answer?.callId) : undefined
          if (row) void desk.sendAnswer(row)
        },
        onAnswerClose: desk.closeAnswer,
        onFile: (card, file) => desk.drop(card.key, file),
        onWords: (card, words) => desk.say(card.key, words),
        onSend: (card) => void desk.send(card),
        onFiles: setFiles,
        // One after the other: a zip waits for the server, the first file does not.
        onDownloadAll: (card) => {
          setProblem(null)
          void card.files.reduce((before, file) => before.then(() => door.onDownload?.({ ...file, status: 'AVAILABLE' })), Promise.resolve() as Promise<void>).catch(() => setProblem(t('work.downloadFailed')))
        },
        onPlace: (orderId) => setPlace(orderId),
        onPages: (orderId, saved) => {
          setPages(orderId)
          if (saved) void load()
        },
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
        onTakeBack: (waits) => takeBack(waits),
      }}
    />
    {designSend.windows}
    </>
  )
}
