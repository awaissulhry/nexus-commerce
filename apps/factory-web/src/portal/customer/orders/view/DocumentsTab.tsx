'use client'

import { Download, FileText, Hourglass, ImageIcon, Plus } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { PortalFileAsk } from '../api'
import { filesAnswerOf, withGroupWords, type FilesActsModel, type FilesWindow } from '../files-tab'
import { orderNameOf } from '../model'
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
 * ("**7 files.** 1 file still waits.") · **Waiting for files** (a row for each ask: the factory's to you, yours to the factory — who
 * uploads it, the due day, Not here yet / n days late / Arrived; "Ask the factory for a file…") · **Files** (every file of the order the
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
      <Waiting asks={asks} acts={acts} actions={actions} />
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
      {acts?.window ? <FilesWindowView window={acts.window} order={order} actions={actions} /> : null}
    </div>
  )
}

/** Waiting for files: a row for each ask (the factory's to you, yours to the factory); "Ask the factory for a file…". */
function Waiting({ asks, acts, actions }: { asks: readonly PortalFileAsk[]; acts: FilesActsModel | null; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const page = usePageWords()
  const late = asks.some((ask) => ask.state === 'OPEN' && ask.lateDays > 0)
  const ask =
    acts?.may.ask && actions?.onAskFile
      ? [
          <Button key="ask" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAskFile?.()}>
            <Plus size={14} aria-hidden /> {page('filesTab.waiting.ask')}
          </Button>,
        ]
      : []
  return (
    <Section id="waiting" title={page('filesTab.waiting.title')} icon={<Hourglass aria-hidden />} tone={late ? 'red' : asks.length > 0 ? 'yellow' : 'slate'} count={asks.length || null} answer={asks.length > 0 ? undefined : page('filesTab.waiting.none')} buttons={ask} info={page('filesTab.waiting.info')}>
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
                <b>{one.words}</b>
                <small>{facts.join(' · ')}</small>
              </Row>
            )
          })}
        </RowGroup>
      ) : null}
    </Section>
  )
}

/** "Add a file" (the file; the factory sees it) and "Ask the factory for a file" (which file, a due day if wanted). */
function FilesWindowView({ window, order, actions }: { window: FilesWindow; order: string; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const close = () => actions?.onWindowClose?.()
  const send = () => actions?.onWindowSend?.()
  if (window.kind === 'add') {
    return (
      <WindowShell open onClose={close} title={page('filesTab.add.title')} subtitle={order || undefined} act={{ words: page('filesTab.add.act'), onAct: send, busy: window.busy, held: null }} size="md">
        {window.failed ? <Banner tone="danger" title={page('filesTab.add.failed')} /> : null}
        <Field label={page('filesTab.add.file')} error={window.problem ? page(`filesTab.add.${window.problem}`) : undefined}>
          <Input type="file" onChange={(event) => actions?.onAddPick?.(event.target.files?.[0] ?? null)} />
        </Field>
        <p className="fw-pord-quiet">{page('filesTab.add.note')}</p>
      </WindowShell>
    )
  }
  return (
    <WindowShell open onClose={close} title={page('filesTab.askWindow.title')} subtitle={order || undefined} act={{ words: page('filesTab.askWindow.act'), onAct: send, busy: window.busy, held: null }} size="md">
      {window.failed ? <Banner tone="danger" title={page('filesTab.askWindow.failed')} /> : null}
      <Field label={page('filesTab.askWindow.what')} error={window.problem === 'needWords' ? page('filesTab.askWindow.needWords') : undefined}>
        <Input value={window.words} maxLength={120} placeholder={page('filesTab.askWindow.whatHint')} onChange={(event) => actions?.onAskDraft?.({ words: event.target.value })} />
      </Field>
      <Field label={page('filesTab.askWindow.due')} error={window.problem === 'past' ? page('filesTab.askWindow.past') : undefined}>
        <Input type="date" value={window.due} onChange={(event) => actions?.onAskDraft?.({ due: event.target.value })} />
      </Field>
      <p className="fw-pord-quiet">{page('filesTab.askWindow.note')}</p>
    </WindowShell>
  )
}
