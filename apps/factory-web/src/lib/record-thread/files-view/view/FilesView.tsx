'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AudioLines, BadgeCheck, Copy, Download, Euro, FileSpreadsheet, FileText, FolderOpen, Image as ImageIcon, Landmark, Layers, Lock, LockOpen, MessageSquare, Paperclip, PencilLine, MoreHorizontal, Plus, Receipt, RotateCcw, Send, Share2, ShieldAlert, ShieldOff, SlidersHorizontal, Trash2, TriangleAlert, Undo2, Upload, Expand, Ruler } from 'lucide-react'
import { Banner, Disclosure, EmptyState, Field, useToast } from '@nexus/ui/components'
import { BulkActionBar } from '@nexus/ui/patterns'
import { Button, Checkbox, RadioCard, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { FileDropzone, Modal } from '../../../i18n/ds-parts'
import { formatDate } from '../../../i18n/format'
import { useLocale, useT } from '../../../i18n/provider'
import { OwnToasts } from '../../../undo/place'
import { WithMessages } from '../../../../record-panels/i18n'
import { ListKeysInfo } from '../../../../list-frame/ListKeysInfo'
import type { FileAudience, FileKind } from '../../../../record-panels/model'
import { FileViewer, sizeWords } from '../../popups/view/FileViewer' // F-OP-127: the ONE viewer
import type { FileViewerAction } from '../../popups/view/FileViewer' // owr-s2-41 step 2: the viewer's acts (S1's yes)
import type { ViewerFile } from '../../popups/model' // owr-s2-41 step 2
import { orderViewerActsOf } from '../use-order-file-viewer' // owr-s2-41 step 2: the design's acts on the file shown
import { audienceMarks, versionMark, type FileSeries, type FilesParty, type ThreadFile } from '../../files/model'
import { bulkReach, filesGroups, keepLines, rangeOf, type FilesAbilities, type MissingDocument, type UploadAsk } from '../model'
// B-TH-283: the measurement-sheet tick holds an upload meant for the floor.
import { uploadAskHeld } from '../model'
// B-TH-231: "Use on another record…" and the copy's source line.
import { carriable, sourceLine } from '../../files/use-on'
import { typeKey } from '../../../../areas/search/model'
// F-SA-237: a sales order's files from its one walled read — the SAME body on the order's Files tab and in this window.
import { type OrderFile, type OrderFilesModel } from '../model'
// F-OF-101 (order FILES tab): the groups as the tab draws them (Shipments and Invoices apart, one block per source), the counted line.
import { orderCountedOf, orderSectionsOf, type OrderCounted } from '../model'
// F-OF-102: the TRUE chip (Office only · Customer · Floor · Link) and the reader's own held uploads.
import { heldReasonKey, type OrderHeldFile } from '../model'
// F-OP-125: the order's file cards (kind, type word, who added it, the MTM worksheets, the keys' grid step).
import { cardKindOf, cardStep, foldedOf, typeLabelOf, worksheetCardId, type FileDetails, type OrderWorksheet } from '../model'
import type { CardPreview } from '../model' // F-OP-126
// F-CP-144: the PRICED lock — one counted line, no name, no preview, no box; the upload's tick; Mark as priced.
import { pricedLockedIn, uploadPricedHeld } from '../model'
import { previewOf, pricedMarkOf } from '../../files/model'
import '../files-view.css'
import './files-tab.css' // F-OF-101: the order files tab's groups, blocks and cards
// F-OF-201 … F-OF-203: "Waiting for files" — the band (the order's window draws it above the groups; the tab in its own section) and its windows.
import { ASKS_NS, AsksBody, AsksWindowHead, arrivedFileIds } from '../asks/view/AsksBody'
import { AskWindows } from '../asks/view/AskWindows'
// ---- F-OF-302 / F-OF-303 (order FILES tab W3): the card's ⋯ and the file windows
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { orderFileActsOf, type FileActsState, type OrderFileAct } from '../model'
import { FileActWindows } from './FileActWindows'
import type { FileActActions } from './FileActParts'
import { ddmmOf, dayWords } from '../day' // fx5w (W-11): "29 Oct", the app's day words · owr-s2-39a step 7: a file card's day dd/mm
import { AddFileWindow } from './AddFileWindow' // owr-s2-13 (M-59 / M-62): the order's "Add a file"
import { FileDetailsWindow } from './FileDetailsWindow' // owr-s2-13 (M-59): "Versions and details…"
import { floorChoiceHeld } from '../model' // owr-s2-37a step 6 (M-59): why the Floor choice waits
import { cardMenuOf, detailsOf, orderFilesOf } from '../model' // owr-s2-13
import { UseOnDialog, type UseOnActions } from '../../files/view/UseOnDialog'
// ---- end F-OF-302
import type { AskDoor, AskWindow } from '../asks/asks'
// s3-files (N11, N31): the ONE list of tiles — what each may change, who sent it, its ⋯, the removed fold
import { PHONE_TILES, fromWordsOf, removedByOf, tileChangeOf, tileFilesOf, tileKindOf, tileMenuOf, tileWordOf, tilesBulkOf, type RemovedFile, type TileAct, type TileFace, type TileMenuItem } from '../tiles'
import './files-tiles.css'

export const FILES_VIEW_NS = 'record-thread-files-view'

export interface FilesViewModel {
  record: { readonly type: string; readonly id: string; readonly label: string }
  party: (FilesParty & { readonly name: string }) | null
  /** The record's files the reader may see; null while they are read. */
  files: readonly ThreadFile[] | null
  /** `read`: could not load (Try again); `forbidden`: the person may not see this record's files. */
  problem: 'read' | 'forbidden' | null
  can: FilesAbilities
  /** Why uploading is held (no files.upload, offline), in words; null when it is open. */
  uploadHeld: string | null
  /** The chosen documents (their files in force). */
  selected: readonly string[]
  /** Uploads the API or the checks refused: the file's name and the reason in words. */
  refused: readonly { readonly name: string; readonly reason: string }[]
  /** Required documents still missing before a status move. */
  missing: readonly MissingDocument[]
  /** The upload being asked (kind and audience), or null. */
  upload: UploadAsk | null
  busy?: boolean
  now: number
  timeZone?: string
  /** F-SA-237: a SalesOrder — its files from the order files read (the body below draws them instead of the record's own list). */
  order?: OrderFilesModel | null
  /** F-OF-103 (F5-B6): the last upload's files the virus scan holds (said; they open once it says clean). */
  held?: readonly string[]
  /** F-OF-303 (D4): the file window open on this record's files (the bulk "Delete N" opens Delete…, the whole document, with a reason). */
  acts?: FileActsState
}

export type BulkAction = 'download' | 'share' | 'officeOnly' | 'remove'

export interface FilesViewActions extends /* F-OF-303: the file windows (use-file-acts) */ FileActActions {
  onClose?: () => void
  onRetry?: () => void
  /** The chosen documents now (the whole choice: the view works out ranges and "all"). */
  onSelect?: (fileIds: readonly string[]) => void
  /** Opens the thread's one file viewer at this file. */
  onOpen?: (fileId: string, opener: HTMLElement | null) => void
  onBulk?: (action: BulkAction, fileIds: readonly string[]) => void
  /** Files dropped or browsed: the container asks their kind and audience (`upload`). */
  onDrop?: (files: File[]) => void
  onUploadChange?: (change: Partial<Pick<UploadAsk, 'kind' | 'audience' | 'sheet' | /* F-CP-144 */ 'priced' | /* F-OF-103 */ 'place'>>) => void
  onUploadConfirm?: () => void
  onUploadCancel?: () => void
  onDismissRefused?: () => void
  /** B-TH-231: "Use on another record…" for these files (one row's, or the chosen ones). */
  onUseOn?: (fileIds: readonly string[]) => void
  /** F-CP-144 (B-CP-014): Mark as priced (true), or take the mark off (false: a price holder's). */
  onPriced?: (fileId: string, priced: boolean) => void
  /** F-SA-237 (a sales order): open a file through the order's own route; show its message in the conversation; the bulk bar.
   *  F-OP-127: `opener` — the card that opened it (the viewer gives the focus back to it). */
  onOrderOpen?: (fileId: string, mode: 'preview' | 'download', opener?: HTMLElement | null) => void
  /** F-OP-125 (B5): open a made-to-measure worksheet (its own route records the opening). */
  onOrderWorksheet?: (sheet: OrderWorksheet) => void
  /** F-OP-126: the file cards now in view (200 px ahead): only those are asked a preview. */
  onOrderVisible?: (fileIds: readonly string[]) => void
  /** F-OP-127: the ONE viewer — walk, close, open a body-data file (recorded), Download at the click. */
  onViewerIndex?: (index: number) => void
  onViewerClose?: () => void
  onViewerOpenLocked?: (fileId: string) => void
  onViewerDownload?: (fileId: string) => void
  /** owr-s2-41 step 2 (prototype dl.js:80 "Open Money"): the order's Money tab, from an invoice's paper in the viewer (absent: no Money tab here). */
  onViewerMoney?: () => void
  /** owr-s1-32 (prototype dl.js:80 `e.open`; the Owner's 1A: "Zoom…"): whether the file shown is a line's design page the host can zoom. */
  viewerZoomOf?: (fileId: string) => boolean
  /** owr-s1-32: the host's big page window at that design page (the viewer closes first: ONE window at a time). */
  onViewerZoom?: (fileId: string) => void
  /** owr-s4-f9 (row 55; dl.js:80 "Open the measurements…"): the rider's measurement profile page of the file's line (a new tab); null: no act. The host gives it only to a reader who may read measures. */
  viewerMeasurementsOf?: (file: OrderFile) => string | null
  onOrderMessage?: (messageId: string) => void
  onOrderSelect?: (fileIds: readonly string[]) => void
  /** F-OF-303 (L7): Download N · "Who can see N…" (it replaced "Share N own") · Delete N… (D4). */
  onOrderBulk?: (action: 'download' | 'whoCanSee' | 'delete', fileIds: readonly string[]) => void
  // ---- F-OF-101 (order FILES tab): a block's door "Open on … ›" — the source record's own page (null: no door, e.g. the order's own files)
  orderHrefOf?: (record: { readonly type: string; readonly id: string; readonly label: string }) => string | null
  // ---- end F-OF-101
  // ---- F-OF-103 (order FILES tab): "Add files…" on the order's body — the tab and the order's thread window (one Add per window) ----
  /** Files dropped on Files or browsed (none: the window opens to drop them there). */
  onOrderAdd?: (files: File[]) => void
  onOrderUploadChange?: (change: Partial<Pick<UploadAsk, 'kind' | 'audience' | 'sheet' | 'priced' | 'place' | /* owr-s2-13 */ 'name'>>) => void
  /** owr-s2-13 (M-59): "Add a file" — the window's own "The file" (the chosen file replaces the one before). */
  onOrderUploadPick?: (files: File[]) => void
  onOrderUploadConfirm?: () => void
  onOrderUploadCancel?: () => void
  onOrderUploadDismiss?: () => void
  // ---- end F-OF-103
  // ---- F-OF-104 (F7-B1, F7-B3): "Try again" on a file the viewer could not open; a card's picture that no longer loads is asked again
  onViewerRetry?: (fileId: string) => void
  onOrderPreviewFailed?: (fileId: string) => void
  // ---- end F-OF-104
  // ---- F-OF-201 … F-OF-203 ("Waiting for files"): the band's doors and windows (use-file-asks) ----
  onAskNew?: () => void
  onAskDoor?: (askId: string, door: AskDoor) => void
  /** owr-s2-f3c (F3b; P files.js:30): "Attach a mockup" on a waiting line — the picked file goes on that line as its ARTWORK (who may). */
  onAttachMockup?: (lineId: string, file: File) => void
  onAskWindow?: (next: AskWindow) => void
  onAskSubmit?: () => void
  onAskClose?: () => void
  onAskRetryPicks?: () => void
  onAskDismiss?: () => void
  // ---- end F-OF-201
  // ---- F-OF-302 / F-OF-304 (W3): a card's ⋯ act on one of the order's own files; "Use on another record…" on them; the act's notice
  onOrderAct?: (act: OrderFileAct, fileId: string) => void
  orderUseOn?: UseOnActions
  onActNoticeDismiss?: () => void
  // ---- end F-OF-302
  // ---- s3-files (N11, N31): the ONE list's doors ----
  /** A tile's ⋯ act (Rename… · Replace… · Versions… · Send to the customer · Has prices; "Show in the chat" is onOrderMessage). */
  onTileAct?: (act: Exclude<TileAct, 'chat' | 'remove'>, fileId: string) => void
  /** Remove (the tile's ⋯, or the chosen tiles' "Remove N"): no "are you sure" — "File removed · Undo" puts them back. */
  onTilesRemove?: (fileIds: readonly string[]) => void
  /** Put back: a removed file (the "Removed (n)" fold, or the toast's Undo). */
  onPutBack?: (fileIds: readonly string[]) => void
  /** Download all: the ONE zip of what the reader may open (the viewer offers it too). */
  onDownloadAll?: () => void
  /** The office saw the customer's change after the print (POST /sales/orders/:orderId/file-change-seen): the notice's [Seen]. */
  onFileChangeSeen?: () => Promise<unknown>
  // ---- end s3-files
}

// ---- B-TH-280: the files in depth (B-W2b-177) in this window — the container (the docked thread) fills these slots with the depth
// parts of record-panels/files (the old record panels' Files tab went): a document's type and expiry, Versions, Mark up, What it is.
export interface FilesViewSlots {
  /** Above the list: what a depth action did, a documents read that failed, how to add what a move needs, the party's documents. */
  readonly top?: ReactNode
  /** Beside a document's audience marks: its document type and expiry. */
  readonly tags?: (fileId: string) => ReactNode
  /** Beside "Use on another record…": the document's own actions (Versions, Mark up, What it is). */
  readonly rowActions?: (fileId: string) => ReactNode
  /** The pop-ups those actions open, drawn after the window (DS Modals stack over it). */
  readonly overlays?: ReactNode
}
// ---- end B-TH-280

const KIND_ICON: Readonly<Record<FileKind, ReactNode>> = {
  PHOTO: <ImageIcon size={18} aria-hidden />,
  DOCUMENT: <FileText size={18} aria-hidden />,
  CERTIFICATE: <BadgeCheck size={18} aria-hidden />,
  FISCAL_ARCHIVE: <Receipt size={18} aria-hidden />,
  AUDIO: <AudioLines size={18} aria-hidden />,
  ATTACHMENT: <Paperclip size={18} aria-hidden />,
}

/**
 * The Files view (B-TH-299, T9; picture 9 drawn to the approved pictures' look): all files of ONE record in a centred window
 * up to 1160 px (the DS Modal "detail": a full-screen sheet on a phone) — groups, versions (the one in force, Restore),
 * real multi-select (a box per file, the header box, shift-click) with a counted bulk bar (Download · Share with <customer>
 * · Make office only · Delete; a legal hold refuses Delete), the upload (kind and audience asked once; the audience starts
 * on Office), retention, legal hold and quarantine read-only, "Missing before Shipped". Keys: ↑ / ↓ between files, x
 * chooses, Enter opens. Draws one view model, fetches nothing.
 */
export function FilesView({ model, actions, slots }: { model: FilesViewModel; actions?: FilesViewActions; /* B-TH-280 */ slots?: FilesViewSlots }) {
  return (
    <WithMessages namespaces={[FILES_VIEW_NS, 'record-thread-files', 'lists', /* B-TH-231 */ 'search', /* B-CP-014 */ 'record-files', /* F-OF-201: the order's window draws the band */ ASKS_NS]}>
      <View model={model} actions={actions} slots={slots} />
    </WithMessages>
  )
}

function View({ model, actions, slots }: { model: FilesViewModel; actions?: FilesViewActions | undefined; slots?: FilesViewSlots | undefined }) {
  const t = useT(FILES_VIEW_NS)
  const locale = useLocale()
  const place = { locale, ...(model.timeZone ? { timeZone: model.timeZone } : {}) }
  const listRef = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<string | null>(null)
  const useOnWords = useT('record-thread-files')

  const groups = model.files ? filesGroups(model.files, model.record) : []
  const order = groups.flatMap((group) => group.series.map((one) => one.latest.id))
  const latest = new Map(groups.flatMap((group) => group.series.map((one) => [one.latest.id, one.latest] as const)))
  const chosen = model.selected.filter((fileId) => latest.has(fileId)).map((fileId) => latest.get(fileId)!)
  const reach = bulkReach(chosen, model.party, model.can)
  // B-TH-231: the chosen files a carry may take (available, not a sheet locked for this reader).
  const carry = model.can.upload && actions?.onUseOn ? carriable(chosen).map((file) => file.id) : []
  const allChosen = order.length > 0 && chosen.length === order.length
  // F-CP-144: the record's priced documents this reader may not open — never in a group, counted on one line.
  const pricedLocked = model.files ? pricedLockedIn(model.files, model.record) : 0

  const choose = (fileId: string, on: boolean, range: boolean) => {
    const ids = range ? rangeOf(order, anchor, fileId) : [fileId]
    const next = on ? [...new Set([...model.selected, ...ids])] : model.selected.filter((one) => !ids.includes(one))
    setAnchor(fileId)
    actions?.onSelect?.(next.filter((one) => latest.has(one)))
  }

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, select, textarea')) return
    const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-row]') ?? [])]
    const at = rows.indexOf(target.closest('button[data-row]') as HTMLButtonElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (rows.length === 0) return
      event.preventDefault()
      rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus()
    } else if (event.key.toLowerCase() === 'x' && at >= 0) {
      event.preventDefault()
      const fileId = rows[at]!.dataset.row!
      choose(fileId, !model.selected.includes(fileId), event.shiftKey)
    }
  }

  const title = t('title', { record: model.record.label })
  return (
    <>
      <Modal
        open
        onClose={() => actions?.onClose?.()}
        size="detail"
        title={title}
        subtitle={model.order ? (model.order.read ? t('subtitle', { count: model.order.read.total }) : undefined) /* F-SA-237 */ : model.files ? t('subtitle', { count: order.length }) : undefined}
        footer={
          <>
            {/* Owner rule 2026-10-29: the keys live in ONE information icon in the footer, never above the list. */}
            <ListKeysInfo keys={[{ keys: ['↑', '↓'], does: t('keys.move') }, { keys: ['x'], does: t('keys.choose') }, { keys: ['Shift', 'click'], does: t('keys.range') }, { keys: ['Enter'], does: t('keys.open') }]} />
            <span className="grow" />
            <Button onClick={() => actions?.onClose?.()}>{t('close')}</Button>
          </>
        }
      >
        <div className="fw-rtv">
          {model.missing.map((missing) => (
            <Banner key={missing.id} tone={missing.level === 'BLOCK' ? 'danger' : 'warning'} title={t(missing.level === 'BLOCK' ? 'missing.block' : 'missing.warn', { document: missing.document, status: missing.before })} />
          ))}
          {model.refused.length > 0 && (
            <Banner
              tone="danger"
              title={t('refused.title', { count: model.refused.length })}
              action={actions?.onDismissRefused ? <Button size="sm" variant="quiet" onClick={actions.onDismissRefused}>{t('refused.dismiss')}</Button> : undefined}
            >
              <ul className="fw-rtv-refused">
                {model.refused.map((one) => (
                  <li key={one.name}>
                    <strong>{one.name}</strong>: {one.reason}
                  </li>
                ))}
              </ul>
            </Banner>
          )}
          {(model.held?.length ?? 0) > 0 && <HeldUploads names={model.held ?? []} onDismiss={actions?.onDismissRefused} /* F-OF-103 (F5-B6) */ />}
          {slots?.top /* B-TH-280 */}

          {model.problem === 'forbidden' ? (
            <EmptyState icon={<Lock size={22} aria-hidden />} title={t('forbidden.title')} description={t('forbidden.body')} />
          ) : model.problem === 'read' ? (
            <Banner tone="danger" title={t('problem.read')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('problem.retry')}</Button>} />
          ) : (
            <>
              {/* F-OF-103: a SalesOrder's window draws no own drop area — the order's body has its one "Add files…" (one Add per window). */}
              {model.order ? null : model.can.upload && !model.uploadHeld ? (
                <FileDropzone multiple onFiles={(files) => actions?.onDrop?.(files)} hint={t('upload.hint')} />
              ) : (
                <p className="fw-rtv-held">
                  <Lock size={14} aria-hidden /> {model.uploadHeld ?? t('upload.noRight')}
                </p>
              )}
              {model.order ? (
                <OrderFilesView model={model.order} party={model.party} actions={actions} place="window" />
              ) : model.files === null ? (
                <div className="fw-rtv-loading" role="status" aria-label={t('loading')}>
                  {[0, 1, 2].map((row) => (
                    <Skeleton key={row} height={44} />
                  ))}
                </div>
              ) : order.length === 0 && pricedLocked === 0 ? (
                <EmptyState icon={<FolderOpen size={22} aria-hidden />} title={t('empty.title')} description={t(model.can.upload ? 'empty.bodyUpload' : 'empty.body')} />
              ) : (
                <>
                  {pricedLocked > 0 && <PricedLockLine count={pricedLocked} /* F-CP-144 */ />}
                  {order.length > 0 && (
                  <>
                  <div className="fw-rtv-tools">
                    <Checkbox
                      label={allChosen ? t('select.none', { count: order.length }) : t('select.all', { count: order.length })}
                      checked={allChosen}
                      onChange={(event) => actions?.onSelect?.(event.target.checked ? order : [])}
                    />
                  </div>
                  {chosen.length > 0 && (
                    <BulkActionBar count={chosen.length} noun={t('bulk.noun', { count: chosen.length }) /* F-OF-102 (P0-B4): "1 file" */}>
                      <Button size="sm" heldReason={reach.download.length === 0 ? t('bulk.noneDownload') : null} onClick={() => actions?.onBulk?.('download', reach.download)}>
                        <Download size={14} aria-hidden /> {t('bulk.download', { count: reach.download.length })}
                      </Button>
                      {/* F-OF-102 (F6-B5): a door the reader has no right to is hidden; held with words only by what is chosen. */}
                      {model.party && model.can.share && (
                        <Button size="sm" heldReason={reach.share.length === 0 ? t('bulk.allShared', { party: model.party.name }) : null} onClick={() => actions?.onBulk?.('share', reach.share)}>
                          <Share2 size={14} aria-hidden /> {t('bulk.share', { party: model.party.name, count: reach.share.length })}
                        </Button>
                      )}
                      {model.can.share && (
                        <Button size="sm" heldReason={reach.officeOnly.length === 0 ? t('bulk.allOffice') : null} onClick={() => actions?.onBulk?.('officeOnly', reach.officeOnly)}>
                          <ShieldOff size={14} aria-hidden /> {t('bulk.officeOnly', { count: reach.officeOnly.length })}
                        </Button>
                      )}
                      {model.can.delete && (
                        <Button size="sm" variant="danger" heldReason={reach.remove.length === 0 ? t('bulk.allHeld') : null} onClick={() => actions?.onBulk?.('remove', reach.remove)}>
                          <Trash2 size={14} aria-hidden /> {t('bulk.remove', { count: reach.remove.length })}
                        </Button>
                      )}
                      {model.can.upload && actions?.onUseOn && (
                        <Button size="sm" heldReason={carry.length === 0 ? t('bulk.noneDownload') : null} onClick={() => actions.onUseOn?.(carry)}>
                          <Copy size={14} aria-hidden /> {useOnWords('useOn.bulk', { count: carry.length })}
                        </Button>
                      )}
                      {reach.onHold > 0 && <span className="fw-rtv-muted">{t('bulk.onHold', { count: reach.onHold })}</span>}
                      {/* In the reader's language: the design system's own Clear says it in English. */}
                      <Button size="sm" variant="quiet" onClick={() => actions?.onSelect?.([])}>
                        {t('bulk.clear')}
                      </Button>
                    </BulkActionBar>
                  )}
                  <div ref={listRef} className="fw-rtv-groups" onKeyDown={keys}>
                    {groups.map((group) => (
                      <section key={group.key} className="fw-rtv-group" aria-label={groupWords(group.group, model.party, t)}>
                        <h3 className="fw-rtv-group-title">
                          {groupWords(group.group, model.party, t)} <span className="fw-rtv-muted">{group.series.length}</span>
                        </h3>
                        <ul className="fw-rtv-rows">
                          {group.series.map((one) => (
                            <Row key={one.key} series={one} model={model} actions={actions} slots={slots} place={place} chosen={model.selected.includes(one.latest.id)} onChoose={(on, range) => choose(one.latest.id, on, range)} />
                          ))}
                        </ul>
                      </section>
                    ))}
                  </div>
                  </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </Modal>
      {model.upload && <UploadDialog ask={model.upload} party={model.party} busy={model.busy ?? false} onChange={actions?.onUploadChange} onConfirm={actions?.onUploadConfirm} onCancel={actions?.onUploadCancel} />}
      {!model.order && <FileActWindows state={model.acts} actions={actions} /* F-OF-303: the order's body draws its own */ />}
      {slots?.overlays /* B-TH-280 */}
    </>
  )
}

// ---- F-CP-144 (customer page plan C4; design 11-money §4.5; B-CP-014): the PRICED lock card — the record's priced documents this
// reader may not open, as ONE counted line: no name, no preview, nothing to choose, open or attach ("2 priced documents — you cannot
// open them · Only people who see prices open it.").
function PricedLockLine({ count }: { count: number }) {
  const words = useT('record-files')
  return (
    <p className="fw-rtv-held" role="note">
      <Lock size={14} aria-hidden /> <span>{words('priced.lockedCount', { count })}</span> <span className="fw-rtv-muted">{words('priced.lockedWhy')}</span>
    </p>
  )
}
// ---- end F-CP-144

function groupWords(group: ReturnType<typeof filesGroups>[number]['group'], party: FilesParty | null, t: (key: string) => string): string {
  if (group.by === 'kind') return t(`group.kind.${group.kind}`)
  if (group.origin === 'party') return t(`group.origin.party.${party?.role ?? 'customer'}`)
  return t(`group.origin.${group.origin}`)
}

function Row({ series, model, actions, slots, place, chosen, onChoose }: { series: FileSeries; model: FilesViewModel; actions?: FilesViewActions | undefined; slots?: FilesViewSlots | undefined; place: { locale: 'it' | 'en'; timeZone?: string }; chosen: boolean; onChoose: (on: boolean, range: boolean) => void }) {
  const t = useT(FILES_VIEW_NS)
  const fileWords = useT('record-thread-files')
  const searchWords = useT('search')
  const pricedWords = useT('record-files') // B-CP-014
  const file = series.latest
  const version = versionMark(series)
  // B-TH-231: a copy says where it came from; a sheet locked for this reader is named as such, never by its own name.
  // B-CP-014: a priced document locked for this reader names its lock, and no source (its origin is blank for them too).
  const source = file.locked === 'PRICED' ? null : sourceLine(file)
  const name = file.locked === 'PRICED' ? pricedWords('priced.locked') : file.locked ? fileWords('locked.sheet') : file.name
  const { marks, more } = audienceMarks(file, model.party)
  const held = file.status === 'QUARANTINED'
  const lines = keepLines(file, model.now)
  // B-TH-280: a sheet locked for this reader has no depth actions (they cannot open it).
  const rowActions = file.locked ? null : (slots?.rowActions?.(file.id) ?? null)
  // F-CP-144: Mark as priced (anyone who reaches the record), or take the mark off (the file opens for this reader: they see prices).
  const mark = actions?.onPriced ? pricedMarkOf(file, { mark: model.can.mark ?? false }) : null
  return (
    <li className={`fw-rtv-row${chosen ? ' is-chosen' : ''}`}>
      <span
        className="fw-rtv-check"
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).tagName === 'INPUT' && event.shiftKey) {
            event.preventDefault()
            onChoose(!chosen, true)
          }
        }}
      >
        <Checkbox label={<span className="nds-vh">{t('select.one', { name })}</span>} checked={chosen} onChange={(event) => onChoose(event.target.checked, false)} />
      </span>
      <span className={`fw-rtv-pic${held ? ' is-held' : ''}`} aria-hidden>
        {/* F-CP-144: never a preview of a locked file. */}
        {previewOf(file) && !held ? <img src={previewOf(file)!} alt="" /> : held || file.locked ? <Lock size={18} /> : KIND_ICON[file.kind]}
      </span>
      <span className="fw-rtv-main">
        <button type="button" className="fw-rtv-name" data-row={file.id} onClick={(event) => actions?.onOpen?.(file.id, event.currentTarget)}>
          {file.locked && <Lock size={13} aria-hidden />} {name}
        </button>
        <span className="fw-rtv-meta">
          {fileWords(`kind.${file.kind}`)} · {sizeWords(file.sizeBytes, place.locale)} · {formatDate(file.createdAt, place)}
          {version && <> · {t('version.inForce', { n: version })}</>}
        </span>
        {source && <span className="fw-rtv-meta">{fileWords(source.key, source.params ? { ...source.params, type: file.source ? searchWords(typeKey(file.source.recordType)) : '' } : undefined)}</span>}
        {/* B-TH-283 (B-TH-083): a measurement sheet — who may not open it reads why; who may, that each opening is recorded. */}
        {file.locked && <span className="fw-rtv-meta">{file.locked === 'PRICED' ? pricedWords('priced.lockedWhy') /* B-CP-014 */ : fileWords('locked.sheetWhy')}</span>}
        {file.sheet && <span className="fw-rtv-meta">{fileWords('sheet.recorded')}</span>}
        <span className="fw-rtv-marks">
          {marks.map((mark) => (
            <Tag key={mark} tone={mark === 'otherParty' ? 'danger' : mark === 'office' ? 'neutral' : mark === 'floor' ? 'warning' : 'info'}>
              {fileWords(`audience.${mark}`)}
            </Tag>
          ))}
          {more > 0 && <Tag tone="neutral">{`+${more}`}</Tag>}
          {slots?.tags?.(file.id) /* B-TH-280: its document type and expiry */}
          {lines.map((line) => (
            <Tag key={line.key} tone={line.tone}>
              {t(line.key, line.params?.date ? { date: formatDate(String(line.params.date), place) } : undefined)}
            </Tag>
          ))}
        </span>
        {/* F-CP-144: a priced document this reader opens says so. */}
        {file.priced && <span className="fw-rtv-meta">{pricedWords('priced.isPriced')}</span>}
        {((model.can.upload && actions?.onUseOn && carriable([file]).length > 0) || rowActions || mark) && (
          <span className="fw-rtv-row-actions">
            {model.can.upload && actions?.onUseOn && carriable([file]).length > 0 && (
              <Button size="sm" variant="quiet" heldReason={model.uploadHeld} aria-label={fileWords('useOn.actionFor', { name })} onClick={() => actions.onUseOn?.([file.id])}>
                <Copy size={14} aria-hidden /> {fileWords('useOn.action')}
              </Button>
            )}
            {rowActions /* B-TH-280: Versions, Mark up, What it is */}
            {/* F-CP-144 (B-CP-014): Mark as priced / Take the price mark off. */}
            {mark && (
              <Button size="sm" variant="quiet" title={pricedWords(mark === 'mark' ? 'priced.tickHint' : 'priced.unmarkHint')} aria-label={pricedWords(mark === 'mark' ? 'priced.markFor' : 'priced.unmarkFor', { name })} heldReason={model.busy ? t('upload.busy') : null} onClick={() => actions?.onPriced?.(file.id, mark === 'mark')}>
                {mark === 'mark' ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />} {pricedWords(mark === 'mark' ? 'priced.mark' : 'priced.unmark')}
              </Button>
            )}
          </span>
        )}
        {series.earlier.length > 0 && (
          <Disclosure className="fw-rtv-versions" summary={t('version.earlier', { count: series.earlier.length })}>
            <ul className="fw-rtv-version-list">
              {series.earlier.map((earlier, index) => (
                <li key={earlier.id}>
                  <span>
                    {t('version.line', { n: earlier.versionNo ?? series.earlier.length - index, date: formatDate(earlier.createdAt, place) })}
                    {earlier.supersededAt && <span className="fw-rtv-muted"> · {t('version.replaced', { date: formatDate(earlier.supersededAt, place) })}</span>}
                  </span>
                  <span className="fw-rtv-version-actions">
                    <Button size="sm" variant="quiet" onClick={(event) => actions?.onOpen?.(earlier.id, event.currentTarget)}>
                      {t('version.open')}
                    </Button>
                    {/* F-OF-301 (F5-B11): Restore lives only inside Versions… (one path per job: it asks to confirm and says what it makes). */}
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </span>
    </li>
  )
}

const AUDIENCE_WORD: Readonly<Record<FileAudience, string>> = { OFFICE: 'upload.audience.OFFICE', FLOOR: 'upload.audience.FLOOR', PARTNER: 'upload.audience.PARTNER', LINK: 'upload.audience.LINK' }

/**
 * "Add 2 files": the kind and the audience asked once, in the system's words; the audience starts on Office — the Files window of a
 * record (the dock). owr-s2-13 (M-59 / M-62): an ORDER's files add through the design's "Add a file" (AddFileWindow: Its name, Where it
 * belongs, Who can see it, Prices), and "Upload for this ask" there too; this window keeps the other records' upload as it was.
 */
export function UploadDialog({ ask, party, busy, onChange, onConfirm, onCancel }: { ask: UploadAsk; party: { readonly name: string } | null; busy: boolean; onChange?: ((change: Partial<Pick<UploadAsk, 'kind' | 'audience' | 'sheet' | 'priced' | 'place'>>) => void) | undefined; onConfirm?: (() => void) | undefined; onCancel?: (() => void) | undefined }) {
  const t = useT(FILES_VIEW_NS)
  const fileWords = useT('record-thread-files')
  const pricedWords = useT('record-files') // F-CP-144
  const pricedHeld = uploadPricedHeld(ask) // F-CP-144
  const locale = useLocale()
  const audiences = ask.audiences.filter((audience) => audience !== 'PARTNER' || party !== null)
  const count = ask.files.length
  return (
    <Modal
      open
      onClose={() => onCancel?.()}
      size="md"
      title={t('upload.title', { count })}
      footer={
        <>
          <Button onClick={() => onCancel?.()}>{t('upload.cancel')}</Button>
          <Button variant="primary" heldReason={busy ? t('upload.busy') : uploadAskHeld(ask) ? t(uploadAskHeld(ask)!) : pricedHeld ? pricedWords(pricedHeld) /* F-CP-144 */ : null} onClick={() => onConfirm?.()}>
            {t('upload.confirm', { count })}
          </Button>
        </>
      }
    >
      <div className="fw-rtv-upload">
        {count > 0 && (
          <ul className="fw-rtv-upload-files">
            {ask.files.map((file, index) => (
              <li key={`${index}:${file.name}`}>
                {file.name} <span className="fw-rtv-muted">{sizeWords(file.sizeBytes, locale)}</span>
              </li>
            ))}
          </ul>
        )}
        <Field label={t('upload.kind')}>
          <Select value={ask.kind} onChange={(event) => onChange?.({ kind: event.target.value as FileKind })}>
            {ask.kinds.map((kind) => (
              <option key={kind} value={kind}>
                {fileWords(`kind.${kind}`)}
              </option>
            ))}
          </Select>
        </Field>
        {/* B-TH-283 (B-TH-083): the measurement-sheet tick, at upload. */}
        <Checkbox
          label={
            <span>
              {t('upload.sheet')} <span className="fw-rtv-muted">· {t('upload.sheetHint')}</span>
            </span>
          }
          checked={ask.sheet ?? false}
          onChange={(event) => onChange?.({ sheet: event.target.checked })}
        />
        {/* F-CP-144 (B-CP-014): "This file shows prices" — a customer's PO, a price list: then only people who see prices open it. */}
        <Checkbox
          label={
            <span>
              {pricedWords('priced.tick')} <span className="fw-rtv-muted">· {pricedWords('priced.tickHint')}</span>
            </span>
          }
          checked={ask.priced ?? false}
          onChange={(event) => onChange?.({ priced: event.target.checked })}
        />
        {pricedHeld && <p className="fw-rtv-held">{pricedWords(pricedHeld)}</p>}
        <fieldset className="fw-rtv-fieldset">
          <legend className="fw-rtv-legend">{t('upload.who')}</legend>
          {audiences.map((audience) => (
            <RadioCard
              key={audience}
              name="fw-rtv-audience"
              checked={ask.audience === audience}
              selected={ask.audience === audience}
              onChange={() => onChange?.({ audience })}
              title={t(AUDIENCE_WORD[audience], { party: party?.name ?? '' })}
              description={t(`${AUDIENCE_WORD[audience]}Body`, { party: party?.name ?? '' })}
            />
          ))}
        </fieldset>
      </div>
    </Modal>
  )
}

/** F-OF-103 (F5-B6): the files the virus scan holds after an upload — said once, with why; they open once the scan says clean. */
function HeldUploads({ names, others = 0, onDismiss }: { names: readonly string[]; /** s3-files: the files of the same upload that are on the order. */ others?: number; onDismiss?: (() => void) | undefined }) {
  const t = useT(FILES_VIEW_NS)
  return (
    <Banner tone="warning" title={t('upload.heldTitle', { count: names.length })} action={onDismiss ? <Button size="sm" variant="quiet" onClick={onDismiss}>{t('refused.dismiss')}</Button> : undefined}>
      <p className="fw-rtv-muted">{t('keep.scanPending')}</p>
      <ul className="fw-rtv-refused">
        {names.map((name, index) => (
          <li key={`${index}:${name}`}>{name}</li>
        ))}
      </ul>
      {others > 0 && <p className="fw-rtv-muted">{t('refused.others', { count: others })}</p>}
    </Banner>
  )
}

/** F-OF-103: the refused files of the last upload, with why (F5-B7: the API's words) — the order's body says them as the window does. */
function RefusedUploads({ refused, others = 0, onDismiss }: { refused: readonly { readonly name: string; readonly reason: string }[]; /** s3-files: the files of the same upload that are on the order. */ others?: number; onDismiss?: (() => void) | undefined }) {
  const t = useT(FILES_VIEW_NS)
  return (
    <Banner tone="danger" title={t('refused.title', { count: refused.length })} action={onDismiss ? <Button size="sm" variant="quiet" onClick={onDismiss}>{t('refused.dismiss')}</Button> : undefined}>
      <ul className="fw-rtv-refused">
        {refused.map((one, index) => (
          <li key={`${index}:${one.name}`}>
            <strong>{one.name}</strong>: {one.reason}
          </li>
        ))}
      </ul>
      {others > 0 && <p className="fw-rtv-muted">{t('refused.others', { count: others })}</p>}
    </Banner>
  )
}

/** F-OF-103: files dropped anywhere on Files go to "Add files…" (the window asks where they go and what they are). */
function dropOn(onFiles: ((files: File[]) => void) | null) {
  if (!onFiles) return {}
  return {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (event.dataTransfer?.types?.includes('Files')) event.preventDefault()
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const files = [...(event.dataTransfer?.files ?? [])]
      if (files.length === 0) return
      event.preventDefault()
      onFiles(files)
    },
  }
}

// ── F-SA-237 (sales page plan N9, picks P14, R7) ──────────────────────────────────────────────────────────────────────────────

/** F-OF-101: the catalogues the order files body speaks (the tab's head, menu and ⓘ draw inside the same ones). */
export const ORDER_FILES_NS: readonly string[] = [FILES_VIEW_NS, 'record-thread-files', 'lists', /* F-CP-144 */ 'record-files', /* F-OF-201 */ ASKS_NS, /* F-OF-302: Use on…, an act's notice */ 'search', 'record-thread']

/**
 * The order files body on its own (the order's Files tab mounts it; this window mounts it for a SalesOrder). F-OP-125: `place` — the
 * tab (its keys in the Files section's ⓘ, F-OF-101) or the thread's Files window (narrower cards; its keys are the window's footer).
 */
export function OrderFilesBody({ model, party, actions, place = 'tab' }: { model: OrderFilesModel; party: { readonly name: string } | null; actions?: FilesViewActions; place?: 'tab' | 'window' }) {
  return (
    <WithMessages namespaces={ORDER_FILES_NS}>
      <OrderFilesView model={model} party={party} actions={actions} place={place} />
    </WithMessages>
  )
}

/**
 * s3-files (owner round 12-17, N11 + N31 "Files like Gmail"; contract session-3/build/pr1-files-contract.md § 7; pictures 14–17) — the ONE
 * list of a sales order's files, the same on both doors (the office's Files tab and the order's chat window; the portal's Files tab and a
 * Draft / Sent order): the drop line (drop, paste or choose: the files go at once, nothing to fill in), tick boxes with "Download N ·
 * Remove N", ONE grid of tiles — the preview (its kind in the corner), the name, "from <who> · day · size", Download and ⋯ (Rename… ·
 * Replace… · Versions… | Send to the customer · Has prices · Show in the chat | Remove: each only where it can act, `canChange` for the
 * three changes) — no groups, no "who can see", no prices choice; a phone shows 4 tiles and "+ N more files"; "Removed (n)" folds at the
 * end with Put back; Remove says "File removed · Undo" (no "are you sure": it can come back). The big viewer walks every file ← / → with
 * Download and Download all. Keys: ← / → / ↑ / ↓ between tiles (↑ / ↓ by one grid row), x chooses, Enter opens.
 */
function OrderFilesView({ model, party, actions, place = 'window' }: { model: OrderFilesModel; party: { readonly name: string } | null; actions?: FilesViewActions | undefined; place?: 'tab' | 'window' }) {
  const t = useT(FILES_VIEW_NS)
  const askT = useT(ASKS_NS) // F-OF-201
  const fileWords = useT('record-thread-files')
  const locale = useLocale()
  const listRef = useRef<HTMLDivElement>(null)
  const [everyTile, setEveryTile] = useState(false) // s3-files: a phone's "+ N more files"
  // ---- F-OP-126 (R-14): the tiles in view, 200 px ahead (an IntersectionObserver); only those are asked a preview ----
  const onVisible = actions?.onOrderVisible
  const report = useRef(onVisible)
  report.current = onVisible
  const shown = !!model.read && !model.problem
  useEffect(() => {
    const list = listRef.current
    if (!shown || !list || typeof IntersectionObserver === 'undefined' || !report.current) return
    const inView = new Set<string>()
    const order = () => [...list.querySelectorAll<HTMLElement>('li[data-card-id]')].map((card) => card.dataset.cardId!).filter((id) => inView.has(id))
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.cardId!
          if (entry.isIntersecting) inView.add(id)
          else inView.delete(id)
        }
        report.current?.(order())
      },
      { rootMargin: '200px' },
    )
    for (const card of list.querySelectorAll<HTMLElement>('li[data-card-id]')) observer.observe(card)
    return () => observer.disconnect()
  }, [shown, model.read])
  // ---- end F-OP-126
  // ---- s3-files: paste files anywhere on the tab (never into a field: a chat box keeps its own paste); the window takes them on itself ----
  const customer = model.face === 'customer' // F-SA-238: the portal's face of the same body
  const mayAdd = !!actions?.onOrderAdd && (customer || !!model.may?.upload)
  const add = useRef(actions?.onOrderAdd)
  add.current = actions?.onOrderAdd
  useEffect(() => {
    if (!mayAdd || place !== 'tab' || typeof document === 'undefined') return
    const onPaste = (event: ClipboardEvent) => {
      const files = pastedFiles(event)
      if (files.length === 0 || inField(event.target)) return
      event.preventDefault()
      add.current?.(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [mayAdd, place])
  // ---- end s3-files
  if (model.problem) return <Banner tone="danger" title={t('problem.read')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('problem.retry')}</Button>} />
  if (!model.read) {
    return (
      <div className="fw-rtv-loading" role="status" aria-label={t('loading')}>
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} height={44} />
        ))}
      </div>
    )
  }
  const read = model.read
  const face: TileFace = customer ? 'customer' : 'office'
  const sections = orderSectionsOf(read, face)
  const files = tileFilesOf(read, face)
  const ids = new Set(files.map((file) => file.id))
  const worksheets = customer ? [] : sections.flatMap((section) => section.worksheets) // F-OP-125 (B5): a made-to-measure line's worksheet
  const heldOwn = customer ? [] : sections.flatMap((section) => section.held) // F-OF-102: the reader's own uploads the scan holds
  const counted = customer ? null : orderCountedOf(read, sections)
  const now = Date.now()
  const changeOf = (file: OrderFile) => tileChangeOf(file, { face, orderId: read.order.id, may: model.may, readOnly: !!model.readOnly, now })
  const choosable = files.filter((file) => !foldedOf(file)) // F-OF-101: a paper kept by law is never chosen
  const chosen = choosable.filter((file) => model.selected.includes(file.id))
  const bulk = tilesBulkOf(chosen, changeOf)
  const allChosen = choosable.length > 0 && chosen.length === choosable.length
  const moving = new Set(model.moving ?? [])
  const choose = (fileId: string, on: boolean) => actions?.onOrderSelect?.(on ? [...new Set([...model.selected, fileId])] : model.selected.filter((one) => one !== fileId))
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, select, textarea')) return
    const cards = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-row]') ?? [])]
    const current = target.closest('button[data-row]') as HTMLButtonElement | null
    const at = current ? cards.indexOf(current) : -1
    const arrow = ARROWS.find((key) => key === event.key)
    if (arrow) {
      if (cards.length === 0) return
      event.preventDefault()
      const next = at < 0 ? 0 : cardStep(at, cards.length, arrow, columnsOf(current))
      if (next !== null) cards[next]?.focus()
    } else if (event.key.toLowerCase() === 'x' && at >= 0) {
      const fileId = cards[at]!.dataset.row!
      if (!ids.has(fileId) || !actions?.onOrderSelect || choosable.every((file) => file.id !== fileId)) return
      event.preventDefault()
      choose(fileId, !model.selected.includes(fileId))
    }
  }
  const empty = files.length === 0 && worksheets.length === 0 && heldOwn.length === 0 && (!counted || (counted.locked === 0 && counted.checking === 0))
  const words = { t, fileWords, locale, askT }
  // ---- owr-s2-41 step 2 (S1's yes; prototype dl.js:80): the design's acts on the file the viewer shows — "Versions and details…" (office,
  // where the card's acts hold that window), "Open Money", "Zoom…", "Measurements"; s3-files (picture 17): "Download all" on every file.
  // Each closes the viewer first: the design opens ONE window at a time.
  const byId = new Map(orderFilesOf(read).map((file) => [file.id, file]))
  const viewerActs = (shown: ViewerFile): FileViewerAction[] => {
    const file = byId.get(shown.id)
    const acts = orderViewerActsOf(file, {
      details: (one) => !customer && !!actions?.onOrderAct && cardMenuOf(orderFileActsOf(one, { orderId: read.order.id, may: model.may, readOnly: !!model.readOnly, now: Date.now(), versions: !!model.versionsHere })).some((act) => act.act === 'details'),
      money: !!actions?.onViewerMoney,
      zoom: (one) => !!actions?.onViewerZoom && !!actions.viewerZoomOf?.(one.id),
      measurements: (one) => !!actions?.viewerMeasurementsOf?.(one),
    })
    const out = acts.map((act): FileViewerAction =>
      act === 'measurements'
        ? {
            key: 'measurements',
            label: t('order.measurements'),
            icon: Ruler,
            onPress: () => {
              const href = file ? actions?.viewerMeasurementsOf?.(file) : null
              if (href) window.open(href, '_blank', 'noopener')
            },
          }
        : act === 'zoom'
          ? {
              key: 'zoom',
              label: t('order.zoom'),
              icon: Expand,
              onPress: () => {
                actions?.onViewerClose?.()
                actions?.onViewerZoom?.(shown.id)
              },
            }
          : act === 'details'
            ? {
                key: 'details',
                label: t('acts.menu.details'),
                icon: SlidersHorizontal,
                onPress: () => {
                  actions?.onViewerClose?.()
                  actions?.onOrderAct?.('details', shown.id)
                },
              }
            : {
                key: 'money',
                label: t('order.openMoney'),
                icon: Landmark,
                afterChat: true,
                onPress: () => {
                  actions?.onViewerClose?.()
                  actions?.onViewerMoney?.()
                },
              },
    )
    // s3-files (picture 17): Download all — the ONE zip of what the reader may open, from the viewer too.
    if (actions?.onDownloadAll && files.length > 1) out.push({ key: 'downloadAll', label: t('tiles.downloadAll'), icon: Download, afterChat: true, onPress: () => actions.onDownloadAll?.() })
    return out
  }
  // ---- end owr-s2-41 step 2
  const outcome = customer ? null : (model.uploadOutcome ?? null)
  const toCheck = customer ? new Set<string>() : arrivedFileIds(read.asks) // F-OF-201: files that came for an ask, still to check
  const tileDoors = { change: !!actions?.onTileAct, remove: !!actions?.onTilesRemove, versions: !!actions?.onTileAct && !!model.versionsHere, send: !!actions?.onTileAct, prices: !!actions?.onTileAct, chat: !!actions?.onOrderMessage }
  const removed = model.removed?.files ?? null
  const more = Math.max(0, files.length + worksheets.length + heldOwn.length - PHONE_TILES)
  return (
    <FilesToasts>
      <div className={`fw-rtv-order${place === 'window' ? ' is-window' : ''} fw-of-body fw-ft`} {...dropOn(mayAdd ? (dropped) => actions?.onOrderAdd?.(dropped) : null)} onPaste={place === 'window' && mayAdd ? (event) => {
        const pasted = pastedFiles(event.nativeEvent)
        if (pasted.length === 0 || inField(event.target)) return
        event.preventDefault()
        actions?.onOrderAdd?.(pasted)
      } : undefined}>
        {/* F-OF-103: the order's thread window has no head of its own — its one Add is here (the tab's sits in the Files head). */}
        {place === 'window' && mayAdd && !customer && (
          <div className="fw-of-wbar">
            <AddFilesButton onFiles={(picked) => actions?.onOrderAdd?.(picked)} label={t('tiles.add')} />
          </div>
        )}
        {/* F-OF-201: the order's thread window draws "Waiting for files" above the files (the tab draws it in its own section). */}
        {place === 'window' && !customer && model.asks && read.asks && (
          <section className="fw-of-asks-w" aria-label={askT('band.title')}>
            <AsksWindowHead read={read} state={model.asks} onAsk={actions?.onAskNew} />
            <AsksBody read={read} state={model.asks} actions={actions} customer={party?.name ?? null} />
          </section>
        )}
        {/* s3-files: the files that went too are said once, under the first of the two ("The others are on the order."). */}
        {outcome && outcome.refused.length > 0 && <RefusedUploads refused={outcome.refused} others={outcome.added ?? 0} onDismiss={actions?.onOrderUploadDismiss} />}
        {outcome && outcome.held.length > 0 && <HeldUploads names={outcome.held} others={outcome.refused.length > 0 ? 0 : (outcome.added ?? 0)} onDismiss={actions?.onOrderUploadDismiss} />}
        {model.acts?.notice && <ActNoticeLine notice={model.acts.notice} onDismiss={actions?.onActNoticeDismiss} /* F-OF-304: one notice */ />}
        {/* s3-files (pictures 14–16): the drop line — drop, paste or choose; the files go at once on the order (nothing to fill in). */}
        {mayAdd && <DropLine onFiles={(dropped) => actions?.onOrderAdd?.(dropped)} busy={model.busy ?? false} />}
        {counted && <CountedLine counted={counted} />}
        {read.truncated && <p className="fw-rtv-muted">{t('order.truncated', { count: read.total })}</p>}
        {empty ? (
          // P0-B6: the tab's head already says "No files yet" (one line, no box); the window and the portal say it here.
          // s3-files: nor over "Removed (n)" on the portal (the head said it; the fold is what is there).
          place === 'tab' && (!customer || (removed?.length ?? 0) > 0) ? null : <EmptyState icon={<FolderOpen size={22} aria-hidden />} title={t(customer ? 'order.empty.customer' : 'order.empty.title')} description={mayAdd ? t('order.empty.add') : undefined} />
        ) : (
          <>
            {place === 'window' && choosable.length > 0 && (
              <div className="fw-rtv-tools">
                {/* F-OF-102 (P0-B5): one Clear only — the bar's; the box says "Choose all" (unticking it clears too). */}
                <Checkbox label={t('select.all', { count: choosable.length })} checked={allChosen} onChange={(event) => actions?.onOrderSelect?.(event.target.checked ? choosable.map((file) => file.id) : [])} />
              </div>
            )}
            {chosen.length > 0 && (
              // s3-files: "Download N · Remove N" (Remove only the files this reader may remove; it can come back: no "are you sure").
              <BulkActionBar count={chosen.length} noun={t('bulk.chosen', { count: chosen.length })}>
                <Button size="sm" onClick={() => actions?.onOrderBulk?.('download', bulk.download)}>
                  <Download size={14} aria-hidden /> {t('bulk.download', { count: bulk.download.length })}
                </Button>
                {actions?.onTilesRemove && bulk.remove.length > 0 && (
                  <Button size="sm" variant="danger-outline" heldReason={model.busy ? t('upload.busy') : null} onClick={() => actions.onTilesRemove?.(bulk.remove)}>
                    <Trash2 size={14} aria-hidden /> {t('tiles.bulkRemove', { count: bulk.remove.length })}
                  </Button>
                )}
                <Button size="sm" variant="quiet" onClick={() => actions?.onOrderSelect?.([])}>
                  {t('bulk.clear')}
                </Button>
              </BulkActionBar>
            )}
            <div ref={listRef} className="fw-ft-list" onKeyDown={keys}>
              <ul className={`fw-ft-tiles${everyTile ? ' is-all' : ''}`} aria-label={t('tiles.label')}>
                {files.map((file) => (
                  <Tile
                    key={file.id}
                    file={file}
                    face={face}
                    chosen={model.selected.includes(file.id)}
                    onChoose={actions?.onOrderSelect && !foldedOf(file) ? (on) => choose(file.id, on) : null}
                    preview={model.previews?.[file.id]}
                    flag={model.changedAfterPrint === file.id ? 'print' : toCheck.has(file.id) ? 'ask' : null}
                    menu={tileMenuOf(file, { face, change: changeOf(file), orderId: read.order.id, may: model.may, readOnly: !!model.readOnly, seesPrices: model.seesPrices !== false, doors: tileDoors })}
                    busy={moving.has(file.id)}
                    actions={actions}
                    words={words}
                  />
                ))}
                {worksheets.map((sheet) => (
                  <WorksheetCard key={sheet.documentId} sheet={sheet} actions={actions} words={words} />
                ))}
                {heldOwn.map((held) => (
                  <HeldCard key={held.id} held={held} words={words} />
                ))}
              </ul>
              {more > 0 && !everyTile && (
                // s3-files (picture 16): a phone shows 4 tiles, then this; a wider room shows them all (files-tiles.css).
                <Button size="sm" variant="quiet" className="fw-ft-more" onClick={() => setEveryTile(true)}>
                  {t('tiles.more', { count: more })}
                </Button>
              )}
            </div>
          </>
        )}
        {removed && removed.length > 0 && <RemovedFold files={removed} face={face} busy={moving} actions={actions} words={words} />}
        {model.removed?.problem && <p className="fw-rtv-muted">{t('tiles.removed.failed')}</p>}
        <UndoToast undo={model.undo ?? null} onUndo={actions?.onPutBack} />
        {/* F-OP-127: the ONE viewer of these files — ← / → over every file in display order; body data only when asked; Esc back to the tile. */}
        {model.viewer && (
          <FileViewer
            walk="all"
            files={model.viewer.files}
            index={model.viewer.index}
            onIndex={(index) => actions?.onViewerIndex?.(index)}
            onClose={() => actions?.onViewerClose?.()}
            onOpenLocked={actions?.onViewerOpenLocked}
            onDownload={actions?.onViewerDownload}
            onRetry={actions?.onViewerRetry /* F-OF-104 */}
            onGoToMessage={actions?.onOrderMessage ? (messageId) => {
              actions.onViewerClose?.()
              actions.onOrderMessage?.(messageId)
            } : undefined}
            returnFocusTo={model.viewer.returnTo}
            actions={viewerActs /* owr-s2-41 step 2 (S1's yes; dl.js:80) · s3-files: Download all */}
          />
        )}
        {/* owr-s2-13 (M-59 / M-62): "Add a file" — the band's "Upload for this ask" (where it lands and what it is come from the ask). */}
        {model.upload && !customer && (
          <AddFileWindow
            ask={model.upload}
            party={party}
            busy={model.busy ?? false}
            number={read.order.number}
            subject={model.subject ?? null}
            seesPrices={model.seesPrices !== false}
            actions={{ onChange: actions?.onOrderUploadChange, onPick: actions?.onOrderUploadPick, onConfirm: actions?.onOrderUploadConfirm, onCancel: actions?.onOrderUploadCancel }}
          />
        )}
        {/* F-OF-202 / F-OF-203: the band's windows — drawn once by the body, the same for the tab and the order's thread window. */}
        {model.asks && !customer && <AskWindows read={read} state={model.asks} actions={actions} customer={party?.name ?? null} orderLabel={read.order.number} />}
        {/* F-OF-303: the file windows (Rename…; the dock's Who can see… and Delete…) and "Use on another record…" — drawn once. */}
        <FileActWindows state={model.acts} actions={actions} />
        {/* owr-s2-13 (M-59): "Versions and details…" — s3-files: also "Replace…" / "Versions…" (its versions and new version only). */}
        {/* the customer's face never reads the office window — only its own Replace… (versions only, s3-files) */}
        {model.acts?.window?.kind === 'details' && (!customer || model.acts.window.only === 'versions') && <DetailsOf window={model.acts.window} acts={model.acts} read={read} sections={sections} model={model} party={party} actions={actions} words={words} />}
        {!customer && model.useOn && actions?.orderUseOn && <UseOnDialog model={model.useOn} actions={actions.orderUseOn} />}
      </div>
    </FilesToasts>
  )
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const

/** How many tiles one grid row holds where this tile sits (↑ / ↓ move by it). */
function columnsOf(card: HTMLElement | null): number {
  const list = card?.closest('ul')
  if (!list) return 1
  const tiles = [...list.children] as HTMLElement[]
  const shown = tiles.filter((tile) => tile.offsetParent !== null) // a phone's tiles after the 4th are not drawn
  const tops = (shown.length > 0 ? shown : tiles).map((tile) => tile.offsetTop)
  return Math.max(1, tops.filter((top) => top === tops[0]).length)
}

/** s3-files: the files a paste carries (none: a paste of words, left to the page). */
function pastedFiles(event: ClipboardEvent): File[] {
  return [...(event.clipboardData?.files ?? [])]
}

/** A paste into a field (a chat box, a name) is the field's own, never an upload. */
function inField(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
}

/** s3-files: how long "File removed · Undo" stays (an Undo needs time on screen). */
const UNDO_MS = 8000
/** The Removes already said (each Remove is its own `undo`): the tab drawn again does not say the same one again. */
const UNDO_SAID = new WeakSet<NonNullable<OrderFilesModel['undo']>>()

/**
 * s3-files: the ONE place this list's short messages show ("File removed · Undo"; the portal tab's "The file is on the order."). A tab that
 * says its own wraps itself in it, and the list inside uses the same place: two messages stand one over the other, never one on the other.
 * It is the shell's one place (lib/undo/place.tsx); its own only where the list is drawn with no shell.
 */
export function FilesToasts({ children }: { children: ReactNode }) {
  return <OwnToasts>{children}</OwnToasts>
}

/**
 * s3-files: "Add files" — the head's button (the tab's, the portal's, the chat window's) that opens the device's file chooser; the
 * chosen files go at once (nothing to fill in).
 */
export function AddFilesButton({ onFiles, label, size = 'sm', variant = 'secondary', block = false, held = null }: { onFiles: (files: File[]) => void; label: string; size?: 'sm' | 'md' | 'lg'; variant?: 'secondary' | 'primary'; block?: boolean; held?: string | null }) {
  const pick = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button size={size} variant={variant} block={block} heldReason={held} onClick={() => pick.current?.click()}>
        <Plus size={14} aria-hidden /> {label}
      </Button>
      <input
        ref={pick}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          event.target.value = ''
          if (picked.length > 0) onFiles(picked)
        }}
      />
    </>
  )
}

/**
 * s3-files (pictures 14–16): the drop line — "Drop files here, paste, or choose" (the list takes a drop or a paste anywhere on it; "choose"
 * opens the device's chooser). The files go at once; while one goes the line says so.
 */
function DropLine({ onFiles, busy }: { onFiles: (files: File[]) => void; busy: boolean }) {
  const t = useT(FILES_VIEW_NS)
  const pick = useRef<HTMLInputElement>(null)
  return (
    <div className="fw-ft-drop" role="group" aria-label={t('tiles.dropLabel')}>
      <Upload size={16} aria-hidden />
      {busy ? (
        <span role="status">{t('upload.busy')}</span>
      ) : (
        <span>
          <span className="fw-ft-drop-pc">{t('tiles.drop')}</span>
          <span className="fw-ft-drop-ph">{t('tiles.dropPhone')}</span>{' '}
          <Button variant="link" inline onClick={() => pick.current?.click()}>
            {t('tiles.choose')}
          </Button>
        </span>
      )}
      <input
        ref={pick}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          event.target.value = ''
          if (picked.length > 0) onFiles(picked)
        }}
      />
    </div>
  )
}

/** s3-files: "File removed · Undo" — once per Remove (its `seq`), in the reader's language; Undo puts the files back. */
function UndoToast({ undo, onUndo }: { undo: OrderFilesModel['undo'] | null; onUndo?: ((fileIds: readonly string[]) => void) | undefined }) {
  const t = useT(FILES_VIEW_NS)
  const { toast } = useToast()
  const seq = undo?.seq ?? null
  useEffect(() => {
    if (!undo || UNDO_SAID.has(undo)) return
    UNDO_SAID.add(undo)
    const ids = undo.ids
    toast(
      <span className="fw-ft-toast">
        {t('tiles.removedToast', { count: ids.length })}
        {onUndo ? (
          <Button size="sm" variant="secondary" onClick={() => onUndo(ids)}>
            <Undo2 size={14} aria-hidden /> {t('tiles.undo')}
          </Button>
        ) : null}
      </span>,
      'info',
      { duration: UNDO_MS },
    )
    // `seq` names the Remove: the toast is said once per Remove, also when the tab is left and opened again (the page keeps `undo`).
  }, [seq])
  return null
}

type CardWords = { t: (key: string, params?: Record<string, string | number>) => string; fileWords: (key: string, params?: Record<string, string | number>) => string; locale: 'it' | 'en'; /* F-OF-201 */ askT: (key: string, params?: Record<string, string | number>) => string }

/**
 * F-OF-101 (P0-B1, P0-B2): the files the reader may not open, said ONCE under the Files head with the reasons — "3 files you cannot open:
 * 2 priced · 1 outside your role" — and the files the virus scan holds; never named, never "+ 1" under a tile.
 */
function CountedLine({ counted }: { counted: OrderCounted }) {
  const t = useT(FILES_VIEW_NS)
  if (counted.locked === 0 && counted.checking === 0) return null
  const reasons = [counted.priced > 0 ? t('counted.priced', { count: counted.priced }) : null, counted.sheets > 0 ? t('counted.sheets', { count: counted.sheets }) : null, counted.role > 0 ? t('counted.role', { count: counted.role }) : null].filter((part): part is string => part !== null)
  return (
    <p className="fw-of-counted" role="note">
      <Lock size={12} aria-hidden />
      <span>
        {counted.locked > 0 && <b>{`${t('order.leftOut', { count: counted.locked })}:`}</b>}
        {[counted.locked > 0 ? ` ${reasons.join(' · ')}` : '', counted.checking > 0 ? `${counted.locked > 0 ? ' · ' : ''}${t('held.checking', { count: counted.checking })}` : ''].join('')}
      </span>
    </p>
  )
}

const FILE_KINDS: readonly string[] = ['PHOTO', 'DOCUMENT', 'CERTIFICATE', 'FISCAL_ARCHIVE', 'AUDIO', 'ATTACHMENT']

/** A tile's icon when it has no picture: a sheet, a page, else the system's kind. */
function iconOf(file: Pick<OrderFile, 'name' | 'contentType' | 'kind'>): ReactNode {
  const word = tileWordOf(file)
  if (word === 'Excel' || word === 'CSV' || word === 'ODS') return <FileSpreadsheet size={22} aria-hidden />
  if (word === 'Word' || word === 'PDF') return <FileText size={22} aria-hidden />
  return KIND_ICON[(FILE_KINDS.includes(file.kind) ? file.kind : 'ATTACHMENT') as FileKind]
}

/**
 * s3-files (pictures 14–16): one file's tile — its preview (a picture, PDF page 1, else its kind's icon and word; body data a lock) with
 * its kind in the corner, the box that chooses it (on hover, focus or chosen; always on touch), "Changed after the print" (or "For an
 * ask") on top; under it the name, "from <who> · day · size", Download and ⋯. The preview is the tile's ONE open button (the viewer gives
 * the focus back to it).
 */
function Tile({ file, face, chosen, onChoose, preview, flag, menu, busy, actions, words }: { file: OrderFile; face: TileFace; chosen: boolean; onChoose: ((on: boolean) => void) | null; preview?: CardPreview | undefined; flag: 'print' | 'ask' | null; menu: readonly (readonly TileMenuItem[])[]; busy: boolean; actions?: FilesViewActions | undefined; words: CardWords }) {
  const { t, locale } = words
  const card = cardKindOf(file)
  const from = fromWordsOf(file, face)
  // a library paper says what it is first ("Delivery note"), as its card did; so does the design the customer said yes to
  const what = file.documentWords ?? file.said ?? null
  const paper = what ? (locale === 'it' ? what.it : what.en) : null
  const meta = [paper, from ? t(from.key, from.params) : null, ddmmOf(file.at, locale), sizeWords(file.sizeBytes, locale)].filter(Boolean).join(' · ')
  const kind = tileKindOf(file)
  const word = tileWordOf(file)
  const drawn = card !== 'LOCKED' && (preview?.kind === 'picture' || preview?.kind === 'page')
  return (
    <li className={`fw-ft-tile${chosen ? ' is-chosen' : ''}${flag === 'print' ? ' is-changed' : ''}${foldedOf(file) ? ' is-older' : ''}`} data-card-id={file.id}>
      <div className="fw-ft-top">
        <button type="button" className={`fw-ft-pv${card === 'LOCKED' ? ' is-locked' : drawn && preview?.kind === 'page' ? ' is-page' : drawn ? ' is-picture' : ''}`} data-row={file.id} aria-label={t('tiles.open', { name: file.name })} onClick={(event) => actions?.onOrderOpen?.(file.id, 'preview', event.currentTarget)}>
          {card === 'LOCKED' ? (
            <span className="fw-ft-ph is-lock">
              <span className="fw-ft-ic">
                <Lock size={22} aria-hidden />
              </span>
              <span>{t('tiles.bodyData')}</span>
            </span>
          ) : drawn && preview && (preview.kind === 'picture' || preview.kind === 'page') ? (
            // F-OP-126: the small preview, or PDF page 1 drawn here (never the original, never an iframe); F-OF-104: one that no longer loads is asked again.
            <StoreImage src={preview.src} alt="" loading="lazy" decoding="async" onError={preview.kind === 'picture' ? () => actions?.onOrderPreviewFailed?.(file.id) : undefined} />
          ) : (
            <span className="fw-ft-ph">
              <span className="fw-ft-ic">{iconOf(file)}</span>
              {preview?.kind === 'largePdf' ? <span>{t('card.largePdf')}</span> : word !== kind ? <span>{word}</span> : null}
            </span>
          )}
        </button>
        {kind ? (
          <span className="fw-ft-kind" aria-hidden>
            {kind}
          </span>
        ) : null}
        {flag === 'print' ? (
          <span className="fw-ft-flag">
            <Tag tone="danger">
              <TriangleAlert size={12} aria-hidden /> {t('tiles.changedAfterPrint')}
            </Tag>
          </span>
        ) : flag === 'ask' ? (
          <span className="fw-ft-flag">
            <Tag tone="success">{words.askT('file.forAsk')}</Tag>
          </span>
        ) : null}
        {onChoose ? (
          <span className="fw-ft-check">
            <Checkbox label={<span className="nds-vh">{t('select.one', { name: file.name })}</span>} checked={chosen} onChange={(event) => onChoose(event.target.checked)} />
          </span>
        ) : null}
      </div>
      <div className="fw-ft-fd">
        <div className="fw-ft-fx">
          <span className="fw-ft-name" title={file.name}>
            {file.name}
          </span>
          <span className="fw-ft-meta">{meta}</span>
          {/* F-OF-101 (B-OF-003): an annulled DDT's paper, an invoice's replaced file — kept by law, said. */}
          {face === 'office' && file.from.state ? <Tag tone="warning">{t(`order.state.${file.from.state}`)}</Tag> : null}
        </div>
        <span className="fw-ft-acts">
          <Button size="sm" variant="quiet" className="icon" aria-label={t('card.downloadOf', { name: file.name })} title={t('card.download')} onClick={() => actions?.onOrderOpen?.(file.id, 'download')}>
            <Download size={16} aria-hidden />
          </Button>
          <TileMenu file={file} menu={menu} busy={busy} actions={actions} words={words} />
        </span>
      </div>
    </li>
  )
}

const TILE_ICON: Readonly<Record<TileAct, ReactNode>> = {
  rename: <PencilLine size={14} aria-hidden />,
  replace: <Upload size={14} aria-hidden />,
  versions: <Layers size={14} aria-hidden />,
  send: <Send size={14} aria-hidden />,
  prices: <Euro size={14} aria-hidden />,
  chat: <MessageSquare size={14} aria-hidden />,
  remove: <Trash2 size={14} aria-hidden />,
}

/** s3-files (pictures 14, 15): the tile's ⋯ — its parts with a rule between them; nothing to offer: no ⋯ (never an empty menu). */
function TileMenu({ file, menu, busy, actions, words }: { file: OrderFile; menu: readonly (readonly TileMenuItem[])[]; busy: boolean; actions?: FilesViewActions | undefined; words: CardWords }) {
  const { t } = words
  if (menu.length === 0) return null
  const items: MenuItemDef[] = []
  menu.forEach((part, index) => {
    if (index > 0) items.push({ id: `rule-${index}`, separator: true })
    for (const item of part) {
      const held = item.held ? t(item.held) : busy ? t('acts.held.busy') : null
      const label =
        item.act === 'versions' ? (
          <span className="fw-ft-mi">
            {t('tiles.menu.versions')} <span className="fw-ft-mi-n">{item.count}</span>
          </span>
        ) : (
          t(`tiles.menu.${item.act}`)
        )
      items.push({
        id: item.act,
        label,
        icon: TILE_ICON[item.act],
        ...(item.act === 'remove' ? { tone: 'danger' as const } : {}),
        ...(item.checked !== undefined ? { checked: item.checked } : {}),
        disabled: held !== null,
        description: held ?? undefined,
        onSelect: held ? undefined : () => tileAct(item.act, file, actions),
      })
    }
  })
  return <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('acts.menu.label', { name: file.name }), className: 'nds-btn quiet sm icon' }} items={items} />
}

/** A ⋯ item's door: Show in the chat (the message it came with), Remove (no "are you sure": Undo), else the host's tile act. */
function tileAct(act: TileAct, file: OrderFile, actions: FilesViewActions | undefined): void {
  if (act === 'chat') {
    if (file.inThread) actions?.onOrderMessage?.(file.inThread.messageId)
  } else if (act === 'remove') actions?.onTilesRemove?.([file.id])
  else actions?.onTileAct?.(act, file.id)
}

/**
 * s3-files (pictures 14–16): "Removed (n)" — the order's removed files at the end, folded: each with its name struck, "Removed by <who> ·
 * <day>" and Put back (only where the server will put it back). A removed file has no download.
 */
function RemovedFold({ files, face, busy, actions, words }: { files: readonly RemovedFile[]; face: TileFace; busy: ReadonlySet<string>; actions?: FilesViewActions | undefined; words: CardWords }) {
  const { t, locale } = words
  return (
    <Disclosure
      className="fw-ft-removed"
      summary={
        <span className="fw-ft-removed-h">
          <span>{t('tiles.removed.title')}</span> <span className="fw-ft-n">{files.length}</span>
          <span className="fw-ft-removed-hint">{t('tiles.removed.hint')}</span>
        </span>
      }
    >
      <ul className="fw-ft-removed-list">
        {files.map((file) => {
          const by = removedByOf(file, face)
          const said = [by ? t(by.key, by.params) : null, file.removedAt ? dayWords(file.removedAt, locale) : null].filter(Boolean).join(' · ')
          return (
            <li key={file.id} className="fw-ft-removed-row">
              <span className="fw-ft-removed-pv" aria-hidden>
                {iconOf({ name: file.name, contentType: file.contentType, kind: 'DOCUMENT' })}
              </span>
              <span className="fw-ft-removed-tx">
                <s className="fw-ft-name">{file.name}</s>
                {said ? <span className="fw-ft-meta">{said}</span> : null}
              </span>
              {file.canPutBack && actions?.onPutBack ? (
                <Button size="sm" heldReason={busy.has(file.id) ? t('acts.held.busy') : null} aria-label={t('tiles.putBackOf', { name: file.name })} onClick={() => actions.onPutBack?.([file.id])}>
                  <RotateCcw size={14} aria-hidden /> {t('tiles.putBack')}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Disclosure>
  )
}

/**
 * owr-s2-13 (M-59): the "Versions and details…" window of one file of this read — its group's words, what this reader may do on it (the
 * card's acts: orderFileActsOf), the customer by name; after a new version the file is read again (null meanwhile: the window waits).
 * s3-files (N31): "Replace…" / "Versions…" open it on its versions and new version only (`only`), by the tile's own `canChange` — the
 * same window on both doors.
 */
function DetailsOf({ window, acts, read, sections, model, party, actions, words }: { window: Extract<NonNullable<FileActsState['window']>, { kind: 'details' }>; acts: FileActsState; read: NonNullable<OrderFilesModel['read']>; sections: ReturnType<typeof orderSectionsOf>; model: OrderFilesModel; party: { readonly name: string } | null; actions?: FilesViewActions | undefined; words: CardWords }) {
  const file = orderFilesOf(read).find((one) => one.id === window.fileId) ?? null
  const section = file ? sections.find((one) => one.blocks.some((block) => [...block.files, ...block.older].some((entry) => entry.id === file.id))) : undefined
  const group = section ? (section.words ? (words.locale === 'it' ? section.words.it : section.words.en) : words.t(`order.group.${section.key}`)) : ''
  const face: TileFace = model.face === 'customer' ? 'customer' : 'office'
  const acted = file ? orderFileActsOf(file, { orderId: read.order.id, may: model.may, readOnly: !!model.readOnly, now: Date.now(), versions: !!model.versionsHere }) : []
  const change = file ? tileChangeOf(file, { face, orderId: read.order.id, may: model.may, readOnly: !!model.readOnly, now: Date.now() }) : null
  const all = detailsOf(acted)
  const details: FileDetails = window.only === 'versions' ? { version: change?.replace ? (all.version ?? { held: null }) : null, who: false, priced: null, remove: null, versions: all.versions } : all
  return (
    <FileDetailsWindow
      window={window}
      file={file}
      state={acts}
      details={details}
      group={group}
      party={party}
      seesPrices={model.seesPrices !== false}
      floor={{ held: file ? floorChoiceHeld(file, read.floorSiteId) : null } /* owr-s2-37a step 6 (M-59): the Floor choice, held in words */}
      actions={{ onActChange: actions?.onActChange, onActDetail: actions?.onActDetail, onActClose: actions?.onActClose, onOrderOpen: actions?.onOrderOpen, onOrderAct: actions?.onOrderAct }}
    />
  )
}

/** F-OF-304: what the last act did — ONE notice on the body (its own words; Dismiss clears it, the next act replaces it). */
function ActNoticeLine({ notice, onDismiss }: { notice: NonNullable<FileActsState['notice']>; onDismiss?: (() => void) | undefined }) {
  const t = useT(notice.ns)
  const view = useT(FILES_VIEW_NS)
  return <Banner tone={notice.tone} title={t(notice.key, notice.params)} action={onDismiss ? <Button size="sm" variant="quiet" onClick={onDismiss}>{view('refused.dismiss')}</Button> : undefined} />
}
// ---- end F-OF-302

/**
 * F-OF-102 (B-OF-002; F7-B10, F5-B6): one of the reader's OWN uploads the virus scan still holds — its name, when, "added by you" and why
 * in words; never opened, never downloaded, never chosen (a floor photo being checked is only counted in its group's head).
 */
function HeldCard({ held, words }: { held: OrderHeldFile; words: CardWords }) {
  const { t, locale } = words
  return (
    <li className="fw-ft-tile is-held" data-held-id={held.id}>
      <div className="fw-ft-top">
        <span className="fw-ft-pv is-checking" aria-hidden>
          <span className="fw-ft-ph">
            <span className="fw-ft-ic">
              <ShieldAlert size={22} aria-hidden />
            </span>
            <span>{t('card.checking')}</span>
          </span>
        </span>
      </div>
      <div className="fw-ft-fd">
        <div className="fw-ft-fx">
          <span className="fw-ft-name" title={held.name}>
            {held.name}
          </span>
          <span className="fw-ft-meta">{[typeLabelOf({ name: held.name, contentType: '' }), ddmmOf(held.at, locale) /* owr-s2-39a step 7 */, t('card.addedByYou')].filter(Boolean).join(' · ')}</span>
          <span className="fw-ft-meta">{t(heldReasonKey(held))}</span>
        </div>
      </div>
    </li>
  )
}

/** F-OP-125 (B5): a made-to-measure line's worksheet — body data: a lock tile; Open records the opening (the made-to-measure route). */
function WorksheetCard({ sheet, actions, words }: { sheet: OrderWorksheet; actions?: FilesViewActions | undefined; words: CardWords }) {
  const { t, fileWords, locale } = words
  const name = t('card.worksheet', { line: sheet.line.seq, version: sheet.version })
  return (
    <li className="fw-ft-tile">
      <div className="fw-ft-top">
        <button type="button" className="fw-ft-pv is-locked" data-row={worksheetCardId(sheet)} aria-label={t('tiles.open', { name })} onClick={() => actions?.onOrderWorksheet?.(sheet)}>
          <span className="fw-ft-ph is-lock">
            <span className="fw-ft-ic">
              <Lock size={22} aria-hidden />
            </span>
            <span>{t('tiles.bodyData')}</span>
          </span>
        </button>
      </div>
      <div className="fw-ft-fd">
        <div className="fw-ft-fx">
          <span className="fw-ft-name" title={name}>
            {name}
          </span>
          <span className="fw-ft-meta">{[sheet.number, sheet.language.toUpperCase(), ddmmOf(sheet.createdAt, locale) /* owr-s2-39a step 7 */].filter(Boolean).join(' · ')}</span>
          <Tag tone="warning">{fileWords('sheet.recorded')}</Tag>
        </div>
      </div>
    </li>
  )
}
// ── end F-SA-237
