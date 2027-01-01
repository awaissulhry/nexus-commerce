'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Check, ExternalLink, FileText, ImagePlus, Printer } from 'lucide-react'
import { Banner, Card, KeyValue, SummaryTable } from '@nexus/ui/components'
import { MilestoneTracker } from '@nexus/ui/components/MilestoneTracker/index'
import { RefPair } from '@nexus/ui/components/RefPair/index'
import { Button } from '@nexus/ui/primitives'
import { sizeOnPaper } from '@nexus/factory-domain/product/styles/to-measure'
import { FileRow, useDsWords } from '../../../../lib/i18n/ds-parts'
import type { CaseFile, CaseDocument, ComplaintRecord, ReturnRecord } from '../api'
import { complaintSteps, disciplineSteps, lineBySeq, goodsAwayOf, returnSteps, viaKey, type RecordTab } from '../model'
import { useReturnWords } from '../words'
// ---- B-TH-275: the case docks its conversation (the portal record frame, B-TH-273): no Messages tab, no Ask modal.
import type { TaskRowState } from '../../../shell/view/TasksView'
import { PortalRecordFrame } from '../../../shell/record/PortalRecordFrame'
import type { PortalDockWidth, PortalFrameMode } from '../../../shell/record/model'
// ---- end B-TH-275
import { CancelDialog, PhotosDialog, PhotoViewer, type CancelModel, type PhotosActions, type PhotosModel, type PhotoViewerModel } from './Dialogs'
import { Loading, OfflineBanner, RecordGone } from './parts'
import { FootWaits } from '../../../shell/FootWaits'
import '../returns.css'

/**
 * SCR-187 › one case (design portal.customer.returns rec "Return"; B-TH-275, picture 22: Request and Status, 3 → 2; a complaint
 * opens the same tabs). The frame's band holds the title, their reference first, the state, "Add photos" while we have not
 * decided and "Print the return label" once approved, the ⋯ (the return label and credit note PDFs in a new tab, Cancel this
 * request…, Ask a question) and the two tabs; this view draws the tab and the pop-ups beside the case's ONE conversation, docked by
 * the portal record frame (`children`: PortalThread live, ThreadView in the design). Photos keep the page's own Add photos (the
 * portal's thread takes no files yet). No money on this page: a credit note is named by its number.
 */

export type CaseRecord = { type: 'RETURN'; record: ReturnRecord } | { type: 'COMPLAINT'; record: ComplaintRecord }

export type CaseDialog = { kind: 'cancel'; model: CancelModel } | { kind: 'photos'; model: PhotosModel } | { kind: 'photo'; model: PhotoViewerModel }

export interface CaseRecordViewModel {
  state: 'loading' | 'error' | 'missing' | 'ready'
  case: CaseRecord | null
  tab: RecordTab
  prefix: string
  offlineSince: string | null
  /** The open request to send the goods back, or the one just marked as sent here; null or absent: none. */
  send?: TaskRowState | null
  /** One line at the top after an act (a key + its words). */
  notice: { tone: 'success' | 'info' | 'warning' | 'danger'; key: string; params?: Readonly<Record<string, string | number>> } | null
  /** "Add photos" waits: why (words), or null. */
  photosHeld: string | null
  /** A file cannot open now (offline): why (words), or null. */
  fileHeld: string | null
  /** The return instructions PDF's address (tab:return-label), once approved. */
  labelHref: string | null
  /** A credit note's PDF cannot open for this person: why (words), or null. */
  creditHeld: string | null
  /** The person follows the investigation (portal.complaints.view). */
  readsComplaints: boolean
  dialog: CaseDialog | null
  /** B-TH-275 — the design review: the frame's layout whatever the window (docked at 1440, the narrow "Messages (2 new)"). */
  frame?: { mode: PortalFrameMode; viewOpen?: boolean; newCount?: number; /* owb-f1d (the dock's cases moved here from the order): */ width?: PortalDockWidth; hidden?: boolean }
}

export interface CaseRecordActions {
  onRetry?: () => void
  /** Add photos: of a return's line, or of the case as a whole (null). */
  onPhotos?: (lineId: string | null) => void
  /** Opens a photo full size (with the others of its group). */
  onPhoto?: (photos: readonly CaseFile[], index: number) => void
  /** Opens a document (the answer letter, the 8D) in a new tab. */
  onDocument?: (file: CaseFile) => void
  onCreditNote?: (id: string) => void
  onDismissNotice?: () => void
  onSent?: (task: TaskRowState) => void
  onUndoSent?: (task: TaskRowState) => void
  dialog?: {
    cancel?: { onConfirm?: () => void; onClose?: () => void }
    photos?: PhotosActions
    photo?: { onIndex?: (index: number) => void; onClose?: () => void; onRetry?: () => void }
  }
}

export function CaseRecordView({ model, actions, children }: { model: CaseRecordViewModel; actions?: CaseRecordActions; children?: ReactNode }) {
  const { t } = useReturnWords()
  const listHref = `${model.prefix}/returns`
  if (model.state === 'loading')
    return (
      <>
        <FootWaits />
        <Loading rows={4} height={80} />
      </>
    )
  if (model.state === 'missing') return <RecordGone kind="missing" listHref={listHref} />
  if (model.state === 'error' || !model.case) return <RecordGone kind="error" listHref={listHref} onRetry={actions?.onRetry} />
  const current = model.case
  const dialog = model.dialog
  return (
    <PortalRecordFrame thread={children ?? null} threadLabel={t(current.type === 'RETURN' ? 'messages.labelReturn' : 'messages.labelComplaint', { number: current.record.number })} design={model.frame}>
      <div className="fw-pret">
        <OfflineBanner since={model.offlineSince} />
        {model.notice ? (
          <Banner
            tone={model.notice.tone}
            title={t(model.notice.key, model.notice.params)}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
                {t('notice.hide')}
              </Button>
            }
          />
        ) : null}
        {model.tab === 'request' ? current.type === 'RETURN' ? <ReturnRequest model={model} record={current.record} actions={actions} /> : <ComplaintRequest model={model} record={current.record} actions={actions} /> : null}
        {model.tab === 'status' ? current.type === 'RETURN' ? <ReturnStatus model={model} record={current.record} actions={actions} /> : <ComplaintStatus model={model} record={current.record} actions={actions} /> : null}
        {dialog?.kind === 'cancel' ? <CancelDialog model={dialog.model} onConfirm={actions?.dialog?.cancel?.onConfirm} onClose={actions?.dialog?.cancel?.onClose} /> : null}
        {dialog?.kind === 'photos' ? <PhotosDialog model={dialog.model} actions={actions?.dialog?.photos} /> : null}
        {dialog?.kind === 'photo' ? <PhotoViewer model={dialog.model} onIndex={actions?.dialog?.photo?.onIndex} onClose={actions?.dialog?.photo?.onClose} onRetry={actions?.dialog?.photo?.onRetry} /> : null}
      </div>
    </PortalRecordFrame>
  )
}

// ── shared bits ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** The next step in words. `send`: the goods wait for the customer: the press that says they left stands right here, with its Undo. */
function NextStepLine({ forYou, text, send, onSent, onUndoSent }: { forYou: boolean; text: string; send?: TaskRowState | null; onSent?: (task: TaskRowState) => void; onUndoSent?: (task: TaskRowState) => void }) {
  const { t } = useReturnWords()
  // The press goes away and its Undo comes (and back): who works by keyboard stays at this place.
  const act = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  const done = !!send?.done
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    if (document.activeElement === document.body) act.current?.querySelector('button')?.focus()
  }, [done])
  const press = (run?: (task: TaskRowState) => void) => {
    pressed.current = true
    if (send) run?.(send)
  }
  return (
    <div className={forYou ? 'fw-pret-nextbox is-yours' : 'fw-pret-nextbox'}>
      <span className="fw-pret-nextlabel">{forYou ? t('next.forYou') : t('next.ours')}</span>
      <p className="fw-pret-strong">{text}</p>
      {send ? (
        <div className="fw-pret-send" ref={act}>
          {send.done ? (
            <>
              <span role="status">
                <Check size={14} aria-hidden /> {t('next.sent')}
              </span>
              {send.done.canUndo ? (
                <Button size="sm" variant="quiet" heldReason={send.busy ? t('next.undoing') : null} onClick={() => press(onUndoSent)}>
                  {t('next.undo')}
                </Button>
              ) : null}
            </>
          ) : (
            <Button heldReason={send.held ?? (send.busy ? t('held.busy') : null)} onClick={() => press(onSent)}>
              {send.verb}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

function Photos({ photos, label, held, onAdd, onOpen, fileHeld }: { photos: readonly CaseFile[]; label: string; held: string | null; onAdd?: () => void; onOpen?: (index: number) => void; fileHeld: string | null }) {
  const { t, date } = useReturnWords()
  return (
    <div className="fw-pret-photos">
      {photos.length === 0 ? <p className="fw-pret-quiet">{t('request.noPhotos')}</p> : null}
      {photos.length > 0 ? (
        <ul className="fw-pret-filelist" aria-label={label}>
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <FileRow
                name={photo.name}
                size={photo.sizeBytes}
                status={t('request.photoAdded', { date: date(photo.addedAt) })}
                actions={
                  <Button size="sm" variant="quiet" heldReason={fileHeld} onClick={() => onOpen?.(index)}>
                    {t('request.view')}
                  </Button>
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      {onAdd ? (
        <div>
          <Button size="sm" heldReason={held} onClick={onAdd}>
            <ImagePlus size={14} aria-hidden /> {t('request.addPhotos')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

// ── Return › Request ────────────────────────────────────────────────────────────────────────────────────────────────
function ReturnRequest({ model, record, actions }: { model: CaseRecordViewModel; record: ReturnRecord; actions?: CaseRecordActions }) {
  const { t, locale, at } = useReturnWords()
  const takes = ['REQUESTED', 'AUTHORISED', 'RECEIVED'].includes(record.status)
  const request = record.request
  return (
    <div className="fw-pret-tab">
      <section className="fw-pret-section" aria-labelledby="fw-pret-what">
        <h2 id="fw-pret-what" className="fw-pret-h2">
          {t('request.what')}
        </h2>
        <Card padded>
          <KeyValue
            columns={2}
            items={[
              { label: t('request.opened'), value: at(request.opened) },
              { label: t('request.via'), value: t(viaKey(request.via)) },
              { label: t('request.outcome'), value: request.outcomeWanted ? t(`outcome.${request.outcomeWanted.code}`) : t('start.outcomeNone') },
              { label: t('request.yourRef'), value: record.yourRef ?? '—' },
            ]}
          />
          {request.note ? (
            <div className="fw-pret-block">
              <h3 className="fw-pret-h3">{t('request.note')}</h3>
              <p className="fw-pret-pre">{request.note}</p>
            </div>
          ) : null}
        </Card>
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-lines">
        <h2 id="fw-pret-lines" className="fw-pret-h2">
          {t('request.items')}
          <span className="fw-pret-h2-count">{request.lines.length}</span>
        </h2>
        {request.lines.map((line) => (
          <Card padded key={line.id} className="fw-pret-line">
            <h3 className="fw-pret-h3">{t('request.line', { seq: line.seq, description: line.description })}</h3>
            <KeyValue
              columns={2}
              items={[
                { label: t('request.pieces'), value: String(line.pieces) },
                { label: t('request.size'), value: line.size ? sizeOnPaper(line.size, locale) : '—' },
                { label: t('request.serial'), value: line.serial ?? '—' },
                { label: t('request.reason'), value: [line.reason.words[locale], line.reasonNote].filter(Boolean).join(': ') },
              ]}
            />
            <h4 className="fw-pret-h4">{t('request.linePhotos')}</h4>
            <Photos photos={line.photos} label={t('request.linePhotos')} held={model.photosHeld} onAdd={takes ? () => actions?.onPhotos?.(line.id) : undefined} onOpen={(index) => actions?.onPhoto?.(line.photos, index)} fileHeld={model.fileHeld} />
          </Card>
        ))}
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-photos">
        <h2 id="fw-pret-photos" className="fw-pret-h2">
          {t('request.photos')}
        </h2>
        <p className="fw-pret-hint">{takes ? t('request.photosHint') : t('request.photosClosed')}</p>
        <Photos photos={request.photos} label={t('request.photos')} held={model.photosHeld} onAdd={takes ? () => actions?.onPhotos?.(null) : undefined} onOpen={(index) => actions?.onPhoto?.(request.photos, index)} fileHeld={model.fileHeld} />
      </section>
    </div>
  )
}

// ── Return › Status ─────────────────────────────────────────────────────────────────────────────────────────────────
function ReturnStatus({ model, record, actions }: { model: CaseRecordViewModel; record: ReturnRecord; actions?: CaseRecordActions }) {
  const { t, locale, at, day } = useReturnWords()
  const ds = useDsWords()
  const progress = record.progress
  // Each garment for repair: where it is, and the way to its own page. Several of one line are counted.
  const repairs = progress.inspection.flatMap(({ seq, repairs: own = [] }) => own.flatMap((repair, index) => (repair.id ? [{ seq, id: repair.id, sentBack: repair.sentBack, piece: own.length > 1 ? ` (${index + 1}/${own.length})` : '' }] : [])))
  return (
    <div className="fw-pret-tab">
      <section className="fw-pret-section" aria-labelledby="fw-pret-where">
        <h2 id="fw-pret-where" className="fw-pret-h2">
          {t('status.where')}
        </h2>
        <Card padded className="fw-pret-where">
          <MilestoneTracker steps={returnSteps(progress.milestones, t, at, goodsAwayOf(record))} label={t('status.steps', { number: record.number })} labels={ds.milestoneTracker} />
          <NextStepLine forYou={record.next.forYou} text={record.next.words[locale]} send={record.status === 'AUTHORISED' ? model.send : null} onSent={actions?.onSent} onUndoSent={actions?.onUndoSent} />
          {progress.decision ? (
            <p className="fw-pret-decision">
              <span className="fw-pret-sub">{t('status.decision')}</span> {progress.decision[locale]}
            </p>
          ) : null}
        </Card>
      </section>
      {progress.instructions || record.status === 'AUTHORISED' ? (
        <section className="fw-pret-section" aria-labelledby="fw-pret-label">
          <h2 id="fw-pret-label" className="fw-pret-h2">
            {t('status.label')}
          </h2>
          <Card padded className="fw-pret-labelcard">
            <p className="fw-pret-strong">{progress.goodsDueBy ? t('status.sendBy', { date: day(progress.goodsDueBy) }) : t('status.sendBack')}</p>
            {progress.sendTo ? <p className="fw-pret-hint">{t('status.sendTo', { site: progress.sendTo })}</p> : null}
            {progress.sendToAddress !== undefined && record.status === 'AUTHORISED' ? <p className="fw-pret-hint">{progress.sendToAddress?.[locale] ?? t('status.askAddress')}</p> : null}
            <p className="fw-pret-hint">{t('status.labelHint')}</p>
            {model.labelHref ? (
              <div className="fw-pret-buttons">
                <Button asChild variant="primary" size="sm">
                  <a href={model.labelHref} target="_blank" rel="noopener noreferrer">
                    <Printer size={14} aria-hidden /> {t('status.print')}
                  </a>
                </Button>
              </div>
            ) : null}
          </Card>
        </section>
      ) : null}
      <section className="fw-pret-section" aria-labelledby="fw-pret-parcels">
        <h2 id="fw-pret-parcels" className="fw-pret-h2">
          {t('status.parcels')}
        </h2>
        {progress.parcels.length === 0 ? (
          <p className="fw-pret-quiet">{record.status === 'AUTHORISED' ? t('status.parcelsWaiting') : t('status.parcelsNone')}</p>
        ) : (
          <SummaryTable
            label={t('status.parcels')}
            columns={[t('status.receivedAt'), t('status.parcelCount'), t('status.carrier'), t('status.tracking')]}
            rows={progress.parcels.map((parcel, index) => ({ id: String(index), cells: [at(parcel.receivedAt), String(parcel.parcels), parcel.carrier ?? '—', parcel.trackingNumber ?? '—'] }))}
            align={[undefined, 'right', undefined, undefined]}
            stackOnPhone
          />
        )}
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-inspection">
        <h2 id="fw-pret-inspection" className="fw-pret-h2">
          {t('status.inspection')}
        </h2>
        {progress.inspection.length === 0 ? (
          <p className="fw-pret-quiet">{t('status.inspectionNone')}</p>
        ) : (
          <SummaryTable
            label={t('status.inspection')}
            columns={[t('status.item'), t('status.received'), t('status.grade'), t('status.outcome')]}
            rows={progress.inspection.map((entry) => {
              const line = lineBySeq(record, entry.seq)
              return {
                id: String(entry.seq),
                cells: [line ? t('request.line', { seq: entry.seq, description: line.description }) : String(entry.seq), String(entry.received), entry.grade ? t(`grade.${entry.grade.code}`) : '—', entry.sentBack ? entry.sentBack[locale] : entry.outcome ? t(`disposition.${entry.outcome.code}`) : t('status.outcomePending')],
              }
            })}
            align={[undefined, 'right', undefined, undefined]}
            stackOnPhone
          />
        )}
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-outcome">
        <h2 id="fw-pret-outcome" className="fw-pret-h2">
          {t('status.result')}
        </h2>
        {progress.creditNotes.length === 0 && !progress.replacementOrder && repairs.length === 0 ? <p className="fw-pret-quiet">{record.status === 'CLOSED' ? t('status.resultClosed') : t('status.resultNone')}</p> : null}
        {progress.creditNotes.length > 0 ? (
          <ul className="fw-pret-filelist" aria-label={t('status.creditNotes')}>
            {progress.creditNotes.map((note) => (
              <li key={note.id}>
                <FileRow
                  name={t('status.creditNote', { number: note.number ?? '—' })}
                  status={note.issueDate ? t('status.issued', { date: day(note.issueDate) }) : t('status.notIssued')}
                  actions={
                    <Button size="sm" variant="quiet" heldReason={!note.pdfFileId ? t('held.noPdf') : (model.creditHeld ?? model.fileHeld)} onClick={() => actions?.onCreditNote?.(note.id)}>
                      <ExternalLink size={13} aria-hidden /> {t('status.openPdf')}
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        ) : null}
        {repairs.map((entry) => (
          <p key={entry.id} className="fw-pret-replacement">
            <span>
              {lineBySeq(record, entry.seq)?.description ?? String(entry.seq)}
              {entry.piece}: {entry.sentBack ? t('status.repairSent', { date: day(entry.sentBack) }) : t('status.repairHere')}
            </span>{' '}
            <a href={`${model.prefix}/returns/repairs/${encodeURIComponent(entry.id)}`}>{t('status.repairOpen')}</a>
          </p>
        ))}
        {progress.replacementOrder ? (
          <p className="fw-pret-replacement">
            <span>{t('status.replacement')}</span>{' '}
            {/* B-TH-275 (plan §0.5): the replacement order opens its page; the office's SO- number is never drawn (the returns read
                carries no customer number for it yet). */}
            <a href={`${model.prefix}/open/SalesOrder/${encodeURIComponent(progress.replacementOrder.id)}`}>{t('status.replacementOpen')}</a>
          </p>
        ) : null}
      </section>
    </div>
  )
}

// ── Complaint › Request ─────────────────────────────────────────────────────────────────────────────────────────────
function ComplaintRequest({ model, record, actions }: { model: CaseRecordViewModel; record: ComplaintRecord; actions?: CaseRecordActions }) {
  const { t, locale, at } = useReturnWords()
  const ds = useDsWords()
  const request = record.request
  const takes = ['NEW', 'TRIAGED', 'INVESTIGATING'].includes(record.status)
  return (
    <div className="fw-pret-tab">
      <section className="fw-pret-section" aria-labelledby="fw-pret-what">
        <h2 id="fw-pret-what" className="fw-pret-h2">
          {t('request.reported')}
        </h2>
        <Card padded>
          <KeyValue
            columns={2}
            items={[
              { label: t('request.opened'), value: at(request.opened) },
              { label: t('request.via'), value: t(viaKey(request.via)) },
              { label: t('request.item'), value: request.item.style ? `${request.item.style.code} ${request.item.style.name}` : '—' },
              { label: t('request.size'), value: request.item.size ? sizeOnPaper(request.item.size, locale) : '—' },
              { label: t('request.serial'), value: request.item.serial ?? '—' },
              { label: t('request.batch'), value: request.item.batchNumber ?? '—' },
              {
                label: t('request.order'),
                value: request.order ? (
                  // B-TH-275 (plan §0.5): their own PO, never the office's SO- number; with none, the order in words.
                  <a href={`${model.prefix}/open/SalesOrder/${encodeURIComponent(request.order.id)}`}>
                    {/* fix-portal-numbers-1: with no PO, the customer's own number ("Your order 7") before the plain words. */}
                    {request.order.yourRef ? <RefPair theirs={request.order.yourRef} ours={null} theirsLabel={t('ref.yours')} oursLabel={t('ref.ours')} size="sm" copy={false} labels={ds.refPair} /> : (request.order.yourNumber?.words[locale] ?? t('request.orderOpen'))}
                  </a>
                ) : (
                  '—'
                ),
              },
              // owb-po6 (SH- wall): never the office's shipment number — the complaint names the delivery it came with in words.
              { label: t('request.shipment'), value: request.shipment ? t('request.shipmentNamed') : '—' },
              { label: t('request.yourRef'), value: record.yourRef ?? '—' },
            ]}
          />
          <div className="fw-pret-block">
            <h3 className="fw-pret-h3">{t('request.happened')}</h3>
            <p className="fw-pret-pre">{request.description}</p>
          </div>
        </Card>
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-photos">
        <h2 id="fw-pret-photos" className="fw-pret-h2">
          {t('request.photos')}
        </h2>
        <p className="fw-pret-hint">{takes ? t('request.photosHint') : t('request.photosAnswered')}</p>
        <Photos photos={request.photos} label={t('request.photos')} held={model.photosHeld} onAdd={takes ? () => actions?.onPhotos?.(null) : undefined} onOpen={(index) => actions?.onPhoto?.(request.photos, index)} fileHeld={model.fileHeld} />
      </section>
    </div>
  )
}

// ── Complaint › Status ──────────────────────────────────────────────────────────────────────────────────────────────
function ComplaintStatus({ model, record, actions }: { model: CaseRecordViewModel; record: ComplaintRecord; actions?: CaseRecordActions }) {
  const { t, locale, at, day } = useReturnWords()
  const ds = useDsWords()
  const investigation = record.investigation
  const documents = (investigation?.documents ?? []).filter((doc) => doc.current || doc.role !== 'ANSWER_LETTER')
  return (
    <div className="fw-pret-tab">
      <section className="fw-pret-section" aria-labelledby="fw-pret-where">
        <h2 id="fw-pret-where" className="fw-pret-h2">
          {t('status.where')}
        </h2>
        <Card padded className="fw-pret-where">
          <MilestoneTracker steps={complaintSteps(record, t, at)} label={t('status.steps', { number: record.number })} labels={ds.milestoneTracker} />
          <NextStepLine forYou={record.next.forYou} text={record.next.words[locale]} />
          {record.progress.answerBy && !record.progress.answeredAt && record.next.code === 'ANSWER_US' ? <p className="fw-pret-hint">{t('status.answerBy', { date: day(record.progress.answerBy) })}</p> : null}
        </Card>
      </section>
      <section className="fw-pret-section" aria-labelledby="fw-pret-8d">
        <h2 id="fw-pret-8d" className="fw-pret-h2">
          {t('status.investigation')}
        </h2>
        {!investigation ? (
          <p className="fw-pret-quiet">{t('status.investigationQuality')}</p>
        ) : (
          <Card padded className="fw-pret-where">
            {investigation.capa ? (
              <p className="fw-pret-hint">{t(investigation.capa.type === 'EIGHT_D' ? 'status.eightD' : 'status.capa')}</p>
            ) : null}
            {investigation.steps && investigation.steps.length > 0 ? (
              // owr-gh-c-visual-p3 (V13-P31; design complaint-8d "timeline"): the eight steps D1–D8 go down, one under the other — across,
              // eight columns of a card cut "Containment" mid-word and stacked the names at different heights.
              <MilestoneTracker layout="vertical" steps={disciplineSteps(investigation.steps, locale, day)} label={t('status.investigationSteps', { number: record.number })} labels={ds.milestoneTracker} />
            ) : (
              <p className="fw-pret-quiet">{t('status.investigationNone')}</p>
            )}
            {investigation.answeredAt ? <p className="fw-pret-hint">{t(investigation.answeredVia === 'EMAIL' ? 'status.answeredEmail' : 'status.answeredPortal', { date: at(investigation.answeredAt) })}</p> : null}
            {documents.length > 0 ? (
              <ul className="fw-pret-filelist" aria-label={t('status.documents')}>
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <FileRow
                      name={documentName(doc, t)}
                      size={doc.sizeBytes}
                      status={t('status.documentAdded', { date: at(doc.addedAt) })}
                      actions={
                        <Button size="sm" variant="quiet" heldReason={model.fileHeld} onClick={() => actions?.onDocument?.(doc)}>
                          <FileText size={13} aria-hidden /> {t('status.openPdf')}
                        </Button>
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fw-pret-quiet">{t('status.documentsNone')}</p>
            )}
          </Card>
        )}
      </section>
    </div>
  )
}

function documentName(doc: CaseDocument, t: (key: string, params?: Readonly<Record<string, string | number>>) => string): string {
  if (doc.role === 'ANSWER_LETTER') return doc.version ? t('status.letterV', { version: doc.version }) : t('status.letter')
  if (doc.role === 'EIGHT_D') return t('status.eightDReport')
  return doc.name
}
