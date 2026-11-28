'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { Archive, CalendarRange, CheckCheck, Copy, Download, ImageOff, Plus, Search, Shirt, Upload } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { DetailHeader } from '@nexus/ui/patterns'
import { SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, FilterChip, Input, Pill } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../../list-frame/model'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { ProductRow, StyleRow } from '../../api'
import { settlePpe } from '../../forms'
import { DuplicateDialog } from '../../duplicate/view/DuplicateDialog'
import { CommerceImport } from '../../import/commerce/view/CommerceImport'
import { decimalText } from '../../model'
import { agreedText, CHIP_TYPES, CHIP_VIEWS, codeFromName, extraFilterCount, familyWords, marginHintKey, NO_FILTERS, pictureSrcOf, productColumns, protectionWords, revisionWords, sizesWords, thingsBefore, typeChoiceOf, typeWords, withTypeChoice, type ListWords, type NewStyleModel, type ProductColumn, type StylesListActions, type StylesListViewModel } from '../list-model'
import { usePhoneList } from '../use-phone'
// owb-pd-lm1 (look match A1): the page's head in the shell's band row, and the card drawn with the section kit (its head, its one ⓘ).
import { useBandSlot } from '../../../../../shell/office/band-slot'
import { Section } from '../../../../../lib/record-sections/Kit'
import { StyleCards } from './StyleCards'
import { StatusPill } from './StatusPill'
// B-W2b-236 (SCR-303): List · Gallery.
import { StylesGallery, ViewSwitch } from '../../gallery/view/StylesGallery'
import { cardsOf } from '../../gallery/gallery-model'
// B-W2b-237 (SCR-343): the release column's completeness and Set season.
import { ReleaseCell, SetSeasonDialog } from '../depth/view/ListDepth'
// B-TH-251: "Add to project" on the selected styles.
import { addToHeld } from '../../../projects/add-to/model'
import { AddToProjectButton, AddToProjectDialog } from '../../../projects/add-to/view/AddToProjectDialog'
import '../../styles.css'

export type { StylesListViewModel, StylesListActions } from '../list-model'


/**
 * SCR-040 — Styles (Products; design products.styles, 00 §2.1 list frame): the saved-filter tiles (each sets the saved
 * view: one filter model you can see), the toolbar (search over code, name and season; product type; PPE; the time it
 * was read; live changes wait behind "N updates · Show" so rows never move under the cursor), the list on the shared
 * list frame (select-all with mixed state, shift range, x; bulk Export N (CSV) and Archive N…; keys only in the footer's
 * information icon) with each code a real link, and the New style dialog (`c`). It fetches nothing.
 */
export function StylesListView({ model, actions }: { model: StylesListViewModel; actions?: StylesListActions }) {
  return (
    <WithMessages namespaces={['products', 'lists', /* B-W2b-237 */ 'products-styles-depth', /* owb-pd-lm1: the kit's ⓘ, the import's held words */ 'orders', 'products-commerce-import']}>
      <StylesList model={model} actions={actions} />
    </WithMessages>
  )
}

function StylesList({ model, actions }: { model: StylesListViewModel; actions?: StylesListActions }) {
  const t = useT('products')
  const lists = useT('lists')
  // B-W2b-237: the release column and Set season speak the depth's catalogue.
  const td = useT('products-styles-depth')
  const locale = useLocale()
  const [query, setQuery] = useState(model.filters.q)
  useEffect(() => setQuery(model.filters.q), [model.filters.q])
  const typed = useRef(false)
  const latest = useRef({ model, actions })
  latest.current = { model, actions }
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current.actions?.onFilters?.({ ...latest.current.model.filters, q: query }), 300)
    return () => clearTimeout(timer)
  }, [query])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [dialog, setDialog] = useState<'archive' | 'help' | 'season' | null>(model.season?.open ? 'season' : null)
  const phoneWidth = usePhoneList()
  const phone = model.phone === true || phoneWidth
  const rowsKey = model.rows.items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])

  // c: a new style (00 §3.17) — never while typing or inside a dialog. The list frame keeps / j k x Enter ?.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || model.newStyle || model.duplicate || dialog) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === 'c' && (model.can.manage || model.can.draftsEdit)) {
        event.preventDefault()
        actions?.onNewStyle?.(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const items = model.rows.items
  const recordHref = useCallback((row: StyleRow) => `${model.prefix}/products/styles/${row.id}`, [model.prefix])
  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const archived = picked.filter((row) => row.status === 'ARCHIVED').length
  const ownKeys: ListKey[] = [{ keys: ['c'], does: t('list.keyNew') }]
  // owb-pd4 (S4 settle 6): a new product — product.styles.manage, or the designer's right (product.drafts.edit).
  const mayCreate = model.can.manage || model.can.draftsEdit
  // B-W2b-237
  const gate = model.gate
  const seasonHeld = !model.can.manage ? t('held.noManage') : picked.length > 0 && archived === picked.length ? td('season.held.allArchived') : null
  const say = (words: ListWords | { text: string }) => ('text' in words ? words.text : t(words.key, words.params))
  const looks = model.looks

  // owb-pd4 (step 4.1; design § 5q, prodList): picture · product · type and family · status (+ "n things before release") · revision ·
  // sizes · protection · orders · agreed price (price grain) · margin (margin grain, where it comes from) · ⋯. Money columns are absent
  // without their grain (never "0", never a blank column).
  const columns = useMemo<ColDef<ProductRow>[]>(() => {
    const PictureCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const src = pictureSrcOf(looks, data.id)
      return src ? (
        <img className="fw-st-pic" src={src} alt={t('list.pictureOf', { code: data.code })} loading="lazy" decoding="async" />
      ) : (
        <span className="fw-st-pic is-none" title={looks?.status === 'loading' ? undefined : t('list.noPicture')}>
          <ImageOff size={14} aria-hidden />
          <span className="nds-vh">{t('list.noPicture')}</span>
        </span>
      )
    }
    const ProductCell = ({ data }: ICellRendererParams<ProductRow>) =>
      data ? (
        <span className="fw-st-cell">
          <Link className="fw-st-rowlink" href={recordHref(data)}>
            {data.name}
          </Link>
          <span className="fw-st-row-sub fw-st-mono">{data.code}</span>
        </span>
      ) : null
    const TypeCell = ({ data }: ICellRendererParams<ProductRow>) =>
      data ? (
        <span className="fw-st-cell">
          <span>{say(typeWords(data))}</span>
          <span className="fw-st-row-sub">{say(familyWords(data))}</span>
        </span>
      ) : null
    const StatusCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const things = thingsBefore(data, gate)
      return (
        <span className="fw-st-cell">
          <StatusPill status={data.status} label={t(`status.${data.status}`)} />
          {things !== null && things > 0 ? <span className="fw-st-row-sub">{t('list.things', { count: things })}</span> : null}
          {things === 0 ? <span className="fw-st-row-sub">{t('list.readyToRelease')}</span> : null}
        </span>
      )
    }
    // owb-pd-lm1 (A1): the revision in plain words ("Rev 1 released · Rev 2 draft"), as the prototype.
    const RevisionCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const words = revisionWords(data)
      return words.length === 0 ? <span className="fw-st-hint">{t('list.noRevision')}</span> : <span className="fw-st-small">{words.map(say).join(' · ')}</span>
    }
    const SizesCell = ({ data }: ICellRendererParams<ProductRow>) => (data ? <span className="fw-st-small">{say(sizesWords(data))}</span> : null)
    const ProtectionCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const words = protectionWords(data)
      if (!words) return <span className="fw-st-hint">—</span>
      return words.key === 'list.protection.noClass' ? <Pill tone="warning">{say(words)}</Pill> : <span className="fw-st-small">{say(words)}</span>
    }
    const OrdersCell = ({ data }: ICellRendererParams<ProductRow>) => (data ? <span className="fw-st-right">{data.openOrders ? data.openOrders : '—'}</span> : null)
    const PriceCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const text = agreedText(data.agreedRange ?? null, locale)
      return text ? <span className="fw-st-right">{text}</span> : <span className="fw-st-hint">{t('list.agreed.none')}</span>
    }
    const MarginCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const hint = marginHintKey(data)
      if (data.marginPct == null || !hint) return <span className="fw-st-hint">—</span>
      // owb-pd-lm1 (A1): bold, one line, as the prototype; where it comes from is its title and in the card's ⓘ.
      return (
        <span className="fw-st-right fw-st-strong" title={t(hint)}>
          {t('list.margin.pct', { pct: decimalText(data.marginPct, locale, 1) })}
        </span>
      )
    }
    // owb-pd-lm13 (look match A1, real shot with the docked sub-sidebar): narrower minimum widths, so every prototype column shows at
    // 1440 px beside the area's sub-sidebar without a sideways scroll.
    const DEFS: Record<ProductColumn, ColDef<ProductRow>> = {
      picture: { colId: 'picture', headerName: '', headerTooltip: t('list.col.picture'), minWidth: 64, maxWidth: 64, sortable: false, suppressHeaderMenuButton: true, cellRenderer: PictureCell },
      product: { colId: 'product', headerName: t('list.col.product'), field: 'name', minWidth: 170, flex: 2, cellRenderer: ProductCell },
      type: { colId: 'type', headerName: t('list.col.type'), field: 'productType', minWidth: 130, flex: 1.2, cellRenderer: TypeCell },
      status: { colId: 'status', headerName: t('list.col.status'), field: 'status', minWidth: 120, flex: 1, cellRenderer: StatusCell },
      revision: { colId: 'revision', headerName: t('list.col.revision'), field: 'revisionState', minWidth: 120, flex: 1, cellRenderer: RevisionCell },
      sizes: { colId: 'sizes', headerName: t('list.col.sizes'), field: 'baseSize', cellDataType: false, minWidth: 120, flex: 0.9, cellRenderer: SizesCell },
      protection: { colId: 'protection', headerName: t('list.col.protection'), field: 'ppeClass', cellDataType: false, minWidth: 90, flex: 0.6, cellRenderer: ProtectionCell },
      orders: { colId: 'orders', headerName: t('list.col.orders'), field: 'openOrders', cellDataType: false, minWidth: 70, flex: 0.5, type: 'rightAligned', cellRenderer: OrdersCell },
      price: { colId: 'price', headerName: t('list.col.agreed'), field: 'id', cellDataType: false, minWidth: 120, flex: 1, type: 'rightAligned', sortable: false, cellRenderer: PriceCell },
      margin: { colId: 'margin', headerName: t('list.col.margin'), field: 'id', cellDataType: false, minWidth: 80, flex: 0.6, type: 'rightAligned', sortable: false, cellRenderer: MarginCell },
    }
    return productColumns(model.grains).map((column) => DEFS[column])
  }, [t, locale, recordHref, gate, looks, model.grains])

  const filtered = model.filters.view !== 'open' || extraFilterCount(model.filters) > 0
  const state = model.rows.problem === 'problem.read.forbidden' ? (
    <EmptyState title={t('list.forbidden.title')} description={t('list.forbidden.body')} />
  ) : model.rows.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.rows.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 ? (
    filtered ? (
      <EmptyState title={t('list.noMatch.title')} description={t('list.noMatch.body')} action={<Button size="sm" onClick={() => actions?.onFilters?.(NO_FILTERS)}>{t('list.clearAll')}</Button>} />
    ) : (
      <EmptyState
        title={t('list.empty.title')}
        description={t(mayCreate ? 'list.empty.body' : 'list.empty.bodyView')}
        action={
          mayCreate ? (
            <Button size="sm" variant="primary" onClick={() => actions?.onNewStyle?.(true)}>
              {t('list.emptyCreate')}
            </Button>
          ) : undefined
        }
      />
    )
  ) : undefined

  const bulkActions = (
    <>
      <Button size="sm" aria-label={t('list.bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
        <Download size={13} aria-hidden /> <SelectionLabel>{t('list.bulk.export', { count: picked.length })}</SelectionLabel>
      </Button>
      <Button
        size="sm"
        variant="danger-outline"
        aria-label={t('list.bulk.archive', { count: picked.length })}
        heldReason={!model.can.manage ? t('held.noManage') : archived > 0 ? t('list.bulk.archiveHeld', { count: archived }) : null}
        onClick={() => setDialog('archive')}
      >
        <Archive size={13} aria-hidden /> <SelectionLabel>{t('list.bulk.archive', { count: picked.length })}</SelectionLabel>
      </Button>
      {/* B-W2b-237: Set season (design sec:styles.grid selection row). */}
      {actions?.onSetSeason && (
        <Button size="sm" aria-label={td('season.bulk', { count: picked.length })} heldReason={seasonHeld} onClick={() => setDialog('season')}>
          <CalendarRange size={13} aria-hidden /> <SelectionLabel>{td('season.bulk', { count: picked.length })}</SelectionLabel>
        </Button>
      )}
      {/* B-TH-251 (X-PRD-STY-LIST.grid): Add to project — held with why without projects.manage, past 200 rows, offline. */}
      {model.addToProject && (
        <AddToProjectButton
          count={picked.length}
          held={addToHeld({ manage: model.addToProject.manage, count: picked.length, offline: model.addToProject.offline })}
          onClick={() => actions?.onAddToProject?.(picked.map((row) => ({ id: row.id, number: row.code })))}
        />
      )}
    </>
  )
  const countWords = items ? t(model.rows.more ? 'list.countMore' : 'list.count', { count: items.length, total: model.rows.count ?? items.length }) : '—'
  const searchField = (
    <Input
      size="sm"
      type="search"
      leadingIcon={<Search size={13} aria-hidden />}
      aria-label={t('list.search')}
      placeholder={t('list.search')}
      value={query}
      onChange={(event) => {
        typed.current = true
        setQuery(event.target.value)
      }}
    />
  )
  // owb-pd-lm1 (look match A1, prototype prodList): the card's chip rows — each saved view with its count, then ONE type choice.
  const choice = typeChoiceOf(model.filters)
  const pick = (next: string) => actions?.onFilters?.(withTypeChoice(model.filters, next))
  const chipRows = (
    <div className="fw-stl-chips" role="group" aria-label={t('list.chipsLabel')}>
      {CHIP_VIEWS.map((view) => {
        const count = model.tiles[view]
        return (
          <FilterChip key={view} pressed={model.filters.view === view} count={count === null || count === undefined ? '—' : count} onClick={() => actions?.onFilters?.({ ...model.filters, view })}>
            {t(`list.chip.${view}`)}
          </FilterChip>
        )
      })}
      <span className="fw-stl-sep" aria-hidden />
      <FilterChip pressed={choice === 'all'} onClick={() => pick('all')}>
        {t('list.allTypes')}
      </FilterChip>
      <FilterChip pressed={choice === 'family:OUR_RANGE'} onClick={() => pick('family:OUR_RANGE')}>
        {t('family.ourRange')}
      </FilterChip>
      <FilterChip pressed={choice === 'family:FOR_CUSTOMER'} onClick={() => pick('family:FOR_CUSTOMER')}>
        {t('family.forCustomer')}
      </FilterChip>
      {CHIP_TYPES.map((type) => (
        <FilterChip key={type} pressed={choice === `type:${type}`} onClick={() => pick(`type:${type}`)}>
          {t(`productType.${type}`)}
        </FilterChip>
      ))}
    </div>
  )
  const newButton = (
    <Button variant="primary" heldReason={mayCreate ? null : t('held.noManage')} onClick={() => actions?.onNewStyle?.(true)} aria-keyshortcuts="c">
      <Plus size={14} aria-hidden /> {t('list.new')}
    </Button>
  )

  return (
    <div className="fw-stl">
      <ListHead title={t('list.pageTitle')} actions={newButton} />

      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={t(model.notice.key, model.notice.params)}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('common.dismiss')}
              </Button>
            ) : undefined
          }
        />
      )}

      <Section
        id="products"
        icon={<Shirt />}
        tone="pink"
        count={model.rows.count ?? items?.length ?? null}
        title={t('list.cardTitle')}
        answer={t('list.cardSub')}
        info={
          <>
            <p>{t('list.cardInfo')}</p>
            {model.grains.margin ? <p>{t('list.cardInfoMargin')}</p> : null}
          </>
        }
      >
        {chipRows}
      {model.gallery?.on ? (
        // B-W2b-236: the Gallery view of the same rows, filters and selection.
        <StylesGallery
          cards={state ? [] : items ? cardsOf(items, model.gallery.looks) : null}
          state={state}
          count={countWords}
          search={searchField}
          tools={<ViewSwitch gallery onChange={(on) => actions?.onGallery?.(on)} />}
          selected={selected}
          onSelected={setSelected}
          bulk={bulkActions}
          hrefOf={recordHref}
          looksProblem={model.gallery.looks.status === 'error' ? model.gallery.looks.problem : null}
          more={model.rows.more && items && items.length > 0 ? { label: t('list.more'), onMore: () => actions?.onMore?.() } : null}
          keys={listKeys(ownKeys, true)}
          onHelp={() => setDialog('help')}
        />
      ) : phone ? (
        <StyleCards
          rows={state ? [] : items}
          state={state}
          count={countWords}
          search={searchField}
          selected={selected}
          onSelected={setSelected}
          bulk={bulkActions}
          grains={model.grains}
          looks={looks}
          recordHref={recordHref}
          more={model.rows.more && items && items.length > 0 ? { label: t('list.more'), onMore: () => actions?.onMore?.() } : null}
          release={gate ? (row) => <ReleaseCell row={row} gate={gate} fallback={null} /> : undefined /* B-W2b-237 */}
          things={(row) => thingsBefore(row, gate) /* owb-pd4 */}
        />
      ) : (
      <ListFrame<ProductRow>
        label={t('list.tableLabel')}
        rows={state ? [] : items}
        rowId={(row) => row.id}
        columns={columns}
        count={countWords}
        search={searchField}
        // B-W2b-236: List · Gallery (absent where the page offers no gallery).
        tools={model.gallery ? <ViewSwitch gallery={false} onChange={(on) => actions?.onGallery?.(on)} /> : undefined}
        // owb-pd-lm1 (A1): no Columns ▾ / Export ▾ — the prototype's card has none; ticked rows have "Export the list".
        listKey={null}
        // Every row may be selected: Export applies to any style; Archive N is held with its reason when an archived one
        // is among them (no isRowSelectable: no row is without a bulk action).
        selection={{
          selected,
          onChange: setSelected,
          actions: bulkActions,
        }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        more={model.rows.more && items && items.length > 0 ? { label: t('list.more'), onMore: () => actions?.onMore?.() } : null}
        keys={ownKeys}
        onHelp={() => setDialog('help')}
        onOpen={(row) => actions?.onOpen?.(row.id)}
        state={state}
        focusRow={model.focusRow}
      />
      )}
      </Section>

      {model.newStyle && <NewStyleDialog model={model.newStyle} actions={actions} copyHeld={model.can.manage ? null : t('held.noManage') /* owb-pd4 (S4 settle 6): a copy is the manager's */} importHeld={model.importHeld ?? null} />}
      {model.duplicate && <DuplicateDialog model={model.duplicate} can={model.can} prefix={model.prefix} actions={actions?.duplicate} />}
      {model.commerce && <CommerceImport model={model.commerce.model} sheet={model.commerce.sheet} prefix={model.prefix} actions={actions?.commerce} sheetActions={actions?.commerceSheet} />}
      {dialog === 'archive' && <ArchiveManyDialog rows={picked} busy={model.busy} actions={actions} onDone={() => setSelected([])} onClose={() => setDialog(null)} />}
      {/* B-W2b-237 */}
      {dialog === 'season' && (
        <SetSeasonDialog
          rows={picked}
          inUse={items ?? []}
          busy={model.busy}
          result={model.season?.result ?? null}
          onApply={(ids, season) => void actions?.onSetSeason?.(ids, season)}
          onClose={() => {
            if (model.season?.result) setSelected([])
            actions?.onSeasonClosed?.()
            setDialog(null)
          }}
        />
      )}
      {/* B-TH-251: the Add to project dialog; after its answer, closing it clears the selection. */}
      {model.addToProject?.dialog && (
        <AddToProjectDialog
          model={model.addToProject.dialog}
          actions={{
            ...actions?.addToProject,
            onClose: () => {
              if (model.addToProject?.dialog?.result) setSelected([])
              actions?.addToProject?.onClose?.()
            },
          }}
        />
      )}
      {dialog === 'help' && (
        <Modal open onClose={() => setDialog(null)} title={t('keys.title')} size="sm">
          <ul className="fw-st-list">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <b>{entry.keys.join(' ')}</b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}

/** Archive several styles: what it does, one reason for all (each archived with its own version). */
function ArchiveManyDialog({ rows, busy, actions, onDone, onClose }: { rows: readonly StyleRow[]; busy?: boolean; actions?: StylesListActions; onDone: () => void; onClose: () => void }) {
  const t = useT('products')
  const [reason, setReason] = useState('')
  const held = reason.trim().length > 500 ? t('held.long') : busy ? t('held.busy') : null
  const go = () => {
    if (held) return
    void actions?.onArchiveMany?.(rows.map((row) => row.id), reason.trim()).then((done) => {
      if (done) {
        onDone()
        onClose()
      }
    })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('list.bulk.archiveTitle', { count: rows.length })}
      size="md"
      footer={
        <>
          <Button onClick={onClose}>{t('common.back')}</Button>
          <Button variant="danger" heldReason={held} onClick={go}>
            {t('list.bulk.archive', { count: rows.length })}
          </Button>
        </>
      }
    >
      <div className="fw-st-dialog">
        <ul className="fw-st-list">
          <li>{t('archive.reach')}</li>
          <li>{t('archive.kept')}</li>
          <li>{t('archive.back')}</li>
        </ul>
        <ul className="fw-st-list">
          {rows.map((row) => (
            <li key={row.id}>
              <b>{row.code}</b> · {row.name}
            </li>
          ))}
        </ul>
        <Field label={t('dialog.reason')} hint={t('dialog.reasonHint')}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
        </Field>
      </div>
    </Modal>
  )
}

const STYLE_CODE = /^[A-Z0-9](?:[A-Z0-9._-]{0,22}[A-Z0-9])?$/

/**
 * owb-pd-lm1 (look match A1): the page's head as the prototype's — "Products" and New product… — drawn in the shell's band row (the
 * crumbs give way, as a record band does), or on the page where the shell has no band row (a design case, a test).
 */
function ListHead({ title, actions }: { title: string; actions: ReactNode }) {
  const slot = useBandSlot()
  useLayoutEffect(() => slot.claim(), [slot.claim])
  const head = (
    <DetailHeader
      dense
      title={title}
      status={slot.status ? <span className="fw-stl-live">{slot.status}</span> : undefined}
      actions={
        <span className="fw-stl-actions">
          {slot.actions}
          {actions}
        </span>
      }
    />
  )
  return slot.element ? createPortal(head, slot.element) : head
}

/**
 * owb-pd-lm1 (look match A2, prototype productModal "pnew"): A new product — its name, its type and who it is for, then "Make the draft".
 * The code is the server's must: left empty it is made from the name (shown as the field's hint). The sizes, the protection and the
 * season are set later on the product's own tabs (one path each); the size scale is the first of the company's until the Sizes tab
 * changes it. A copy of a product and a Nexus Commerce export start from the window's foot.
 */
function NewStyleDialog({ model, actions, copyHeld, importHeld }: { model: NewStyleModel; actions?: StylesListActions; copyHeld: string | null; importHeld: string | null }) {
  const t = useT('products')
  const ti = useT('products-commerce-import')
  const draft = model.draft
  const set = (patch: Partial<typeof draft>) => actions?.onNewDraft?.({ ...draft, ...patch })
  const fromName = codeFromName(draft.name)
  const code = (draft.code.trim() || fromName).toUpperCase()
  const held =
    draft.name.trim() === ''
      ? t('newStyle.held.name')
      : !STYLE_CODE.test(code)
        ? t('newStyle.held.code')
        : !draft.range.sizeScaleId
          ? t(model.scales && model.scales.length === 0 ? 'newStyle.noScales' : 'newStyle.held.scale')
          : model.busy
            ? t('held.busy')
            : null
  const create = () => {
    if (!held) actions?.onCreate?.()
  }
  const refused = (path: string) => (model.refused.some((entry) => entry === path || entry.startsWith(`${path}/`)) ? t('newStyle.refused') : undefined)
  const chip = (pressed: boolean, label: ReactNode, onClick: () => void, key?: string) => (
    <FilterChip key={key} pressed={pressed} onClick={onClick}>
      {label}
    </FilterChip>
  )
  return (
    <Modal
      open
      onClose={() => actions?.onNewStyle?.(false)}
      title={t('newStyle.title')}
      subtitle={t('newStyle.intro')}
      size="md"
      footer={
        <>
          <Button onClick={() => actions?.onNewStyle?.(false)}>{t('newStyle.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={create} aria-keyshortcuts="Meta+Enter Control+Enter">
            <CheckCheck size={14} aria-hidden /> {t('newStyle.create')}
          </Button>
        </>
      }
    >
      <div
        className="fw-st-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            create()
          }
        }}
      >
        <Field label={t('newStyle.name')} required error={refused('name')}>
          <Input value={draft.name} maxLength={200} autoFocus placeholder={t('newStyle.namePlaceholder')} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field label={t('newStyle.type')}>
          <span className="fw-stl-chips" role="group" aria-label={t('newStyle.type')}>
            {CHIP_TYPES.map((type) => chip(draft.productType === type, t(`productType.${type}`), () => set({ productType: type, ppe: settlePpe(draft.ppe, type) }), type))}
          </span>
        </Field>
        {model.brands && (
          <Field label={t('newStyle.whoFor')}>
            <span className="fw-stl-chips" role="group" aria-label={t('newStyle.whoFor')}>
              {chip(draft.brandPartyId === null, t('family.ourRange'), () => set({ brandPartyId: null }))}
              {model.brands.map((brand) => chip(draft.brandPartyId === brand.id, brand.tradeName ?? brand.legalName, () => set({ brandPartyId: brand.id }), brand.id))}
            </span>
          </Field>
        )}
        <Field label={t('identity.code')} hint={t('newStyle.codeHint')} error={refused('code')}>
          <Input value={draft.code} maxLength={24} placeholder={fromName} onChange={(event) => set({ code: event.target.value.toUpperCase() })} />
        </Field>
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
        <p className="fw-st-hint fw-stl-from">
          {t('newStyle.orStart')}
          <Button size="sm" variant="quiet" heldReason={copyHeld} onClick={() => actions?.onStartFrom?.('copy')}>
            <Copy size={13} aria-hidden /> {t('newStyle.from.copy')}
          </Button>
          <Button size="sm" variant="quiet" heldReason={importHeld ? ti(importHeld) : null} onClick={() => actions?.onStartFrom?.('commerce')}>
            <Upload size={13} aria-hidden /> {t('newStyle.from.commerce')}
          </Button>
        </p>
      </div>
    </Modal>
  )
}
