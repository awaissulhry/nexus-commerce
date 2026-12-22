'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { CalendarRange, Check, Download, ImageOff, Lock, Plus, Shirt } from 'lucide-react'
import { Banner, Card, EmptyState, Field } from '@nexus/ui/components'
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
import { decimalText } from '../../model'
import { agreedText, CHIP_VIEWS, KIND_CHIPS, codeFromName, isStyleCode, familyWords, marginHintKey, pictureSrcOf, productColumns, protectionWords, revisionWords, sizesWords, thingsBefore, typeChoiceOf, typeWords, STYLE_BAR, withTypeChoice, type ListWords, type NewStyleModel, type TypeChip, type ProductColumn, type StylesListActions, type StylesListViewModel } from '../list-model'
import { usePhoneList } from '../use-phone'
// N33: the filter bar above the table and the phone's cards.
import { STYLE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { ListFilterBar, NoRowsWithFilters } from '../../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../../list-frame/filters/model'
// owb-pd-lm1 (look match A1): the page's head in the shell's band row. owb-pd-wf1 (walk W9): the card's head with the section kit's
// marks (its tile, its count, its one ⓘ) and the sentence on the title's line, as the prototype's.
import { useBandSlot } from '../../../../../shell/office/band-slot'
import { InfoTip, SectionCount, SectionMark } from '../../../../../lib/record-sections/Kit'
import { StyleCards } from './StyleCards'
import { StatusPill } from './StatusPill'
// B-W2b-237 (SCR-343): Set season. owr-s4-14b (look SP-1 e): the phone card's completeness line is gone (the design's card has none).
import { SetSeasonDialog } from '../depth/view/ListDepth'
// B-TH-251: "Add to project" on the selected styles.
import { addToHeld } from '../../../projects/add-to/model'
import { AddToProjectButton, AddToProjectDialog } from '../../../projects/add-to/view/AddToProjectDialog'
import '../../styles.css'

export type { StylesListViewModel, StylesListActions } from '../list-model'

/** owb-pd-wf1 (walk W7): no column has the grid's ⋮ menu or its right-click menu (the prototype's table has none). */
const NO_MENU = { suppressHeaderMenuButton: true, suppressHeaderContextMenu: true } as const satisfies ColDef<ProductRow>

/**
 * SCR-040 — Products (prototype prod.js prodList): ONE card — its head (the tile, "Products", the count, the sentence and the ⓘ
 * with what the list means and its keys), the chip rows (each saved view with its count │ one type choice), then the table
 * straight under them on the shared list frame in the card (owb-pd-wf1, walk W7: no search, no List · Gallery, no column menus;
 * select-all with mixed state, shift range, x; ticked rows bring Export the list (CSV) and Archive (owr-s4-11: as the design), then Set season and Add to project; live changes wait behind
 * "N updates · Show" so rows never move under the cursor), each name a real link, and the New product dialog (`c`). It fetches
 * nothing.
 */
export function StylesListView({ model, actions }: { model: StylesListViewModel; actions?: StylesListActions }) {
  return (
    <WithMessages namespaces={['products', 'lists', /* B-W2b-237 */ 'products-styles-depth', /* owb-pd-lm1: the kit's ⓘ */ 'orders', /* owb-pd-wf1: the pictures' read refused or failed */ 'products-gallery']}>
      <StylesList model={model} actions={actions} />
    </WithMessages>
  )
}

function StylesList({ model, actions }: { model: StylesListViewModel; actions?: StylesListActions }) {
  const t = useT('products')
  // B-W2b-237: the release column and Set season speak the depth's catalogue.
  const td = useT('products-styles-depth')
  const tg = useT('products-gallery')
  const locale = useLocale()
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
      if (event.metaKey || event.ctrlKey || event.altKey || model.newStyle || dialog) return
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
  // owb-pd4 (S4 settle 6): a new product — product.styles.manage, or the designer's right (product.drafts.edit).
  const mayCreate = model.can.manage || model.can.draftsEdit
  // owr-s4-f11 (walk W15; prototype prod.js `mayProdEdit`: the designer and the owner): who may not make one sees no "New product…" and no key.
  const ownKeys: ListKey[] = mayCreate ? [{ keys: ['c'], does: t('list.keyNew') }] : []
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
        // owb-pd-wf1: a read the API refused or that failed says so (never "No picture yet" for a picture it could not read).
        <span className="fw-st-pic is-none" title={looks?.status === 'loading' ? undefined : looks?.status === 'error' ? tg(looks.problem) : t('list.noPicture')}>
          <ImageOff size={14} aria-hidden />
          <span className="nds-vh">{looks?.status === 'error' ? tg(looks.problem) : t('list.noPicture')}</span>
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
    // owr-s4-14b (look SP-1 a; design prod.js:15 PROD_ST.ready, :37 prodState, :52): a draft with nothing open is ONE violet chip
    // "✓ Ready for release" (never a grey Draft chip with a line under it); a draft with things open is the Draft chip with "n things
    // before release" under it — only on a draft product, as the design (an active product's Rev 2 draft says it on its band).
    const StatusCell = ({ data }: ICellRendererParams<ProductRow>) => {
      if (!data) return null
      const things = data.status === 'DRAFT' ? thingsBefore(data, gate) : null
      const ready = things === 0
      return (
        <span className="fw-st-cell">
          <StatusPill status={data.status} ready={ready} label={ready ? t('list.readyToRelease') : t(`status.${data.status}`)} />
          {things !== null && things > 0 ? <span className="fw-st-row-sub">{t('list.things', { count: things })}</span> : null}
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
    const OrdersCell = ({ data }: ICellRendererParams<ProductRow>) => (data ? <span className="fw-st-right">{data.orders ? data.orders : '—'}</span> : null)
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
    // 1440 px beside the area's sub-sidebar without a sideways scroll. owb-pd-wf1 (walk W7, W8): no ⋮ menu on any column (the
    // prototype's table has none), Protection and Orders wide enough for their whole titles, Status for "Ready for release" under its
    // chip. owr-s4-11 (look SP-1; the sub-sidebar is a heading button now): the prototype's own share of the width — Type wide enough
    // for "Made for Seed Racing", Status for "3 things before release", Sizes for "50R–52L, base 52" in full words; Product, Orders
    // and Margin no wider than their words.
    // owr-s4-14b (look SP-1 b, d; design prod.js:51-52 `td.lname`, `td` — words wrap at the column's width, never cut with "…"; rows
    // 56 px, v2.css `.lt2` rows): Product, Type (with "Made for <customer>"), Status and Sizes wrap their words and the row grows with
    // them (AG autoHeight); every row is at least the design's 56 px (`.fw-stl .fw-st-cell`, styles.css).
    const WRAP = { wrapText: true, autoHeight: true } as const satisfies ColDef<ProductRow>
    const DEFS: Record<ProductColumn, ColDef<ProductRow>> = {
      picture: { colId: 'picture', headerName: '', headerTooltip: t('list.col.picture'), minWidth: 64, maxWidth: 64, sortable: false, cellRenderer: PictureCell },
      product: { colId: 'product', headerName: t('list.col.product'), field: 'name', minWidth: 160, flex: 1.3, cellRenderer: ProductCell, ...WRAP },
      type: { colId: 'type', headerName: t('list.col.type'), field: 'productType', minWidth: 170, flex: 1.2, cellRenderer: TypeCell, ...WRAP },
      status: { colId: 'status', headerName: t('list.col.status'), field: 'status', minWidth: 170, flex: 1.1, cellRenderer: StatusCell, ...WRAP },
      revision: { colId: 'revision', headerName: t('list.col.revision'), field: 'revisionState', minWidth: 120, flex: 0.8, cellRenderer: RevisionCell },
      sizes: { colId: 'sizes', headerName: t('list.col.sizes'), field: 'baseSize', cellDataType: false, minWidth: 135, flex: 0.9, cellRenderer: SizesCell, ...WRAP },
      protection: { colId: 'protection', headerName: t('list.col.protection'), field: 'ppeClass', cellDataType: false, minWidth: 100, flex: 0.6, cellRenderer: ProtectionCell },
      orders: { colId: 'orders', headerName: t('list.col.orders'), field: 'orders' /* owr-s5-f5a (row 7): every order but a cancelled or withdrawn one */, cellDataType: false, minWidth: 74, flex: 0.4, type: 'rightAligned', cellRenderer: OrdersCell },
      price: { colId: 'price', headerName: t('list.col.agreed'), field: 'id', cellDataType: false, minWidth: 120, flex: 0.9, type: 'rightAligned', sortable: false, cellRenderer: PriceCell },
      margin: { colId: 'margin', headerName: t('list.col.margin'), field: 'id', cellDataType: false, minWidth: 74, flex: 0.5, type: 'rightAligned', sortable: false, cellRenderer: MarginCell },
    }
    return productColumns(model.grains).map((column) => ({ ...DEFS[column], ...NO_MENU }))
  }, [t, tg, locale, recordHref, gate, looks, model.grains])

  // N33: ONE bar above the table and the phone's cards (`drawn`): a pick never closes its menu.
  const bar = listFilter(STYLE_FILTERS, {
    term: STYLE_BAR.term(model.filters),
    onTerm: (term) => actions?.onFilters?.({ ...model.filters, ...STYLE_BAR.change(model.filters, term) }),
    words: { status: (value) => (value === 'READY' ? t('list.readyToRelease') : t(`status.${value}`)), ppe: (value) => t(`ppe.short.${value}`), family: (value) => t(value === 'OUR_RANGE' ? 'family.ourRange' : 'family.forCustomer') },
    labels: { family: t('newStyle.whoFor'), ppe: t('list.col.protection') },
    drawn: true,
  })

  // owr-s4-11 (look SP-2; prototype prodList): an empty list — whatever chip is pressed — says ONE line, "No product here." (the head
  // keeps New product…; the chips stay above it to pick another).
  const state = model.rows.problem === 'problem.read.forbidden' ? (
    <EmptyState title={t('list.forbidden.title')} description={t('list.forbidden.body')} />
  ) : model.rows.problem ? (
    <EmptyState title={t('list.failed')} description={t(model.rows.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 ? (
    // N33: filters of the bar that are no chip leave with Clear.
    model.filters.f ? <NoRowsWithFilters filter={bar} /> : <EmptyState title={t('list.none')} />
  ) : undefined

  // owr-s4-11 (look SP-2; prototype prodList bulkBar): the ticked rows bring the design's two acts — "Export the list" (download) and,
  // for who may archive, "Archive" (lock), never red, no count — then today's Set season and Add to project, kept (the S4 lead: nothing
  // is lost, as the band's ⋯ — OWNER-YES 2026-11-30 08:37; waits the Owner's word).
  const bulkActions = (
    <>
      <Button size="sm" aria-label={t('list.bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
        <Download size={13} aria-hidden /> <SelectionLabel>{t('list.bulk.export', { count: picked.length })}</SelectionLabel>
      </Button>
      {model.can.manage && (
        <Button size="sm" aria-label={t('list.bulk.archiveAct')} heldReason={archived > 0 ? t('list.bulk.archiveHeld', { count: archived }) : null} onClick={() => setDialog('archive')}>
          <Lock size={13} aria-hidden /> <SelectionLabel>{t('list.bulk.archiveAct')}</SelectionLabel>
        </Button>
      )}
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
  // owb-pd-lm1 (look match A1, prototype prodList): the card's chip rows — each saved view with its count, then ONE type choice.
  const choice = typeChoiceOf(model.filters)
  const pick = (next: string) => actions?.onFilters?.(withTypeChoice(model.filters, next))
  const chipRows = (
    <div className="fw-stl-chips" role="group" aria-label={t('list.chipsLabel')}>
      {CHIP_VIEWS.map((view) => {
        const count = model.tiles[view]
        return (
          <FilterChip key={view} pressed={model.filters.view === view} count={count === null || count === undefined ? '—' : count} onClick={() => actions?.onFilters?.({ ...model.filters, ...STYLE_BAR.view(model.filters, view) })}>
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
      {/* owr-s4-f1 (finish row 1): the factory's own product types, by name (data) — "Race suit", "Hoodie", "Molded part" … */}
      {(model.types ?? []).map((type) => (
        <FilterChip key={type.id} pressed={choice === `type:${type.id}`} onClick={() => pick(`type:${type.id}`)}>
          {type.name}
        </FilterChip>
      ))}
    </div>
  )
  const newButton = mayCreate ? (
    <Button variant="primary" onClick={() => actions?.onNewStyle?.(true)} aria-keyshortcuts="c">
      <Plus size={14} aria-hidden /> {t('list.new')}
    </Button>
  ) : null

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

      <ListCard
        title={t('list.cardTitle')}
        count={model.rows.count ?? items?.length ?? null}
        sub={t('list.cardSub')}
        info={
          <>
            <p>{t('list.cardInfo')}</p>
            {model.grains.margin ? <p>{t('list.cardInfoMargin')}</p> : null}
            {/* owb-pd-wf1 (walk W7): the list's keys in the card's ONE ⓘ (the kit's rule; the prototype's head), no frame footer. */}
            <p className="fw-pt-label">{t('keys.title')}</p>
            <KeyList keys={ownKeys} />
          </>
        }
      >
        {chipRows}
        <ListFilterBar filter={bar} />
      {phone ? (
        <StyleCards
          rows={state ? [] : items}
          state={state}
          selected={selected}
          onSelected={setSelected}
          bulk={bulkActions}
          grains={model.grains}
          looks={looks}
          recordHref={recordHref}
          more={model.rows.more && items && items.length > 0 ? { label: t('list.more'), onMore: () => actions?.onMore?.() } : null}
          // owr-s4-14b (look SP-1 e; design prod.js:57 `cstk` cards = the table's cells): no completeness bar and no "n open · first …"
          // line on a phone card — the Status pair says Ready for release, or Draft with "n things before release" (the ONE count).
          things={(row) => thingsBefore(row, gate) /* owb-pd4 */}
        />
      ) : (
      <ListFrame<ProductRow>
        label={t('list.tableLabel')}
        rows={state ? [] : items}
        rowId={(row) => row.id}
        columns={columns}
        // owb-pd-wf1 (walk W7, prototype prodList): the table straight under the chip rows — no frame, no count, search or List │
        // Gallery above it (the head has the count); ticked rows bring their actions, live changes their "N updates · Show".
        inCard
        count={null}
        // N33: the list has its saved views and its file again (the file reads this screen's filters): Views ▾ and Export ▾, right of a
        // thin row. Ticked rows keep "Export the list".
        listKey="products.styles"
        toolsShown
        filter={bar}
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
      </ListCard>

      {model.newStyle && <NewStyleDialog model={model.newStyle} types={model.types} actions={actions} />}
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
          <KeyList keys={ownKeys} />
        </Modal>
      )}
    </div>
  )
}

/**
 * owb-pd-wf1 (walk W7, W9; prototype prodList's card head): the list's ONE card — the pink shirt tile, the title, the count and the
 * sentence on the title's line, the ⓘ (what the list means and its keys) at its right end; under it the chip rows and the table.
 * On a phone the sentence takes the next line with the ⓘ, as the prototype's.
 */
function ListCard({ title, count, sub, info, children }: { title: string; count: number | null; sub: string; info: ReactNode; children: ReactNode }) {
  return (
    <section id="products" className="fw-stlc" aria-labelledby="fw-stlc-title">
      <Card padded>
        <div className="fw-stlc-body">
          <div className="fw-stlc-head">
            <SectionMark icon={<Shirt />} tone="pink" />
            <h2 className="fw-stlc-title" id="fw-stlc-title">
              {title}
            </h2>
            <SectionCount count={count} />
            <span className="fw-stlc-sub">
              <span className="fw-stlc-sub-text">{sub}</span>
              <InfoTip section={title}>{info}</InfoTip>
            </span>
          </div>
          {children}
        </div>
      </Card>
    </section>
  )
}

/** The list's keys in words (the card's ⓘ and the `?` window): its own, then the list frame's. */
function KeyList({ keys }: { keys: readonly ListKey[] }) {
  const lists = useT('lists')
  return (
    <ul className="fw-st-list">
      {listKeys(keys, true).map((entry) => (
        <li key={entry.does}>
          <b>{entry.keys.join(' ')}</b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
        </li>
      ))}
    </ul>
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
          {actions}
        </span>
      }
    />
  )
  return slot.element ? createPortal(head, slot.element) : head
}

/**
 * owb-pd-lm1 (look match A2, prototype productModal "pnew"): A new product — its name, its type and who it is for, then "Make the draft".
 * owb-pd-wf1 (walk O11): nothing else, as the prototype's window — no Code field (the code is made from the name, the server's must;
 * Product facts › Change gives it another while it has no SKU) and no "start from" foot (a copy starts from a product's own ⋯ ›
 * Duplicate; a Nexus Commerce export from Admin › Import). The sizes, the protection and the season are set later on the product's own
 * tabs (one path each); the size scale is the first of the company's until the Sizes tab changes it.
 * owr-s4-11 (BASE's window round, look O1; prototype prod.js:153-159 + app.js prodNew): the pink shirt tile, the design's line "It starts
 * as a draft. The owner releases it." (video PR-2, 2026-12-20: the production manager releases too — products.json newStyle.intro), the name without a star (60 characters, as the design), the type and who chips 34 px high (the
 * design's `.mfield .pchip`), and "Make the draft" (one check) SOLID from the start — a press with something missing says why on the
 * spot (the name field, else one line), as the design's sayBad; only a running write holds it. The width is the frame's `md` (560):
 * the closest of the window frame's sizes to the design's 520 (none is 520; never a hand-fixed width).
 */
function NewStyleDialog({ model, types, actions }: { model: NewStyleModel; types: readonly TypeChip[] | null | undefined; actions?: StylesListActions }) {
  const t = useT('products')
  const draft = model.draft
  const [tried, setTried] = useState(false)
  const set = (patch: Partial<typeof draft>) => actions?.onNewDraft?.({ ...draft, ...patch })
  const problem =
    draft.name.trim() === ''
      ? 'newStyle.held.name'
      : !isStyleCode(codeFromName(draft.name))
        ? 'newStyle.held.code'
        : !draft.range.sizeScaleId
          ? model.scales && model.scales.length === 0
            ? 'newStyle.noScales'
            : 'newStyle.held.scale'
          : null
  const create = () => {
    if (model.busy) return
    if (problem) {
      setTried(true)
      return
    }
    actions?.onCreate?.()
  }
  const refused = (path: string) => (model.refused.some((entry) => entry === path || entry.startsWith(`${path}/`)) ? t('newStyle.refused') : undefined)
  const nameProblem = tried && (problem === 'newStyle.held.name' || problem === 'newStyle.held.code') ? t(problem) : undefined
  const chip = (pressed: boolean, label: ReactNode, onClick: () => void, key?: string) => (
    <FilterChip key={key} pressed={pressed} onClick={onClick}>
      {label}
    </FilterChip>
  )
  return (
    <Modal
      open
      onClose={() => actions?.onNewStyle?.(false)}
      icon={Shirt}
      tone="pink"
      title={t('newStyle.title')}
      subtitle={t('newStyle.intro')}
      // owr-s4-17 (BASE owr-b-18): the design's width — prototype js/prod.js:156 `modal paymodal` = 520 px (css/v2.css:852), not the DS md 560
      width={520}
      footer={
        <>
          <Button onClick={() => actions?.onNewStyle?.(false)}>{t('newStyle.cancel')}</Button>
          <Button variant="primary" heldReason={model.busy ? t('held.busy') : null} onClick={create} aria-keyshortcuts="Meta+Enter Control+Enter">
            <Check size={14} aria-hidden /> {t('newStyle.create')}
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
        <Field label={t('newStyle.name')} error={refused('name') ?? nameProblem}>
          <Input value={draft.name} maxLength={60} autoFocus placeholder={t('newStyle.namePlaceholder')} aria-label={t('newStyle.nameAria')} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field label={t('newStyle.type')}>
          <span className="fw-stl-chips fw-st-winchips" role="group" aria-label={t('newStyle.type')}>
            {/* owr-s4-f1 (finish row 1): the factory's own product types; the API's kinds only while it has none. */}
            {types && types.length > 0
              ? types.map((type) => chip(draft.productTypeProfileId === type.id, type.name, () => set({ productTypeProfileId: type.id, productType: type.productType, ppe: settlePpe(draft.ppe, type.productType) }), type.id))
              : KIND_CHIPS.map((type) => chip(draft.productTypeProfileId === null && draft.productType === type, t(`productType.${type}`), () => set({ productTypeProfileId: null, productType: type, ppe: settlePpe(draft.ppe, type) }), type))}
          </span>
        </Field>
        {model.brands && (
          <Field label={t('newStyle.whoFor')}>
            <span className="fw-stl-chips fw-st-winchips" role="group" aria-label={t('newStyle.whoFor')}>
              {chip(draft.brandPartyId === null, t('family.ourRange'), () => set({ brandPartyId: null }))}
              {model.brands.map((brand) => chip(draft.brandPartyId === brand.id, brand.tradeName ?? brand.legalName, () => set({ brandPartyId: brand.id }), brand.id))}
            </span>
          </Field>
        )}
        {tried && problem && !nameProblem && <Banner tone="warning" title={t(problem)} />}
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
      </div>
    </Modal>
  )
}
