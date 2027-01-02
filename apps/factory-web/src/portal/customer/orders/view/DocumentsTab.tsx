'use client'

import { FilesClosed } from './PhotoAdd'
import { useEffect, useId, useRef, type ReactElement } from 'react'
import { Check, Download, FileText, Hourglass, ImageIcon, Paperclip, Plus, Send, Undo2, X } from 'lucide-react'
import { Banner, EmptyState, Field, useToast } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill, Select } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { OrderRecord, PortalFileAsk } from '../api'
import { DESIGN_ACCEPT, designNameOf, sameDesignName } from '../line-design'
import { designLinesOf, linesWaitRowShown, waitingLinesOf, type WaitingLine } from '../line-waits' // owr-s1-p3 (FINISH PORTAL H6)
import { lifeOf } from '../overview/look' // owr-s1-p3
import { LinePicture, lineName } from './overview/LookWhere' // owr-s1-p3: the line's picture and name, as the Overview's
import { ADD_NAME_MAX, addSaidOf, ASK_WHAT_MAX, filesAnswerOf, mayAnswerAsk, saidStays, withGroupWords, type AddOutcome, type AddWindow, type AgainWindow, type AskWindow, type FilesActsModel } from '../files-tab'
import { ASK_AGAIN_WHY_MAX } from '../api'
import { DateField } from '../../../../lib/i18n/ds-parts'
import { orderTitleOf, shownLinesOf } from '../model'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import { PageLoading, PricesNote } from './parts'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { AnswerLine, rich, Row, RowGroup, Section } from './sections'
// F-SA-238: the order's shared files, grouped like the office's Files tab — the SAME body (lib/record-thread files-view), its customer face.
import { AddFilesButton, FilesToasts, OrderFilesBody } from '../../../../lib/record-thread/files-view/view/FilesView'
import { orderFilesOf } from '../../../../lib/record-thread/files-view/model'
import { fileOpenOf } from '../file-open' // owr-s1-f14a: a shared file in the ONE viewer, a library document as before
import './order-tabs.css'

/**
 * Order › Files (owb-po6.4 / owb-po-lm4: LOOK MATCH; prototype files.js `filesTab('portal', …)`) — in the design's order: ONE answer line
 * ("**7 files.** 1 file still waits.") · **Waiting for files** (a row for each ask the factory made of you — who uploads it, the
 * due day, Not here yet / n days late / Arrived; owr-s2-12 P10: "Ask the factory for a file…" and yours to the factory) · **Files** (every file of the order the
 * customer may open, in groups — Your order · Lines & mockups · Asks · the rest as the read says — through the ONE files body, its
 * customer face; "The picture of the order…" · "Download all" · "Add a file…"). Each door is drawn only when it can act (its right, its
 * server read, the page's action): a door you may not use is not drawn. Another customer's order: the portal's neutral "not found".
 */
export function DocumentsTab({ model, actions }: { model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const { t } = useOrderWords()
  const files = model.files ?? null
  if (files?.notFound) return <EmptyState icon={<FileText size={24} aria-hidden />} title={t('docs.filesNotFound')} />
  if (!files || (!files.read && !files.problem)) return <PageLoading rows={3} height={72} />
  return (
    <FilesToasts>
      <FilesBody model={model} actions={actions} />
    </FilesToasts>
  )
}

function FilesBody({ model, actions }: { model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const { t, locale } = words
  const page = usePageWords()
  const files = model.files!
  const read = files.read
  const asks = files.portal?.asks ?? []
  const acts = model.filesActs ?? null
  const total = read?.total ?? 0
  // owr-s1-p3 (FINISH PORTAL H6; P/files.js:25 `waits`): the lines that still wait for their mockup — rows of Waiting for files, counted.
  // Not once the order left the factory (the Overview row's rule: a shipped order's missing mockup waits for nothing any more).
  const waitingLines = model.record && linesWaitRowShown(lifeOf(model.record.order.status)) ? waitingLinesOf(model.record.lines, model.record.order.designApproved === true) : []
  const designLines = model.record ? designLinesOf(model.record.lines, lifeOf(model.record.order.status), model.record.order.designApproved === true) : []
  const answer = filesAnswerOf(total, asks, waitingLines.length)
  const sentence =
    total === 0 && answer.open === 0 ? (
      rich(page('filesTab.answer.none'))
    ) : (
      <>
        <b>
          {[answer.check > 0 ? page('filesTab.answer.toCheck', { count: answer.check }) : '', answer.late > 0 ? page('filesTab.answer.late', { count: answer.late }) : '', page('filesTab.answer.files', { count: total })].filter(Boolean).join(' · ')}.
        </b>{' '}
        {answer.open > 0 ? page('filesTab.answer.wait', { count: answer.open }) : page('filesTab.answer.noneMissing')}
      </>
    )
  // F-SA-238: a library document opens as today; any other shared file through the files route.
  const library = new Set((read ? orderFilesOf(read) : []).filter((file) => !!file.documentWords).map((file) => file.id))
  const doors = [
    actions?.onOpenPicture ? (
      <Button key="picture" size="sm" variant="secondary" className="fw-ft-wide" onClick={() => actions.onOpenPicture?.()}>
        <ImageIcon size={14} aria-hidden /> {page('filesTab.files.picture')}
      </Button>
    ) : null,
    acts?.may.zip && total > 0 && actions?.onDownloadAll ? (
      <Button key="zip" size="sm" variant="secondary" heldReason={acts.zipping ? page('filesTab.zipping') : acts.held} onClick={() => actions.onDownloadAll?.()}>
        <Download size={14} aria-hidden /> {page('filesTab.files.downloadAll')}
      </Button>
    ) : null,
    designDoor(page, designLines, acts, actions),
    // s3-files (N31; picture 15): "Add files" opens the device's chooser — the files go at once on your order, nothing to fill in.
    acts?.may.add && actions?.onAddFiles ? (
      <AddFilesButton key="add" label={page('filesTab.files.addFiles')} held={acts.held ?? (acts.adding ? page('filesTab.files.adding') : null)} onFiles={(picked) => actions.onAddFiles?.(picked)} />
    ) : acts?.may.add && actions?.onAddFile ? (
      <Button key="add" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAddFile?.()}>
        <Plus size={14} aria-hidden /> {page('filesTab.files.add')}
      </Button>
    ) : null,
  ].filter((door) => door !== null)
  const order = model.record ? orderTitleOf(model.record.order, locale, t) : '' // owr-s2-36 step 2: "<number> · <subject>", else "· New order"
  return (
    <div className="fw-pord-tab is-lm fw-ft-heads">
      {read ? (
        <AnswerLine icon={<FileText aria-hidden />} tone={answer.tone}>
          {sentence}
        </AnswerLine>
      ) : null}
      <Waiting asks={asks} lines={waitingLines /* owr-s1-ordwait: each with what it waits for (a mockup and / or its sizes) */} acts={acts} actions={actions} />
      {acts?.closed ? <FilesClosed /> : null}
      <Section id="files" title={page('filesTab.files.title')} icon={<FileText aria-hidden />} tone="blue" count={total || null} answer={read && total === 0 ? page(acts?.may.add ? 'filesTab.files.empty' : 'filesTab.files.emptyAsk') : undefined} buttons={doors} info={page('filesTab.files.info')}>
        {total > 0 || files.problem || (files.removed?.files?.length ?? 0) > 0 ? (
          <OrderFilesBody
            model={{ ...files, busy: !!files.busy || !!acts?.adding, read: read ? withGroupWords(read, (key) => page(`filesTab.files.group.${key}`)) : null }}
            party={null}
            actions={{
              ...actions?.fileTiles, // s3-files: tick boxes, Remove / Put back, Rename… / Replace…, previews (files-tiles.ts)
              // s3-files: Download N — each chosen file saved as the viewer saves it; Download all — the ONE zip; drop, paste or choose — at once.
              ...(actions?.onViewerDownload ? { onOrderBulk: (bulk: 'download' | 'whoCanSee' | 'delete', ids: readonly string[]) => (bulk === 'download' ? ids.forEach((fileId) => actions.onViewerDownload?.(fileId)) : undefined) } : {}),
              ...(acts?.may.zip && actions?.onDownloadAll ? { onDownloadAll: actions.onDownloadAll } : {}),
              ...(acts?.may.add && !acts.held && actions?.onAddFiles ? { onOrderAdd: actions.onAddFiles } : {}),
              onRetry: actions?.onRetryFiles,
              onOrderMessage: actions?.onOrderMessage, // owr-s2-c6: "Show in the chat" on a file that came with a message
              onOrderOpen: (fileId, mode, opener) => {
                const file = read ? orderFilesOf(read).find((entry) => entry.id === fileId) : undefined
                if (!file) return
                // owr-s1-f14a (CHAT 11; P dl.js:80): a shared order file opens in the ONE viewer, its card's Download saves it; a library
                // document as before (F-SA-238).
                const way = fileOpenOf({ library: library.has(fileId), mode, viewer: !!actions?.onViewerOpen, save: !!actions?.onViewerDownload })
                if (way === 'viewer') actions?.onViewerOpen?.(fileId, opener ?? null)
                else if (way === 'save') actions?.onViewerDownload?.(fileId)
                else actions?.onOpenOrderFile?.({ fileId, name: file.name, contentType: file.contentType, library: library.has(fileId) })
              },
              // owr-s1-f14a: the ONE viewer's own acts (the body draws it from `files.viewer`).
              onViewerIndex: actions?.onViewerIndex,
              onViewerClose: actions?.onViewerClose,
              onViewerDownload: actions?.onViewerDownload,
              onViewerRetry: actions?.onViewerRetry,
              onViewerOpenLocked: actions?.onViewerOpenLocked,
              viewerZoomOf: actions?.viewerZoomOf, // owr-s1-f14b: "Zoom…" on a line's design page
              onViewerZoom: actions?.onViewerZoom,
            }}
          />
        ) : null}
        {/* B-OF-005: a person without prices is not told a priced file exists — this line says it once. */}
        {model.record && !model.record.seesPrices ? <PricesNote /> : null}
        <FilesSaid said={acts?.said ?? null} added={acts?.addOutcome} onSaid={actions?.onFilesSaid} />
      </Section>
      {acts?.window ? <AddFileWindow window={acts.window} order={order} lines={acts.window.mockup ? designLines : model.record ? shownLinesOf(model.record.lines) : []} actions={actions} /> : null}
      {acts?.askWindow ? <AskFileWindow window={acts.askWindow} order={order} actions={actions} /> : null}
      {acts?.againWindow ? <AskAgainWindow window={acts.againWindow} actions={actions} /> : null}
    </div>
  )
}

/**
 * "A design for one product…": the window with the lines that a design can go on (one line: it is chosen already). None: no button. The same on a confirmed
 * order and on a Draft / Sent one.
 */
export function designDoor(page: (key: string) => string, lines: readonly { readonly id: string }[], acts: FilesActsModel | null | undefined, actions: Pick<OrderRecordActions, 'onAttachMockup'> | undefined): ReactElement | null {
  if (lines.length === 0 || !acts?.may.add || !actions?.onAttachMockup) return null
  return (
    <Button key="design" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAttachMockup?.(lines.length === 1 ? lines[0]!.id : null)}>
      <ImageIcon size={14} aria-hidden /> {page('filesTab.design.one')}
    </Button>
  )
}

/**
 * s3-files: the outcome of the tab's last act. One that worked ("The file is on the order.") is a toast, said once (its own live region),
 * never a line left under the list; one that failed stays as a line until the next act. Files added (`added`): the ones that did not go and
 * the ones the virus check still holds by name, and that the others are on the order.
 */
export function FilesSaid({ said, added, onSaid }: { said: string | null; added?: AddOutcome | null | undefined; onSaid?: (() => void) | undefined }) {
  const page = usePageWords()
  const { toast } = useToast()
  const worked = said && !saidStays(said) ? said : null
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (worked && last.current !== worked) {
      toast(page(`filesTab.${worked}`), 'success', { duration: 4000 })
      onSaid?.()
    }
    last.current = worked
  }, [worked])
  return said && !worked ? (
    <p className="fw-pord-hint" role="status">
      {added ? addSaidOf(added).map((line) => page(`filesTab.${line.key}`, line.params)).join(' ') : page(`filesTab.${said}`)}
    </p>
  ) : null
}

/**
 * Waiting for files: a row for each ask — the factory's to you, and (owr-s2-12 P10, the server's owr-s2-2) yours to the factory: "+ Ask
 * the factory for a file…" (the read's `may.ask`), "Uploads it: the factory · due … · asked by you", and "Cancel this ask" on your own
 * open one.
 */
export function Waiting({ asks, lines = [], acts, actions }: { asks: readonly PortalFileAsk[]; /** owr-s1-p3 (H6): the lines that wait for their mockup. */ lines?: readonly WaitingLine[]; acts: FilesActsModel | null; actions?: OrderRecordActions | undefined }) {
  const words = useOrderWords()
  const page = usePageWords()
  const late = asks.some((ask) => ask.state === 'OPEN' && ask.lateDays > 0)
  const count = asks.length + lines.length // owr-s1-p3
  const askDoor =
    acts?.may.ask && actions?.onAskFile ? (
      <Button key="ask" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAskFile?.()}>
        <Plus size={14} aria-hidden /> {page('filesTab.ask.door')}
      </Button>
    ) : null
  return (
    <Section id="waiting" title={page('filesTab.waiting.title')} icon={<Hourglass aria-hidden />} tone={late ? 'red' : count > 0 ? 'yellow' : 'slate'} count={count || null} answer={count > 0 ? undefined : page('filesTab.waiting.none')} buttons={askDoor ? [askDoor] : []} info={page('filesTab.waiting.info')}>
      {count > 0 ? (
        <RowGroup>
          {asks.map((one) => {
            const state =
              one.state === 'ARRIVED' ? (
                <Pill tone="info">{page('filesTab.waiting.state.ARRIVED')}</Pill>
              ) : one.lateDays > 0 ? (
                <Pill tone="danger">{page('filesTab.waiting.late', { count: one.lateDays })}</Pill>
              ) : (
                <Pill tone="warning">{page('filesTab.waiting.state.OPEN')}</Pill>
              )
            const by = one.from === 'FACTORY' ? page('filesTab.waiting.byFactory') : one.askedBy?.who === 'COLLEAGUE' && one.askedBy.name ? page('filesTab.waiting.byName', { name: one.askedBy.name }) : page('filesTab.waiting.byYou')
            const facts = [one.from === 'FACTORY' ? page('filesTab.waiting.uploadsYou') : page('filesTab.waiting.uploadsFactory'), one.dueOn ? page('filesTab.waiting.due', { date: words.day(one.dueOn) }) : '', by, one.file ? one.file.name : ''].filter(Boolean)
            const cancel =
              one.from === 'YOU' && one.state === 'OPEN' && one.mayWithdraw && actions?.onWithdrawAsk ? (
                <Button size="sm" variant="quiet" aria-label={page('filesTab.ask.cancel')} title={page('filesTab.ask.cancel')} heldReason={acts?.held ?? (acts?.withdrawing?.includes(one.id) ? page('filesTab.ask.cancelling') : null)} onClick={() => actions.onWithdrawAsk?.(one)}>
                  <X size={14} aria-hidden />
                </Button>
              ) : null
            // PR-20 (P/files.js:28 askRow `fadd|<order>|<ask>`): the factory's open ask to you — "Upload for this ask…": the file goes on the
            // order with one message, through the frame's window (PR-16's), and the ask is done (it leaves this list).
            const upload =
              one.from === 'FACTORY' && one.state === 'OPEN' && acts?.uploadFor?.includes(one.id) && actions?.onUploadForAsk ? (
                <Button size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onUploadForAsk?.(one)}>
                  <Paperclip size={14} aria-hidden /> {page('filesTab.waiting.upload')}
                </Button>
              ) : null
            // owr-s2-17 (owr-s2-9b; P/files.js:28 askRow): your own ask that ARRIVED — "Accept" (the ask is closed) and "Ask again…" (why).
            const answer =
              upload ??
              (acts && mayAnswerAsk(one, acts.may, acts.held) && actions?.onAcceptAsk && actions.onAskAgain ? (
                <>
                  <Button size="sm" variant="secondary" heldReason={acts.accepting?.includes(one.id) ? page('filesTab.ask.accepting') : null} onClick={() => actions.onAcceptAsk?.(one)}>
                    <Check size={14} aria-hidden /> {page('filesTab.ask.accept')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => actions.onAskAgain?.(one)}>
                    <Undo2 size={14} aria-hidden /> {page('filesTab.ask.again')}
                  </Button>
                </>
              ) : null)
            return (
              <Row
                key={one.id}
                mine={answer !== null}
                icon={one.state === 'ARRIVED' ? <FileText aria-hidden /> : <Hourglass aria-hidden />}
                end={
                  cancel || answer ? (
                    <>
                      {state}
                      {answer}
                      {cancel}
                    </>
                  ) : (
                    state
                  )
                }
              >
                <b>{one.words[words.locale]}</b>
                <small>{facts.join(' · ')}</small>
              </Row>
            )
          })}
          {/* owr-s1-p3 (FINISH PORTAL H6; P/files.js:31 waitRows): each line that waits — its picture, its name, "no mockup yet · Uploads it:
              you", "Not here yet", and "Attach a mockup" for who may add files. */}
          {lines.map(({ line, noMockup, sizesLater }) => (
            <Row
              key={`line-${line.id}`}
              mine={false}
              icon={<LinePicture line={line} size={28} />}
              end={
                <>
                  <Pill tone="warning">{page('filesTab.waiting.state.OPEN')}</Pill>
                  {noMockup && acts?.may.add && actions?.onAttachMockup ? (
                    <Button size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAttachMockup?.(line.id)}>
                      <ImageIcon size={14} aria-hidden /> {page('filesTab.waiting.attach')}
                    </Button>
                  ) : null}
                </>
              }
            >
              <b>{lineName(line, words.t)}</b>
              <small>{[noMockup ? page('filesTab.waiting.noMockup') : '', sizesLater ? page('filesTab.waiting.sizesLater') : '', page('filesTab.waiting.uploadsYou')].filter(Boolean).join(' · ')}</small>
            </Row>
          ))}
        </RowGroup>
      ) : null}
    </Section>
  )
}

/**
 * "Add a file" (owr-s2-13, walk 62 on the portal; prototype files.js `fileModal('fadd')` on the portal): The file · Its name (filled with
 * the file's name) · Where it belongs — the design's chips "Your order" · "Lines & mockups" (then which line, when the order has more than
 * one) · "The factory sees this file." · Cancel · ✓ Add the file. The design's window: 520 × 460 (the frame is the factory window's).
 * owr-s2-28 (look round 3 S2-8): this window, "Ask the factory for a file" and "Ask again" at the design's 520 (P/files.js fileModal:
 * `.modal.paymodal`, v2.css:852 `--mw:520px`), the frame's `width` (owr-b-18).
 */
export function AddFileWindow({ window, order, lines, actions }: { window: AddWindow; order: string; lines: readonly OrderRecord['lines'][number][]; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const whereId = useId()
  const lineName = (line: OrderRecord['lines'][number]) => [page('ship.where.line', { seq: line.seq }), line.style?.name ?? line.description ?? '', line.colourway?.name ?? ''].filter(Boolean).join(' · ')
  // A closed picker cuts a long name at its end, where the colour stands: the sentence under it names the chosen product whole.
  const chosen = lines.find((line) => line.id === window.lineId)
  const place = (group: 'ORDER' | 'LINES') => actions?.onAddPlace?.({ group, lineId: group === 'LINES' ? (window.lineId ?? (lines.length === 1 ? lines[0]!.id : null)) : null })
  return (
    <WindowShell open onClose={() => actions?.onWindowClose?.()} icon={Paperclip} tone="blue" title={page(window.mockup ? 'filesTab.design.title' : 'filesTab.add.title') /* owr-s1-p3 (H6) */} subtitle={order || undefined} act={{ words: page(window.mockup ? 'filesTab.design.act' : 'filesTab.add.act'), icon: <Check size={15} aria-hidden />, onAct: () => actions?.onWindowSend?.(), busy: window.busy, held: null }} size="md" width={520}>
      {window.refused || window.failed ? <Banner tone="danger" title={window.refused ?? page(window.mockup ? `filesTab.design.${window.why ?? 'again'}` : 'filesTab.add.failed')} /> : null}
      <Field label={page('filesTab.add.file')} error={window.problem === 'needFile' ? page('filesTab.add.needFile') : window.problem === 'type' || window.problem === 'password' ? page(`filesTab.design.${window.problem}`) : undefined}>
        <Input type="file" accept={window.mockup ? DESIGN_ACCEPT : undefined} onChange={(event) => actions?.onAddPick?.(event.target.files?.[0] ?? null)} />
      </Field>
      <Field label={page('filesTab.add.name')}>
        <Input value={window.name} maxLength={ADD_NAME_MAX} placeholder={page('filesTab.add.namePh')} disabled={window.busy} onChange={(event) => actions?.onAddName?.(event.target.value)} />
      </Field>
      {lines.length > 0 && !window.mockup ? (
        <div className="fw-pord-add-f">
          <span className="nds-field-lbl" id={whereId}>
            {page('filesTab.add.where')}
          </span>
          <div className="fw-pord-add-chips" role="group" aria-labelledby={whereId}>
            {(['ORDER', 'LINES'] as const).map((group) => (
              <FilterChip key={group} size="md" pressed={window.group === group} disabled={window.busy} onClick={() => place(group)}>
                {page(`filesTab.files.group.${group}`)}
              </FilterChip>
            ))}
          </div>
        </div>
      ) : null}
      {window.group === 'LINES' && lines.length > 1 ? (
        <Field label={page(window.mockup ? 'filesTab.design.line' : 'filesTab.add.line')} error={window.problem === 'needLine' ? page(window.mockup ? 'filesTab.design.needLine' : 'filesTab.add.needLine') : undefined}>
          <Select value={window.lineId ?? ''} onChange={(event) => actions?.onAddPlace?.({ group: 'LINES', lineId: event.target.value || null })}>
            <option value="">{page(window.mockup ? 'filesTab.design.pick' : 'filesTab.add.pickLine')}</option>
            {lines.map((line) => (
              <option key={line.id} value={line.id}>
                {window.mockup && !sameDesignName(lines, line) ? designNameOf(line) : lineName(line)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <p className="fw-pord-quiet">{window.mockup && chosen ? page('filesTab.design.noteFor', { name: designNameOf(chosen) }) : page(window.mockup ? 'filesTab.design.note' : 'filesTab.add.note')}</p>
    </WindowShell>
  )
}

/** owr-s2-12 P10 (prototype files.js `fask`): "Ask the factory for a file" — Which file?, Due day (if you want), Cancel · Ask. */
// owr-s2-17 (look S2-8; P/files.js fileModal 'fask'): "Ask" carries the design's send icon.
export function AskFileWindow({ window, order, actions }: { window: AskWindow; order: string; actions?: OrderRecordActions | undefined }) {
  const page = usePageWords()
  return (
    <WindowShell open onClose={() => actions?.onAskClose?.()} icon={Plus} tone="yellow" title={page('filesTab.ask.title')} subtitle={order || undefined} act={{ words: page('filesTab.ask.act'), icon: <Send size={14} aria-hidden />, onAct: () => actions?.onAskSend?.(), busy: window.busy, held: null }} size="md" width={520}>
      {window.failed ? <Banner tone="danger" title={page('filesTab.ask.failed')} /> : null}
      <Field label={page('filesTab.ask.what')} error={window.problem === 'needWhat' ? page('filesTab.ask.needWhat') : undefined}>
        {/* owr-s2-39a step 3 (look round 7 S2-8; P/app.js:70 a new window focuses its first field): "Which file?" has the focus. */}
        <Input value={window.what} maxLength={ASK_WHAT_MAX} placeholder={page('filesTab.ask.whatPh')} disabled={window.busy} onChange={(event) => actions?.onAskWhat?.(event.target.value)} data-autofocus="true" />
      </Field>
      <Field label={page('filesTab.ask.due')}>
        {/* owr-s2-28 (look S2-8): the design's empty date "dd/mm/yyyy" (P/files.js fask `<input type="date">`), not "not set". */}
        <DateField value={window.dueOn} placeholder={page('filesTab.ask.duePh')} clearable disabled={window.busy} onChange={(value) => actions?.onAskDue?.(value)} />
      </Field>
      <p className="fw-pord-hint">{page('filesTab.ask.note')}</p>
    </WindowShell>
  )
}

/**
 * owr-s2-17 (owr-s2-9b; P/files.js `fask|<order>|<ask>`, round 37 W2-43: "Ask again…" asks WHY, in a small window with one field) — the
 * yellow undo tile, "Ask again", "<which file> · <the file that came>", "Why? What must be different?", the line under it, Cancel · Ask
 * again (send icon). The file that came stays as a version.
 */
export function AskAgainWindow({ window, actions }: { window: AgainWindow; actions?: OrderRecordActions | undefined }) {
  const page = usePageWords()
  const words = useOrderWords()
  const subtitle = [window.ask.words[words.locale], window.ask.file?.name ?? ''].filter(Boolean).join(' · ')
  return (
    <WindowShell open onClose={() => actions?.onAgainClose?.()} icon={Undo2} tone="yellow" title={page('filesTab.again.title')} subtitle={subtitle || undefined} act={{ words: page('filesTab.again.act'), icon: <Send size={14} aria-hidden />, onAct: () => actions?.onAgainSend?.(), busy: window.busy, held: null }} size="md" width={520}>
      {window.failed ? <Banner tone="danger" title={page('filesTab.again.failed')} /> : null}
      <Field label={page('filesTab.again.why')} error={window.problem === 'needWhy' ? page('filesTab.again.needWhy') : undefined}>
        <Input value={window.why} maxLength={ASK_AGAIN_WHY_MAX} placeholder={page('filesTab.again.whyPh')} disabled={window.busy} onChange={(event) => actions?.onAgainWhy?.(event.target.value)} />
      </Field>
      <p className="fw-pord-hint">{page('filesTab.again.note')}</p>
    </WindowShell>
  )
}
