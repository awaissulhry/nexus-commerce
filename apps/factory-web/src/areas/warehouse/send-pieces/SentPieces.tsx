'use client'

import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { RotateCcw } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../lib/api/client'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { WithMessages } from '../../../record-panels/i18n'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { useLive } from '../shipments/hooks'
import { customsPaperPdf } from '../shipments/export/api'
import { askForPaper } from '../papers-needed/api'
import { makeCustomsPaper, piecesArrived, piecesPapers, readPieces, takePiecesBack, type CustomsPaper, type Pieces, type SentPart } from './api'
import { piecesProblem, PIECES_NS } from './model'
import { SendPieces } from './SendPieces'
import { SentPiecesView } from './view/SentPiecesView'

/** On the shipment: what of it lies in our warehouse, what left piece by piece, and "Send pieces…". Draws nothing for a shipment that does not go through one. */
export function SentPieces({ shipmentId, onChanged }: { readonly shipmentId: string; readonly onChanged?: () => void }): ReactElement {
  return (
    <WithMessages namespaces={[PIECES_NS]}>
      <Body shipmentId={shipmentId} onChanged={onChanged} />
    </WithMessages>
  )
}

const WHY_MIN = 3

function Body({ shipmentId, onChanged }: { readonly shipmentId: string; readonly onChanged?: () => void }): ReactElement | null {
  const api = useOfficeApi()
  const t = useT(PIECES_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [facts, setFacts] = useState<Pieces | null>(null)
  const [sending, setSending] = useState(false)
  const [back, setBack] = useState<SentPart | null>(null)
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(() => {
    readPieces(api, shipmentId).then(setFacts, () => setFacts((known) => known))
  }, [api, shipmentId])
  useEffect(() => load(), [load])
  useLive((change) => {
    if (change.type.startsWith('shipment.') && Object.values(change.fields).includes(shipmentId)) load()
  }, load)
  const again = () => {
    load()
    onChanged?.()
  }

  const print = (part: SentPart) => {
    openPdfWhenMade(() => piecesPapers(api, part.id), `${facts?.shipment.number ?? 'pieces'}.pdf`).catch((error: unknown) => {
      const said = piecesProblem(error)
      toast(said.detail ?? t(said.key), 'danger')
    })
  }
  // Its own customs paper: made once and opened; the same contents open the one that is there.
  const customs = (part: SentPart, paper: CustomsPaper) => {
    if (busy) return
    setBusy(true)
    openPdfWhenMade(async () => customsPaperPdf(api, shipmentId, (await makeCustomsPaper(api, part.id, paper)).document.documentId), `${facts?.shipment.number ?? 'pieces'}.pdf`)
      .catch((error: unknown) => {
        const said = piecesProblem(error)
        toast(said.detail ?? t(said.key), 'danger')
      })
      .finally(() => {
        setBusy(false)
        load()
      })
  }
  const ask = (part: SentPart) => {
    if (busy) return
    setBusy(true)
    askForPaper(api, { paper: 'CUSTOMS_INVOICE', shipmentId, partId: part.id })
      .then(({ name }) => toast(name ? t('customs.askedNow', { name }) : t('customs.askedNobody'), name ? 'success' : 'warning'))
      .catch((error: unknown) => {
        const said = piecesProblem(error)
        toast(said.detail ?? t(said.key), 'danger')
      })
      .finally(() => {
        setBusy(false)
        load()
      })
  }
  const arrived = async (part: SentPart, came: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await piecesArrived(api, part.id, came, newIdempotencyKey())
      const words = t(came ? 'done.arrived' : 'done.notArrived', { count: part.pieces })
      if (came) doneWithUndo({ message: words, undo: async (key) => void (await piecesArrived(api, part.id, false, key)), onAnswer: again })
      else toast(words, 'success')
      again()
    } catch (error) {
      const said = piecesProblem(error)
      toast(said.detail ?? t(said.key), 'danger')
      load()
    } finally {
      setBusy(false)
    }
  }
  const takeBack = async () => {
    if (!back || busy) return
    setBusy(true)
    setProblem(null)
    try {
      const { pieces } = await takePiecesBack(api, back.id, why.trim(), newIdempotencyKey())
      toast(t('done.undone', { count: pieces }), 'success')
      setBack(null)
      again()
    } catch (error) {
      const said = piecesProblem(error)
      setProblem(said.detail ?? t(said.key))
      if (said.reload) load()
    } finally {
      setBusy(false)
    }
  }

  if (!facts) return null
  return (
    <>
      <SentPiecesView
        facts={facts}
        busy={busy}
        onCustoms={customs}
        onAsk={ask}
        onSend={() => setSending(true)}
        onPrint={print}
        onArrived={(part, came) => void arrived(part, came)}
        onBack={(part) => {
          setWhy('')
          setProblem(null)
          setBack(part)
        }}
      />
      {sending ? <SendPieces shipmentId={shipmentId} onClose={() => setSending(false)} onDone={again} /> : null}
      {back ? (
        <WindowShell
          open
          onClose={() => (busy ? undefined : setBack(null))}
          icon={RotateCcw}
          title={t('back.title', { count: back.pieces })}
          subtitle={[back.to.name, back.to.city].filter(Boolean).join(', ')}
          act={{ words: t('back.act'), onAct: () => void takeBack(), busy, held: why.trim().length < WHY_MIN ? t('back.whyFirst') : null, icon: <RotateCcw size={14} aria-hidden /> }}
        >
          <div className="fw-sendpc-back">
            <Banner tone="info" title={t('back.what')}>
              {t(back.note?.live ? 'back.note' : 'back.told', { number: back.note?.number ?? '' })}
            </Banner>
            <span className="fw-pww-chips">
              {(['rider', 'piece', 'stays'] as const).map((key) => (
                <FilterChip key={key} pressed={why === t(`back.ready.${key}`)} onClick={() => setWhy(t(`back.ready.${key}`))}>
                  {t(`back.ready.${key}`)}
                </FilterChip>
              ))}
            </span>
            <Field label={t('back.why')}>
              <Textarea rows={2} maxLength={300} value={why} onChange={(event) => setWhy(event.target.value)} />
            </Field>
            {problem ? <Banner tone="danger" title={problem} /> : null}
          </div>
        </WindowShell>
      ) : null}
    </>
  )
}
