'use client'

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useFollow } from '../../../lib/typed-cell/use-follow'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { pictureReader } from '../../../lib/record-picture/api'
import { useOfficeApi } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { addLabelFile } from '../pack-window/api'
import type { Passed } from '../leaving/door'
import { useDoor } from '../leaving/use-door'
import { PAPERS_NS } from '../papers-needed/model'
import { makeCustomsPaper, piecesPapers, readPieces, sendPieces, takePiecesBack, type Pieces, type Sent } from './api'
import { bodyOf, crossesBorder, draftOf, piecesHeld, piecesProblem, PIECES_NS, withWeight, type PiecesDraft, type PiecesProblem, freeOf } from './model'
import { SendPiecesView } from './view/SendPiecesView'

/**
 * "Send pieces…": one piece out of our warehouse to one rider, the others stay. The pieces, to whom, who brings it, one press; the
 * courier's label and the delivery note open as one PDF, and the message has Undo. Mounted only while open.
 */
export interface WholeBox {
  /** The customer's own label of it: it prints with the note instead of ours. */
  readonly labelFileId: string | null
  /** It can not go this way (the whole box is in a package): the caller says what stops it. */
  readonly onHeld: () => void
}

export function SendPieces({ shipmentId, packageId = null, whole = null, onClose, onDone }: { readonly shipmentId: string; /** The customer's package that waits for some of them. */ readonly packageId?: string | null; /** "Send on": all that is there goes, its note made in the same press. */ readonly whole?: WholeBox | null; readonly onClose: () => void; readonly onDone?: () => void }): ReactElement {
  return (
    <WithMessages namespaces={[PIECES_NS, PAPERS_NS]}>
      <Window {...{ shipmentId, packageId, whole, onClose, onDone }} />
    </WithMessages>
  )
}

function Window({ shipmentId, packageId, whole, onClose, onDone }: { readonly shipmentId: string; readonly packageId: string | null; readonly whole: WholeBox | null; readonly onClose: () => void; readonly onDone?: () => void }): ReactElement {
  const api = useOfficeApi()
  const t = useT(PIECES_NS)
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const [facts, setFacts] = useState<Pieces | null>(null)
  const [draft, setDraft] = useState<PiecesDraft | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [problem, setProblem] = useState<PiecesProblem | null>(null)
  const [busy, setBusy] = useState(false)
  /** All the door asks of these pieces, in one window. */
  const door = useDoor({ busy, act: t('act.print') })
  const [file, setFile] = useState<File | null>(null)
  const [pictures] = useState(() => pictureReader(api))
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)
  /** A label sent to the store once is not sent again when the press is repeated. */
  const label = useRef<{ readonly file: File; readonly id: string } | null>(null)

  const start = useRef(whole)
  const follow = useFollow<PiecesDraft>()
  const addresses = useRef<string | null>(null)
  /** `keep`: read again because somebody was faster; the pieces typed stay, the rest follows. */
  const load = useCallback((keep = false) => {
    setReadFailed(false)
    readPieces(api, shipmentId).then(
      (next) => {
        if (start.current && next.held) return start.current.onHeld()
        setFacts(next)
        const fresh = draftOf(next, locale, packageId, start.current !== null)
        // The address is kept as its place in the list: another list, and the same place may be another address. Then it is chosen anew.
        const list = JSON.stringify(next.addresses)
        const same = addresses.current === list
        addresses.current = list
        const merge = follow(fresh, keep)
        setDraft((typed) => {
          const kept = merge(typed)
          // Never more of a row than is still there.
          const pieces = kept.forPackage === null ? Object.fromEntries(next.goods.flatMap((row) => (kept.pieces[row.shipmentLineId] ? [[row.shipmentLineId, Math.min(freeOf(row), kept.pieces[row.shipmentLineId]!)]] : []))) : kept.pieces
          return { ...kept, pieces, to: same || kept.to === 'typed' ? kept.to : fresh.to }
        })
      },
      () => setReadFailed(true),
    )
  }, [api, locale, packageId, shipmentId])
  useEffect(() => load(), [load])

  const held = facts && draft ? piecesHeld(facts, draft) : null

  const press = async (passed: Passed = {}) => {
    if (!facts || !draft || held || busy) return
    setBusy(true)
    setProblem(null)
    let sent: Sent | null = null
    let failed: unknown = null
    let noInvoice: PiecesProblem | null = null
    const run = async (): Promise<Uint8Array> => {
      if (file && label.current?.file !== file) label.current = { file, id: await addLabelFile(api, shipmentId, file) }
      const own = bodyOf(facts, draft, file ? label.current!.id : (whole?.labelFileId ?? null))
      const overrides = [...new Set([...(own.overrides ?? []), ...(passed.overrides ?? [])])]
      const body = { ...own, ...(overrides.length > 0 ? { overrides } : {}), ...(passed.override ? { override: passed.override } : {}) }
      const text = JSON.stringify(body)
      if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
      sent = await sendPieces(api, shipmentId, body, key.current.key)
      // Over a customs border, and the reader makes our customs papers: the invoice is made in the same press and printed with the rest.
      if (facts.customs.mine && crossesBorder(facts, draft)) await makeCustomsPaper(api, sent.partId, 'customs-invoice').catch((error: unknown) => (noInvoice = piecesProblem(error)))
      return piecesPapers(api, sent.partId)
    }
    try {
      // There is always a paper: their label or ours with this address, and the note.
      await openPdfWhenMade(run, `${facts.shipment.number}.pdf`)
    } catch (error) {
      failed = error
    } finally {
      setBusy(false)
    }
    const done = sent as Sent | null
    if (!done) {
      if (door.ask(failed, { id: shipmentId, number: facts.shipment.number, gone: true, styleIds: facts.goods.filter((row) => (draft.pieces[row.shipmentLineId] ?? 0) > 0).map((row) => row.styleId) }, (next) => void press(next), passed)) return
      door.close()
      const said = piecesProblem(failed)
      setProblem(said)
      if (said.reload) load(true)
      return
    }
    // Over a customs border: what became of its customs invoice, or who still makes it.
    const missing = noInvoice as PiecesProblem | null
    const border = !crossesBorder(facts, draft) ? null : missing ? `${t('customs.notMade')} ${missing.detail ?? t(missing.key)}` : facts.customs.mine ? null : t('customs.after')
    // It left, whatever became of the print; Undo takes all of it back.
    onDone?.()
    onClose()
    const words = [t(done.left > 0 ? 'done.sent' : 'done.last', { count: done.pieces, left: t('pieces', { count: done.left }) }), done.note ? t('done.note', { number: done.note }) : null, failed ? t('done.notOpened') : t('done.over'), border].filter(Boolean).join(' ')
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
    {door.window}
    <SendPiecesView
      model={{ facts, draft, readFailed, held, busy, problem, file: file?.name ?? null, pictures, whole: whole !== null, theirLabel: Boolean(whole?.labelFileId) }}
      actions={{
        onClose: () => (busy ? undefined : onClose()),
        onRetry: () => load(),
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
