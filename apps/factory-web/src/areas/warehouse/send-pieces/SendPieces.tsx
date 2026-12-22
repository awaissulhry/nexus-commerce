'use client'

import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../record-panels/i18n'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { addLabelFile } from '../pack-window/api'
import { stoppedOf } from '../leaving/model'
import { BorderPapers } from '../papers-needed/BorderPapers'
import { PAPERS_NS } from '../papers-needed/model'
import { makeCustomsPaper, piecesPapers, readPieces, sendPieces, takePiecesBack, type Pieces, type Sent } from './api'
import { bodyOf, crossesBorder, draftOf, piecesHeld, piecesProblem, PIECES_NS, withWeight, type PiecesDraft, type PiecesProblem } from './model'
import { SendPiecesView } from './view/SendPiecesView'

/**
 * "Send pieces…": one piece out of our warehouse to one rider, the others stay. The pieces, to whom, who brings it, one press; the
 * courier's label and the delivery note open as one PDF, and the message has Undo. Mounted only while open.
 */
export function SendPieces({ shipmentId, onClose, onDone }: { readonly shipmentId: string; readonly onClose: () => void; readonly onDone?: () => void }): ReactElement {
  return (
    <WithMessages namespaces={[PIECES_NS, PAPERS_NS]}>
      <Window {...{ shipmentId, onClose, onDone }} />
    </WithMessages>
  )
}

function Window({ shipmentId, onClose, onDone }: { readonly shipmentId: string; readonly onClose: () => void; readonly onDone?: () => void }): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(PIECES_NS)
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const [facts, setFacts] = useState<Pieces | null>(null)
  const [draft, setDraft] = useState<PiecesDraft | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [problem, setProblem] = useState<PiecesProblem | null>(null)
  const [busy, setBusy] = useState(false)
  /** The papers of the law stop it: named with who makes them; or a reason passes them, asked once. */
  const [lawMissing, setLawMissing] = useState(false)
  const [ask, setAsk] = useState<readonly OverrideWarning[] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [pictures] = useState(() => pictureReader(api))
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)
  /** A label sent to the store once is not sent again when the press is repeated. */
  const label = useRef<{ readonly file: File; readonly id: string } | null>(null)

  const load = useCallback(() => {
    setReadFailed(false)
    readPieces(api, shipmentId).then(
      (next) => {
        setFacts(next)
        setDraft(draftOf(next, locale))
      },
      () => setReadFailed(true),
    )
  }, [api, locale, shipmentId])
  useEffect(() => load(), [load])

  const held = facts && draft ? piecesHeld(facts, draft) : null

  const press = async (override?: OverrideInput) => {
    if (!facts || !draft || held || busy) return
    setBusy(true)
    setProblem(null)
    setLawMissing(false)
    setAsk(null)
    let sent: Sent | null = null
    let failed: unknown = null
    let noInvoice: PiecesProblem | null = null
    const run = async (): Promise<Uint8Array> => {
      if (file && label.current?.file !== file) label.current = { file, id: await addLabelFile(api, shipmentId, file) }
      const body = { ...bodyOf(facts, draft, file ? label.current!.id : null), ...(override ? { override } : {}) }
      const text = JSON.stringify(body)
      if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
      sent = await sendPieces(api, shipmentId, body, key.current.key)
      // Over a customs border, and the reader makes our customs papers: the invoice is made in the same press and printed with the rest.
      if (facts.customs.mine && crossesBorder(facts, draft)) await makeCustomsPaper(api, sent.partId, 'customs-invoice').catch((error: unknown) => (noInvoice = piecesProblem(error)))
      return piecesPapers(api, sent.partId)
    }
    const printed = facts.note || file !== null
    try {
      if (printed) await openPdfWhenMade(run, `${facts.shipment.number}.pdf`)
      else await run().catch((error: unknown) => (sent ? undefined : Promise.reject(error)))
    } catch (error) {
      failed = error
    } finally {
      setBusy(false)
    }
    const done = sent as Sent | null
    if (!done) {
      const stopped = stoppedOf(failed)
      if (stopped.kind === 'papers') return setLawMissing(true)
      if (stopped.kind === 'ask' && !stopped.unpaid) return setAsk(stopped.warnings)
      const said = piecesProblem(failed)
      setProblem(said)
      if (said.reload) load()
      return
    }
    // Over a customs border: what became of its customs invoice, or who still makes it.
    const missing = noInvoice as PiecesProblem | null
    const border = !crossesBorder(facts, draft) ? null : missing ? `${t('customs.notMade')} ${missing.detail ?? t(missing.key)}` : facts.customs.mine ? null : t('customs.after')
    // It left, whatever became of the print; Undo takes all of it back.
    onDone?.()
    onClose()
    const words = [t(done.left > 0 ? 'done.sent' : 'done.last', { count: done.pieces, left: t('pieces', { count: done.left }) }), done.note ? t('done.note', { number: done.note }) : null, failed ? t('done.notOpened') : null, border].filter(Boolean).join(' ')
    doneWithUndo({
      message: words,
      undo: async (undoKey) => void (await takePiecesBack(api, done.partId, t('back.undo'), undoKey)),
      undone: t('done.undone', { count: done.pieces }),
      refusal: (error) => {
        const why = piecesProblem(error)
        return why.detail ?? t(why.key)
      },
      onAnswer: () => onDone?.(),
    })
  }

  return (
    <>
    <DoItAnywayWindow open={ask !== null} onClose={() => setAsk(null)} warnings={ask ?? []} act={{ words: t('act.send'), busy, run: (override: OverrideInput) => void press(override) }} />
    <SendPiecesView
      model={{ facts, draft, readFailed, held, busy, problem, file: file?.name ?? null, pictures, law: lawMissing ? <BorderPapers shipmentId={shipmentId} prefix={session.company ? companyPrefix(session.company.code) : ''} law /> : null }}
      actions={{
        onClose: () => (busy ? undefined : onClose()),
        onRetry: load,
        onDraft: (next) => {
          setProblem(null)
          setDraft(facts ? withWeight(facts, next, locale) : next)
        },
        onFile: setFile,
        onSend: () => void press(),
      }}
    />
    </>
  )
}
