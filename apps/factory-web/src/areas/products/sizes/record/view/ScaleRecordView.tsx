'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Lock, Pencil, Plus } from 'lucide-react'
import { Banner, Card, EmptyState, Field, SummaryTable, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input, Pill, Select, Spinner, Tag, Toggle } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-5c: every band chip is the design's flag in its tone
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { isPageKey, type LibraryCan, type Notice, type Read, type WriteProblem } from '../../../library/model'
import { LIBRARY_WAITING, LibraryMessages, NoticeBanner, SaveWords } from '../../../library/parts'
import { FrameDoors, RecordTabs, RecordWaiting } from '../../../../_shared/record-frame/pattern-m'
import type { BodyMeasures, ScaleView, SizeView, StyleRow } from '../../api'
// B-W2b-240: Size scale › Grade rules (its own catalogue).
import { WithMessages } from '../../../../../record-panels/i18n'
import { ScaleRulesTab, type ScaleRulesModel } from '../../depth/view/ScaleRulesTab'
import {
  BODY_MEASURE_UNITS,
  badSizes,
  measureProblems,
  measuresOf,
  measureText,
  missingFor,
  moved,
  parseSizes,
  pointName,
  pointsOf,
  rangeText,
  RECORD_TABS,
  reorderHeld,
  rowsOf,
  scaleCodeHeld,
  STATUS_TONE,
  usualFit,
  type MeasureRow,
  type MeasureUnit,
  type ScaleTab,
} from '../../model'
import { sized } from '../../../../../lib/size'

export type ScaleLoad = { status: 'loading' } | { status: 'ready'; value: ScaleView } | { status: 'error'; problem: string } | { status: 'notFound' } | { status: 'forbidden' }

export type ScaleDialog = { kind: 'rename' } | { kind: 'add' } | { kind: 'size'; sizeId: string } | { kind: 'archive' }

export interface ScaleRecordViewModel {
  prefix: string
  can: LibraryCan
  tab: ScaleTab
  scale: ScaleLoad
  styles: Read<{ styles: StyleRow[]; count: number }>
  save: { state: 'idle' | 'saving' | 'failed'; at: string | null }
  busy: boolean
  notice: Notice | null
  changed: { at: string } | null
  refused: WriteProblem | null
  dialog: ScaleDialog | null
  /** B-W2b-240: the Grade rules tab (absent: not read). */
  gradeRules?: ScaleRulesModel
}

export interface ScaleRecordActions {
  onRetry?: () => void
  onReload?: () => void
  onRename?: (patch: { code?: string; name?: string }) => Promise<boolean>
  onAddSizes?: (codes: string[], before: string | null) => Promise<boolean>
  onReorder?: (codes: string[]) => Promise<boolean>
  onSize?: (size: SizeView, patch: { code?: string; label?: string | null; bodyMeasures?: BodyMeasures | null; status?: 'ACTIVE' | 'ARCHIVED' }) => Promise<boolean>
  onArchive?: (reason: string) => Promise<boolean>
  onReactivate?: () => void
  /** The usual body measures: write them, or say that they are right. */
  onUsual?: (act: 'FILL_IN' | 'ARE_RIGHT') => void
  onDialog?: (dialog: ScaleDialog | null) => void
  onDismissNotice?: () => void
  /** B-W2b-240 */
  onRetryRules?: () => void
}

/**
 * SCR-049 — a size scale (design products.sizes "Record: Size scale"), on the shared record frame (owr-b-5c, plan § 3 D12;
 * prototype ui.js:164-168 bandHTML): the design band (‹ Sizes & measurements · the code · its name as the ref · ONE pill (its
 * state) · "order fixed" as a flag while styles use it (owr-b-22a: "n sizes · range · n styles" heads the Sizes tab) · the save
 * words · Add sizes as the ONE main · ⋯
 * Rename, Archive / Reactivate, Copy code, the shell's Print, the Keyboard line with n first) and the tabs Sizes (in order, each with its label and its body measures per point — what the PPE label
 * prints and against which a made-to-measure rider is checked; the order and a used size's code stay once styles use
 * them, said before the click), Measurement points (the points its sizes measure, in their units, and where a size
 * still lacks one) and Where used (the styles on it). It fetches nothing.
 */
export function ScaleRecordView({ model, actions }: { model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  return (
    <LibraryMessages>
      {/* B-W2b-240: the Grade rules tab's label is this step's catalogue's. */}
      <WithMessages namespaces={['library', 'lists', 'products-sizes-depth']}>
        <Record model={model} actions={actions} />
      </WithMessages>
    </LibraryMessages>
  )
}

function Record({ model, actions }: { model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const back = { href: `${model.prefix}/products/sizes`, label: t('scale.back') }
  if (model.scale.status === 'ready') return <Ready scale={model.scale.value} model={model} actions={actions} />
  return <RecordWaiting look={LIBRARY_WAITING} recordType="SizeScale" back={back} state={model.scale.status} problem={model.scale.status === 'error' ? model.scale.problem : null} onRetry={() => actions?.onRetry?.()} />
}

function Ready({ scale, model, actions }: { scale: ScaleView; model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  // B-W2b-240
  const tDepth = useT('products-sizes-depth')
  const locale = useLocale()
  const href = `${model.prefix}/products/sizes/${scale.id}`
  const archived = scale.status === 'ARCHIVED'
  const manage = model.can.scalesManage && !archived
  const addHeld = archived ? t('scale.held.archived') : !model.can.scalesManage ? t('held.noManage') : model.busy ? t('held.busy') : null
  const doors = useRef<RecordFrameState | null>(null) // owr-b-5c: the frame's Keyboard window, for the page's `?`

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || model.dialog) return
      if (event.key === 'n' && manage) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'add' })
      } else if (event.key === '?') {
        event.preventDefault()
        doors.current?.openKeys?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const more: MenuItemDef[] = [
    { id: 'rename', label: t('scale.action.rename'), disabled: !manage, description: manage ? undefined : archived ? t('scale.held.archived') : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'rename' }) },
    archived
      ? { id: 'reactivate', label: t('scale.action.reactivate'), disabled: !model.can.scalesManage, description: model.can.scalesManage ? undefined : t('held.noManage'), onSelect: () => actions?.onReactivate?.() }
      : { id: 'archive', label: t('scale.action.archive'), tone: 'danger', disabled: !model.can.scalesManage, description: model.can.scalesManage ? undefined : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'archive' }) },
    {
      id: 'copy',
      label: t('list.copyCode'),
      onSelect: () => {
        void navigator.clipboard?.writeText(scale.code).catch(() => undefined)
      },
    },
  ]
  const dialog = model.dialog
  const sizeOpen = dialog?.kind === 'size' ? (scale.sizes.find((size) => size.id === dialog.sizeId) ?? null) : null

  return (
    <RecordFrame
      recordType="SizeScale"
      personId={null}
      thread={null}
      threadLabel={`${scale.code} · ${scale.name}`}
      band={{
        back: <Link href={`${model.prefix}/products/sizes`}>{t('scale.back')}</Link>,
        // owr-b-5c (D12, pattern M): the code is the title, its name the ref; ONE pill (the state).
        // owr-b-22a (brief owr-b-22 B2, B3): + ONE STATE flag — "order fixed by its styles" (a lock), only while styles use the scale.
        // How many sizes, the range and how many styles left the band: one line at the head of the Sizes tab (the tabs count them too).
        title: scale.code,
        ref: scale.name,
        status: (
          <Pill tone={STATUS_TONE[scale.status]} className={chipClassOf(STATUS_TONE[scale.status])}>
            {t(`status.${scale.status}`)}
          </Pill>
        ),
        meta:
          scale.styleCount > 0 ? (
            <Tag tone="info" className={chipClassOf('info')}>
              {t('scale.orderFixedTag')}
            </Tag>
          ) : undefined,
        save: <SaveWords state={model.save.state} at={model.save.at} />,
        primary: (
          <Button size="sm" variant="primary" heldReason={addHeld} onClick={() => actions?.onDialog?.({ kind: 'add' })} aria-keyshortcuts="n">
            <Plus size={14} aria-hidden /> {t('scale.action.add')}
          </Button>
        ),
        more,
        moreLabel: t('record.more'),
        // The page's own keys, first in the frame's Keyboard window (its "Keyboard shortcuts" line left the ⋯: the frame ends it with Keyboard).
        keys: [{ keys: ['n'], label: t('keys.addSizes') }],
        design: true,
      }}
    >
      <FrameDoors into={doors} />
      <RecordTabs ns="library" tabs={RECORD_TABS.map((tab) => ({ id: tab, label: tab === 'graderules' ? tDepth('scaleTab.tab') : t(`scale.tab.${tab}`), count: tab === 'sizes' ? scale.codes.length : tab === 'whereused' ? scale.styleCount : tab === 'graderules' ? (model.gradeRules?.rules?.length ?? null) : null }))} active={model.tab} tabHref={(tab) => `${href}?tab=${tab}`} />
      {model.changed && (
        <Banner
          tone="info"
          title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
          action={
            <Button size="sm" onClick={() => actions?.onReload?.()}>
              {t('record.reload')}
            </Button>
          }
        />
      )}
      <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {archived && <Banner tone="info" title={<span className="fw-lib-inline"><Lock size={14} aria-hidden /> {t('scale.archivedBanner')}</span>} />}
      {model.refused && model.refused.messages.length > 0 && model.notice?.tone === 'danger' && (
        <Banner tone="warning" title={t('material.refusedTitle')}>
          <ul className="fw-lib-list">
            {model.refused.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </Banner>
      )}
      {model.tab === 'graderules' ? (
        // B-W2b-240
        <ScaleRulesTab prefix={model.prefix} scaleId={scale.id} model={model.gradeRules ?? { rules: null, problem: null }} canManage={model.can.scalesManage && scale.status === 'ACTIVE'} onRetry={actions?.onRetryRules} />
      ) : model.tab === 'points' ? <PointsTab scale={scale} /> : model.tab === 'whereused' ? <WhereUsedTab scale={scale} model={model} /> : <SizesTab scale={scale} model={model} actions={actions} />}
      {dialog?.kind === 'rename' && <RenameDialog scale={scale} model={model} actions={actions} />}
      {dialog?.kind === 'add' && <AddSizesDialog scale={scale} model={model} actions={actions} />}
      {sizeOpen && <SizeDialog key={sizeOpen.id} scale={scale} size={sizeOpen} model={model} actions={actions} />}
      {dialog?.kind === 'archive' && <ArchiveDialog scale={scale} busy={model.busy} actions={actions} />}
    </RecordFrame>
  )
}

function SizesTab({ scale, model, actions }: { scale: ScaleView; model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const locale = useLocale()
  const sizes = [...scale.sizes].sort((a, b) => a.seq - b.seq)
  const points = pointsOf(scale)
  const order = sizes.map((size) => size.code)
  const orderHeld = reorderHeld(scale, model.can)
  const lockLine = orderHeld === 'scale.held.order' // "n styles use this scale: its order stays …"
  const manage = model.can.scalesManage && scale.status === 'ACTIVE'
  const held = model.busy ? t('held.busy') : manage ? null : scale.status !== 'ACTIVE' ? t('scale.held.archived') : t('held.noManage')
  return (
    <Card header={t('scale.sizes.title')} description={t('scale.sizes.intro')}>
      <div className="fw-lib-stack">
        {scale.usualMeasures ? (
          <Banner
            tone="info"
            title={t('scale.usual.title')}
            action={
              <Button size="sm" heldReason={held} onClick={() => actions?.onUsual?.('ARE_RIGHT')}>
                {t('scale.usual.right')}
              </Button>
            }
          >
            {t('scale.usual.body')}
          </Banner>
        ) : usualFit(scale) ? (
          <Banner
            tone="warning"
            title={t('scale.usual.none')}
            action={
              <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onUsual?.('FILL_IN')}>
                {t('scale.usual.fill')}
              </Button>
            }
          >
            {t('scale.usual.noneBody')}
          </Banner>
        ) : null}
        {/* owr-b-22a (brief owr-b-22 B3): the scale's facts that left the record band — how many sizes, the range, how many styles.
            owr-b-28 (28.4; look B-14f, B6): the style count said once — while the lock line right under it says "n styles use this
            scale …", the hint leaves its "· n styles" out. */}
        <p className="fw-lib-hint">{[t('sizes.list.sizeCount', { count: scale.codes.length }), rangeText(scale.codes), ...(lockLine ? [] : [t('sizes.list.styles', { count: scale.styleCount })])].join(' · ')}</p>
        {lockLine && <p className="fw-lib-hint">{t('scale.held.order', { count: scale.styleCount })}</p>}
        <div className="fw-lib-scroll">
          {/* owr-gh-s2-s4v-products (visual review V10-P17#1): at phone width the sizes table keeps one line a row — the Actions header
              stays, the arrows are icon buttons, the lock stays beside its size, the actions do not wrap (fw-lib-sizes, library.css) */}
          <table className="fw-lib-measures fw-lib-sizes" aria-label={t('scale.sizes.title')}>
            <thead>
              <tr>
                <th scope="col">{t('scale.sizes.col.size')}</th>
                <th scope="col">{t('scale.sizes.col.label')}</th>
                {points.map((point) => (
                  <th key={point} scope="col">
                    {pointName(point, locale)} <span className="fw-lib-sub">{`(${scale.measureUnits[point] ?? '—'})`}</span>
                  </th>
                ))}
                <th scope="col">{t('scale.sizes.col.status')}</th>
                <th scope="col">{t('scale.sizes.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {sizes.map((size, index) => {
                const archived = size.status === 'ARCHIVED'
                return (
                  <tr key={size.id}>
                    <th scope="row" className={archived ? 'is-archived' : undefined}>
                      <span className="fw-lib-inline">
                        <b>{sized(size.code)}</b>
                        {size.inUse && <Lock size={12} aria-label={t('scale.sizes.inUse')} />}
                      </span>
                    </th>
                    <td className={archived ? 'is-archived' : undefined}>{size.label ?? '—'}</td>
                    {points.map((point) => (
                      <td key={point} className={archived ? 'is-archived' : undefined}>
                        {measureText(size, point, locale) ?? <span className="fw-lib-hint">—</span>}
                      </td>
                    ))}
                    <td>
                      <Pill tone={STATUS_TONE[size.status]}>{t(`status.${size.status}`)}</Pill>
                    </td>
                    <td>
                      <span className="fw-lib-actions">
                        <Button size="sm" variant="quiet" className="icon" aria-label={t('scale.sizes.up', { code: sized(size.code) })} heldReason={orderHeld ? t(orderHeld, { count: scale.styleCount }) : index === 0 ? t('scale.sizes.first') : model.busy ? t('held.busy') : null} onClick={() => { const next = moved(order, size.code, -1); if (next) void actions?.onReorder?.(next) }}>
                          <ArrowUp size={14} aria-hidden />
                        </Button>
                        <Button size="sm" variant="quiet" className="icon" aria-label={t('scale.sizes.down', { code: sized(size.code) })} heldReason={orderHeld ? t(orderHeld, { count: scale.styleCount }) : index === sizes.length - 1 ? t('scale.sizes.last') : model.busy ? t('held.busy') : null} onClick={() => { const next = moved(order, size.code, 1); if (next) void actions?.onReorder?.(next) }}>
                          <ArrowDown size={14} aria-hidden />
                        </Button>
                        <Button size="sm" aria-label={t('scale.sizes.edit', { code: sized(size.code) })} heldReason={manage ? null : scale.status !== 'ACTIVE' ? t('scale.held.archived') : t('held.noManage')} onClick={() => actions?.onDialog?.({ kind: 'size', sizeId: size.id })}>
                          <Pencil size={13} aria-hidden /> <span className="fw-lib-hide-phone">{t('scale.sizes.editShort')}</span>
                        </Button>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {points.length === 0 && usualFit(scale) ? null : points.length === 0 ? (
          <p className="fw-lib-hint fw-lib-warn">{t('scale.sizes.noMeasures')}</p>
        ) : (
          points
            .filter((point) => missingFor(scale.sizes, point) > 0)
            .map((point) => (
              <p key={point} className="fw-lib-hint fw-lib-warn">
                {t('scale.sizes.missing', { point: pointName(point, locale), count: missingFor(scale.sizes, point) })}
              </p>
            ))
        )}
      </div>
    </Card>
  )
}

function PointsTab({ scale }: { scale: ScaleView }) {
  const t = useT('library')
  const locale = useLocale()
  const points = pointsOf(scale)
  const active = scale.sizes.filter((size) => size.status === 'ACTIVE').length
  return (
    <Card header={t('scale.points.title')} description={t('scale.points.intro')}>
      {points.length === 0 ? (
        <EmptyState title={t('scale.points.empty.title')} description={t('scale.points.empty.body')} />
      ) : (
        <SummaryTable
          label={t('scale.points.title')}
          stackOnPhone
          columns={[t('scale.points.col.point'), t('scale.points.col.unit'), t('scale.points.col.sizes')]}
          rows={points.map((point) => ({
            id: point,
            cells: [<b key="p">{pointName(point, locale)}</b>, scale.measureUnits[point] ?? '—', t('scale.points.coverage', { count: active - missingFor(scale.sizes, point), of: active })],
          }))}
        />
      )}
    </Card>
  )
}

function WhereUsedTab({ scale, model }: { scale: ScaleView; model: ScaleRecordViewModel }) {
  const t = useT('library')
  const read = model.styles
  return (
    <Card header={t('scale.tab.whereused')} description={t('scale.used.intro')}>
      {read.problem ? (
        <Banner tone="danger" title={t('scale.used.failed')}>
          {t(read.problem)}
        </Banner>
      ) : read.value === null ? (
        <p className="fw-lib-hint fw-lib-inline" role="status">
          <Spinner size={12} /> {t('record.loading')}
        </p>
      ) : read.value.styles.length === 0 ? (
        <EmptyState title={t('scale.used.empty.title')} description={t('scale.used.empty.body')} />
      ) : (
        <SummaryTable
          label={t('scale.tab.whereused')}
          stackOnPhone
          columns={[t('scale.used.col.style'), t('scale.used.col.range'), t('scale.used.col.base'), t('scale.used.col.status')]}
          rows={read.value.styles.map((style) => ({
            id: style.id,
            cells: [
              <Link key="s" className="fw-lib-link" href={`${model.prefix}/products/styles/${style.id}?tab=overview#style-variants` /* B-TH-261: Colourways & sizes is part of Overview & variants */}>
                {style.code} · {style.name}
              </Link>,
              rangeText(style.sizes.length ? style.sizes : scale.codes),
              sized(style.baseSize) ?? '—',
              t(`styleStatus.${style.status}`),
            ],
          }))}
        />
      )}
    </Card>
  )
}

function RenameDialog({ scale, model, actions }: { scale: ScaleView; model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const [code, setCode] = useState(scale.code)
  const [name, setName] = useState(scale.name)
  const close = () => actions?.onDialog?.(null)
  const frozen = scaleCodeHeld(scale)
  const patch = { ...(code.trim().toUpperCase() !== scale.code ? { code: code.trim().toUpperCase() } : {}), ...(name.trim() !== scale.name ? { name: name.trim() } : {}) }
  const held = name.trim() === '' ? t('newScale.held.name') : Object.keys(patch).length === 0 ? t('scale.rename.held.same') : model.busy ? t('held.busy') : null
  return (
    <Modal
      open
      onClose={close}
      title={t('scale.rename.title')}
      size="sm"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => void actions?.onRename?.(patch).then((done) => done && close())}>
            {t('material.save')}
          </Button>
        </>
      }
    >
      <div className="fw-lib-dialog">
        <Field label={t('scale.code')} hint={frozen ? t('scale.rename.codeFrozen', { count: scale.styleCount }) : t('material.codeHint')}>
          <Input value={code} maxLength={40} disabled={frozen} onChange={(event) => setCode(event.target.value.toUpperCase())} />
        </Field>
        <Field label={t('scale.name')} required>
          <Input value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function AddSizesDialog({ scale, model, actions }: { scale: ScaleView; model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const [text, setText] = useState('')
  const [before, setBefore] = useState('')
  const close = () => actions?.onDialog?.(null)
  const codes = parseSizes(text)
  const bad = badSizes(codes)
  const taken = codes.filter((code) => scale.sizes.some((size) => size.code === code))
  const held = codes.length === 0 ? t('newScale.held.sizes') : bad.length > 0 ? t('newScale.held.badSizes', { sizes: bad.join(' ') }) : taken.length > 0 ? t('scale.add.held.taken', { sizes: taken.join(' ') }) : model.busy ? t('held.busy') : null
  const sizes = [...scale.sizes].sort((a, b) => a.seq - b.seq)
  return (
    <Modal
      open
      onClose={close}
      title={t('scale.add.title', { code: scale.code })}
      size="md"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => void actions?.onAddSizes?.(codes, before || null).then((done) => done && close())}>
            {t('scale.add.go', { count: codes.length })}
          </Button>
        </>
      }
    >
      <div className="fw-lib-dialog">
        <Field label={t('newScale.sizes')} required hint={t('newScale.sizesHint')}>
          <Textarea value={text} rows={2} autoFocus onChange={(event) => setText(event.target.value)} />
        </Field>
        <Field label={t('scale.add.where')} hint={scale.styleCount > 0 ? t('scale.add.whereUsed') : undefined}>
          <Select value={before} onChange={(event) => setBefore(event.target.value)}>
            <option value="">{t('scale.add.atEnd')}</option>
            {sizes.map((size) => (
              <option key={size.id} value={size.code}>
                {t('scale.add.before', { code: sized(size.code) })}
              </option>
            ))}
          </Select>
        </Field>
        {codes.length > 0 && <p className="fw-lib-converter">{t('newScale.preview', { count: codes.length, sizes: codes.join(' · ') })}</p>}
      </div>
    </Modal>
  )
}

/** One size: its label, code (while no record names it), body measures per point and whether it is offered. */
interface SizeForm {
  readonly code: string
  readonly label: string
  readonly rows: MeasureRow[]
  readonly archived: boolean
}

function SizeDialog({ scale, size, model, actions }: { scale: ScaleView; size: SizeView; model: ScaleRecordViewModel; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const locale = useLocale()
  const units = scale.measureUnits as Record<string, MeasureUnit>
  const read: SizeForm = { code: size.code, label: size.label ?? '', rows: rowsOf(size, pointsOf(scale), units, locale), archived: size.status === 'ARCHIVED' }
  const form = useTypedForm<SizeForm>({
    read,
    of: size.id,
    named: (field, says) => {
      if (field === 'rows') return [t('scale.size.measures'), says.rows.map((row) => `${pointName(row.point, locale)} ${row.min}–${row.max} ${row.unit}`)]
      return field === 'archived' ? [t('scale.size.offered'), !says.archived] : [t(`scale.size.${field}`), says[field]]
    },
    onSave: async () => {
      const done = (await actions?.onSize?.(size, patch)) ?? false
      if (done) close()
      return done
    },
  })
  const { code, label, rows, archived } = form.draft ?? read
  const setCode = (next: string) => form.setDraft((now) => ({ ...now, code: next }))
  const setLabel = (next: string) => form.setDraft((now) => ({ ...now, label: next }))
  const setRows = (next: (rows: readonly MeasureRow[]) => MeasureRow[]) => form.setDraft((now) => ({ ...now, rows: next(now.rows) }))
  const setArchived = (next: boolean) => form.setDraft((now) => ({ ...now, archived: next }))
  const [point, setPoint] = useState('')
  const [unit, setUnit] = useState<MeasureUnit>('cm')
  const close = () => actions?.onDialog?.(null)
  const problems = measureProblems(rows, units)
  const measures = measuresOf(rows)
  const patch: { code?: string; label?: string | null; bodyMeasures?: BodyMeasures | null; status?: 'ACTIVE' | 'ARCHIVED' } = {}
  if (code.trim().toUpperCase() !== size.code) patch.code = code.trim().toUpperCase()
  if ((label.trim() || null) !== size.label) patch.label = label.trim() || null
  if (JSON.stringify(measures) !== JSON.stringify(size.bodyMeasures && Object.keys(size.bodyMeasures).length ? size.bodyMeasures : null)) patch.bodyMeasures = measures
  if ((archived ? 'ARCHIVED' : 'ACTIVE') !== size.status) patch.status = archived ? 'ARCHIVED' : 'ACTIVE'
  const held = problems.length > 0 ? t(`scale.size.held.${problems[0]!.reason}`, { point: problems[0]!.reason === 'point' ? problems[0]!.point : pointName(problems[0]!.point, locale) }) : Object.keys(patch).length === 0 ? t('scale.rename.held.same') : model.busy ? t('held.busy') : null
  const newPoint = point.trim().toLowerCase()
  const pointHeld = !/^[a-z][a-z0-9_]{0,39}$/.test(newPoint) ? t('scale.size.pointRule') : rows.some((row) => row.point === newPoint) ? t('scale.size.pointTaken') : null
  const setRow = (index: number, next: Partial<MeasureRow>) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...next } : row)))
  return (
    <Modal
      open
      onClose={close}
      title={t('scale.size.title', { code: sized(size.code), scale: scale.code })}
      size="lg"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant="primary" heldReason={held} onClick={form.save}>
            {t('material.save')}
          </Button>
        </>
      }
    >
      <div className="fw-lib-dialog">
        <div className="fw-lib-form-grid">
          <Field label={t('scale.size.code')} hint={size.inUse ? t('scale.size.codeInUse') : t('scale.size.codeHint')}>
            <Input value={code} maxLength={10} disabled={size.inUse} onChange={(event) => setCode(event.target.value.toUpperCase())} />
          </Field>
          <Field label={t('scale.size.label')} hint={t('scale.size.labelHint')}>
            <Input value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label={t('scale.size.offered')} hint={t('scale.size.offeredHint')}>
            <span className="fw-lib-inline">
              <Toggle checked={!archived} onChange={(next) => setArchived(!next)} aria-label={t('scale.size.offered')} />
              {t(archived ? 'common.no' : 'common.yes')}
            </span>
          </Field>
        </div>
        <h3 className="fw-lib-h3">{t('scale.size.measures')}</h3>
        <p className="fw-lib-hint">{t('scale.size.measuresHint')}</p>
        <div className="fw-lib-rows">
          {rows.map((row, index) => (
            <div key={row.point} className="fw-lib-form-grid">
              <Field label={t('scale.size.min', { point: pointName(row.point, locale) })}>
                <Input inputMode="decimal" value={row.min} onChange={(event) => setRow(index, { min: event.target.value })} />
              </Field>
              <Field label={t('scale.size.max', { point: pointName(row.point, locale) })}>
                <Input inputMode="decimal" value={row.max} onChange={(event) => setRow(index, { max: event.target.value })} />
              </Field>
              <Field label={t('scale.size.unit')} hint={units[row.point] ? t('scale.size.unitFixed') : undefined}>
                <Select value={row.unit} disabled={!!units[row.point]} onChange={(event) => setRow(index, { unit: event.target.value as MeasureUnit })}>
                  {BODY_MEASURE_UNITS.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ))}
        </div>
        <div className="fw-lib-form-grid">
          <Field label={t('scale.size.newPoint')} hint={t('scale.size.pointRule')}>
            <Input value={point} maxLength={40} onChange={(event) => setPoint(event.target.value)} />
          </Field>
          <Field label={t('scale.size.unit')}>
            <Select value={unit} onChange={(event) => setUnit(event.target.value as MeasureUnit)}>
              {BODY_MEASURE_UNITS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </Select>
          </Field>
          <div className="fw-lib-inline">
            <Button
              size="sm"
              heldReason={point.trim() === '' ? t('scale.size.pointEmpty') : pointHeld}
              onClick={() => {
                setRows((current) => [...current, { point: newPoint, min: '', max: '', unit }])
                setPoint('')
              }}
            >
              <Plus size={13} aria-hidden /> {t('scale.size.addPoint')}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function ArchiveDialog({ scale, busy, actions }: { scale: ScaleView; busy: boolean; actions?: ScaleRecordActions }) {
  const t = useT('library')
  const [reason, setReason] = useState('')
  const close = () => actions?.onDialog?.(null)
  return (
    <Modal
      open
      onClose={close}
      title={t('scale.archive.title', { code: scale.code })}
      size="md"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant="danger" heldReason={busy ? t('held.busy') : null} onClick={() => void actions?.onArchive?.(reason.trim()).then((done) => done && close())}>
            {t('scale.action.archive')}
          </Button>
        </>
      }
    >
      <div className="fw-lib-dialog">
        <ul className="fw-lib-list">
          <li>{t('sizes.archive.reach')}</li>
          <li>{t('sizes.archive.kept')}</li>
          <li>{t('sizes.archive.back')}</li>
        </ul>
        <Field label={t('dialog.reason')} hint={t('dialog.reasonHint')}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
        </Field>
      </div>
    </Modal>
  )
}
