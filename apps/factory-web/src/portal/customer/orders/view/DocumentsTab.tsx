'use client'

import { Download, FileText, Hourglass, ImageIcon, Paperclip, Plus } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Input, Pill, SegmentedControl, Select } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { OrderRecord, PortalFileAsk } from '../api'
import { filesAnswerOf, withGroupWords, type AddWindow } from '../files-tab'
import { orderNameOf, shownLinesOf } from '../model'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import { Loading, PricesNote } from './parts'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { AnswerLine, rich, Row, RowGroup, Section } from './sections'
// F-SA-238: the order's shared files, grouped like the office's Files tab — the SAME body (lib/record-thread files-view), its customer face.
import { OrderFilesBody } from '../../../../lib/record-thread/files-view/view/FilesView'
import { orderFilesOf } from '../../../../lib/record-thread/files-view/model'
import './order-tabs.css'

/**
 * Order › Files (owb-po6.4 / owb-po-lm4: LOOK MATCH; prototype files.js `filesTab('portal', …)`) — in the design's order: ONE answer line
 * ("**7 files.** 1 file still waits.") · **Waiting for files** (a row for each ask the factory made of you — who uploads it, the
 * due day, Not here yet / n days late / Arrived; "Ask the factory for a file…" is not built on the server: not drawn) · **Files** (every file of the order the
 * customer may open, in groups — Your order · Lines & mockups · Asks · the rest as the read says — through the ONE files body, its
 * customer face; "The picture of the order…" · "Download all" · "Add a file…"). Each door is drawn only when it can act (its right, its
 * server read, the page's action): a door you may not use is not drawn. Another customer's order: the portal's neutral "not found".
 */
export function DocumentsTab({ model, actions }: { model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const { t } = useOrderWords()
  const files = model.files ?? null
  if (files?.notFound) return <EmptyState icon={<FileText size={24} aria-hidden />} title={t('docs.filesNotFound')} />
  if (!files || (!files.read && !files.problem)) return <Loading rows={3} height={72} />
  return <FilesBody model={model} actions={actions} />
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
  const answer = filesAnswerOf(total, asks)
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
      <Button key="picture" size="sm" variant="secondary" onClick={() => actions.onOpenPicture?.()}>
        <ImageIcon size={14} aria-hidden /> {page('filesTab.files.picture')}
      </Button>
    ) : null,
    acts?.may.zip && total > 0 && actions?.onDownloadAll ? (
      <Button key="zip" size="sm" variant="secondary" heldReason={acts.zipping ? page('filesTab.zipping') : acts.held} onClick={() => actions.onDownloadAll?.()}>
        <Download size={14} aria-hidden /> {page('filesTab.files.downloadAll')}
      </Button>
    ) : null,
    acts?.may.add && actions?.onAddFile ? (
      <Button key="add" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAddFile?.()}>
        <Plus size={14} aria-hidden /> {page('filesTab.files.add')}
      </Button>
    ) : null,
  ].filter((door) => door !== null)
  const order = model.record ? [orderNameOf(model.record.order, locale, t), model.record.order.subject ?? ''].filter(Boolean).join(' · ') : ''
  return (
    <div className="fw-pord-tab is-lm">
      {read ? (
        <AnswerLine icon={<FileText aria-hidden />} tone={answer.tone}>
          {sentence}
        </AnswerLine>
      ) : null}
      <Waiting asks={asks} />
      <Section id="files" title={page('filesTab.files.title')} icon={<FileText aria-hidden />} tone="blue" count={total || null} answer={read && total === 0 ? page('filesTab.files.empty') : undefined} buttons={doors} info={page('filesTab.files.info')}>
        {total > 0 || files.problem ? (
          <OrderFilesBody
            model={{ ...files, read: read ? withGroupWords(read, (key) => page(`filesTab.files.group.${key}`)) : null }}
            party={null}
            actions={{
              onRetry: actions?.onRetryFiles,
              onOrderOpen: (fileId) => {
                const file = read ? orderFilesOf(read).find((entry) => entry.id === fileId) : undefined
                if (file) actions?.onOpenOrderFile?.({ fileId, name: file.name, contentType: file.contentType, library: library.has(fileId) })
              },
            }}
          />
        ) : null}
        {/* B-OF-005: a person without prices is not told a priced file exists — this line says it once. */}
        {model.record && !model.record.seesPrices ? <PricesNote /> : null}
        {acts?.said ? (
          <p className="fw-pord-hint" role="status">
            {page(`filesTab.${acts.said}`)}
          </p>
        ) : null}
      </Section>
      {acts?.window ? <AddFileWindow window={acts.window} order={order} lines={model.record ? shownLinesOf(model.record.lines) : []} actions={actions} /> : null}
    </div>
  )
}

/** Waiting for files: a row for each ask (the factory's to you; yours to the factory once the server keeps them). */
function Waiting({ asks }: { asks: readonly PortalFileAsk[] }) {
  const words = useOrderWords()
  const page = usePageWords()
  const late = asks.some((ask) => ask.state === 'OPEN' && ask.lateDays > 0)
  return (
    <Section id="waiting" title={page('filesTab.waiting.title')} icon={<Hourglass aria-hidden />} tone={late ? 'red' : asks.length > 0 ? 'yellow' : 'slate'} count={asks.length || null} answer={asks.length > 0 ? undefined : page('filesTab.waiting.none')} info={page('filesTab.waiting.info')}>
      {asks.length > 0 ? (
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
            const facts = [one.from === 'FACTORY' ? page('filesTab.waiting.uploadsYou') : page('filesTab.waiting.uploadsFactory'), one.dueOn ? page('filesTab.waiting.due', { date: words.day(one.dueOn) }) : '', one.from === 'FACTORY' ? page('filesTab.waiting.byFactory') : page('filesTab.waiting.byYou')].filter(Boolean)
            return (
              <Row key={one.id} icon={one.state === 'ARRIVED' ? <FileText aria-hidden /> : <Hourglass aria-hidden />} end={state}>
                <b>{one.words[words.locale]}</b>
                <small>{facts.join(' · ')}</small>
              </Row>
            )
          })}
        </RowGroup>
      ) : null}
    </Section>
  )
}

/** "Add a file": the file; where it belongs — your order, or one of its lines (then which line); the factory sees it. */
function AddFileWindow({ window, order, lines, actions }: { window: AddWindow; order: string; lines: readonly OrderRecord['lines'][number][]; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const lineName = (line: OrderRecord['lines'][number]) => [page('ship.where.line', { seq: line.seq }), line.style?.name ?? line.description ?? '', line.colourway?.name ?? ''].filter(Boolean).join(' · ')
  return (
    <WindowShell open onClose={() => actions?.onWindowClose?.()} icon={Paperclip} tone="blue" title={page('filesTab.add.title')} subtitle={order || undefined} act={{ words: page('filesTab.add.act'), onAct: () => actions?.onWindowSend?.(), busy: window.busy, held: null }} size="md">
      {window.failed ? <Banner tone="danger" title={page('filesTab.add.failed')} /> : null}
      <Field label={page('filesTab.add.file')} error={window.problem === 'needFile' ? page('filesTab.add.needFile') : undefined}>
        <Input type="file" onChange={(event) => actions?.onAddPick?.(event.target.files?.[0] ?? null)} />
      </Field>
      {lines.length > 0 ? (
        <Field label={page('filesTab.add.where')}>
          <SegmentedControl
            ariaLabel={page('filesTab.add.where')}
            size="sm"
            wrap
            value={window.group}
            options={[
              { value: 'ORDER', label: page('filesTab.files.group.ORDER') },
              { value: 'LINES', label: page('filesTab.files.group.LINES') },
            ]}
            onChange={(value) => actions?.onAddPlace?.({ group: value === 'LINES' ? 'LINES' : 'ORDER', lineId: value === 'LINES' ? (window.lineId ?? (lines.length === 1 ? lines[0]!.id : null)) : null })}
          />
        </Field>
      ) : null}
      {window.group === 'LINES' ? (
        <Field label={page('filesTab.add.line')} error={window.problem === 'needLine' ? page('filesTab.add.needLine') : undefined}>
          <Select value={window.lineId ?? ''} onChange={(event) => actions?.onAddPlace?.({ group: 'LINES', lineId: event.target.value || null })}>
            <option value="">{page('filesTab.add.pickLine')}</option>
            {lines.map((line) => (
              <option key={line.id} value={line.id}>
                {lineName(line)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <p className="fw-pord-quiet">{page('filesTab.add.note')}</p>
    </WindowShell>
  )
}
