'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChartColumn, Check, CircleAlert, CircleX, Clock, Download, Layers3, List, MoreHorizontal, Search, ShieldAlert, ShoppingBag, Tag as TagIcon, Upload } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, Menu } from '@nexus/ui/components'
import { Button, FilterChip, Input, RadioCard, SegmentedControl, Select, Spinner, Tag, Toggle } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { BomLine, BomLineInput, BomView, FoundMaterial, MaterialView, StyleView } from '../../api'
import type { StyleDialog } from '../../record/record-model'
import { SheetImportDialog } from '../../import/view/SheetImportDialog'
import { decimalInput, decimalText, draftOf, editableRevision, editText, isRoutingIssue, issueWords, mayEditDraftParts, moneyText, nextRevisionNumber, revisionInView, stepLabel } from '../../model'
// ---- owb-pd5 (steps 5.1, 5.2): the Materials tab in the section kit ----
import { AnswerLine, PartFailed, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { bomRefusalOf, ceMarkShown, ceMarksOf, ceRecheckOf, chosenLeatherNamesOf, costsOf, customerSent, isMainLine, leatherChipsHeld, leatherChipsOf, leatherPress, leathersWord, lineFactsOf, longestWaits, mainOf, productLeathersOf, openOrdersNeedOf, orderNeedOf, piecesOf, topLineOf, unitsFor, type LineFacts, type MaterialsTop, type NeedRow } from '../materials-model'
// ---- end owb-pd5
import type { BomViewMode, StyleRecordActions, StyleRecordViewModel } from '../../record/record-model'
// B-W2b-241: the BOM in depth (sections and group rows, the sub-assembly tree, alternates, customer-supplied and option
// lines, THE check, leather grades, fill by size).
import { NO_BOM_DEPTH, ready, type ShowMe } from '../depth/model'
import { CheckCard } from '../depth/view/CheckCard'
import { LockLine } from '../../record/view/LockLine'
import { OrderLinkRows } from '../../record/view/OrderLinkRows' // owr-s5-f5a (row 9): the ONE order row of Where it is used
import { bandPictureOf, openOrderRowsOf } from '../../record/product-model'
import { DepthDialogs } from '../depth/view/DepthDialogs'
import { LeatherGrades } from '../depth/view/LeatherGrades'
import { MaterialTable } from './MaterialTable'
import { NewThing } from '../../../materials/quick/view/NewThing'
import { rich } from '../../cost/now/view/rich' // owr-s4-15b (look W80): the ONE `**…**` rule for a bold word in a sentence
import { SizesGrid } from '../depth/view/SizesGrid'
import { TreeSection } from '../depth/view/TreeSection'
import '../depth/bom-depth.css'
import { isProtective, lacksLeather } from '@nexus/factory-domain/product/sheet/paper'
import { sized } from '../../../../../lib/size'
import { Kbd } from '../../../../../lib/keys/keys'
import { counted, wordFor } from '@nexus/factory-domain/product/units/words'

const VIEWS: BomViewMode[] = ['lines', 'sizes', 'colours', 'tree']

/**
 * SCR-042 Materials (BOM) of the revision in view: the release check of the BOM (each finding with Show me), four views
 * of the same lines — Lines (add with `n`, edit, move with Alt+↑ / Alt+↓, remove), By size (size-dependent lines × the
 * range, decimals typed either way, a missing size said in words, never 0), By colourway (colour-dependent lines × the
 * active colourways, the material's own colours only), Tree (the sub-assemblies) — `v` cycles them; and leather: what
 * each size cuts and needs in hide, with the planned hide yield of the revision. A released revision is frozen: everything
 * is drawn as text.
 * B-W2b-88: each line may name the operation of the routing that uses it (column "Operation", a field of the line): the
 * floor then asks its components at that operation only, and dispatch flags its material per operation.
 * B-W2b-241: THE check (W1's and the structure's findings, B-W2b-223), the Lines view on the shared list frame with the
 * Section column and group rows, Alternates, Customer-supplied and Option (bulk Section… / Group… / Supply…), the line in
 * depth (Enter), By size on the DS SizeColumns with Fill from base by increment, the Tree view (Sub-assemblies, used in),
 * and the leather lines' grade mix and minimum grade per pattern piece.
 */
export function BomTab(props: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  return (
    <WithMessages namespaces={['products-bom-depth', /* owb-pd5: the section kit's words */ 'orders', /* owb-pd-lm7: the lock line's words */ 'products-overview']}>
      <BomTabBody {...props} />
    </WithMessages>
  )
}

function BomTabBody({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const t = useT('products')
  const td = useT('products-bom-depth')
  const revision = revisionInView(style.revisions, model.revisionId)
  // owb-pd5 (step 5.1; S4 settle 6): the BOM's right, or the designer's on a DRAFT.
  const mayEdit = mayEditDraftParts(model.can)
  const editable = editableRevision(style, revision) && mayEdit
  const heldWhy = !mayEdit ? t('held.noManage') : !editableRevision(style, revision) ? t('bom.held.frozen') : model.busy ? t('held.busy') : null
  // B-W2b-241: the BOM in depth (its own read; design cases without one draw W1's data with "—" in the W2b columns).
  const depth = model.bomDepth ?? { ...NO_BOM_DEPTH, canManage: mayEdit }
  const bomRefused = bomRefusalOf(model.refused)
  const depthActions = actions?.bomDepth
  // W2a Import BOM (importer product.bom): rows go into a style's DRAFT revision, so a frozen one says where to go first.
  const draft = draftOf(style.revisions)
  const importHeld = !mayEdit
    ? t('held.noManage')
    : !model.can.imports
      ? t('bom.import.held.noImports')
      : style.status === 'ARCHIVED'
        ? t('held.archived')
        : !editableRevision(style, revision)
          ? draft
            ? t('bom.import.held.goToDraft', { revision: draft.revision })
            : t('bom.import.held.startFirst', { revision: nextRevisionNumber(style.revisions) })
          : model.busy
            ? t('held.busy')
            : null

  // n adds a line, v cycles the views (00 §3.17) — never while typing or in a dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || model.dialog || depth.dialog) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (event.key === 'n' && editable) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'bomLine', lineId: null })
      } else if (event.key === 'v') {
        event.preventDefault()
        actions?.onBomView?.(VIEWS[(VIEWS.indexOf(model.bomView) + 1) % VIEWS.length]!)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!revision) return <EmptyState title={t('bom.noRevision.title')} description={t('bom.noRevision.body')} />
  if (model.bom.status === 'loading' || model.bom.status === 'idle')
    return (
      <Card padded aria-busy="true">
        <p className="fw-st-hint" role="status">
          <Spinner size={14} /> {t('bom.loading')}
        </p>
      </Card>
    )
  if (model.bom.status === 'error')
    return <Banner tone="danger" title={t('bom.failed')} action={<Button size="sm" onClick={() => actions?.onReload?.()}>{t('common.retry')}</Button>}>{t(model.bom.problem)}</Banner>
  const bom = model.bom.value
  const routing = model.routing.status === 'ready' ? model.routing.value : null
  const bomIssues = bom.issues.filter((issue) => !isRoutingIssue(issue.code))
  const bomWarnings = bom.warnings.filter((issue) => !isRoutingIssue(issue.code))
  const structure = ready(depth.structure)
  // owb-pd5 (steps 5.1, 5.2): the facts of each line (section, who brings it, wait, main), one piece's cost (cost grain only), the CE re-check.
  const facts = lineFactsOf(bom, structure, ready(depth.depth))
  const costs = costsOf(model.cost.status === 'ready' ? model.cost.value : null, model.grains)
  // owr-s4-14b (look SP-7, ONE truth) → owr-s4-15b (look round 3 SP-7 / W80): the head names the product's main material by the ONE rule
  // the release gate counts (the leathers read's `mainMaterial`, factory-domain sheet/paper mainMaterialNamesOf) — only for a protective
  // product, as the design's head (mat.js:47 `prot ? …`).
  const top = topLineOf(facts, costs?.piece ?? null, isProtective(style) ? chosenLeatherNamesOf(model.leathers?.status === 'ready' ? model.leathers.value : null) : null)
  const ce = revision.status === 'DRAFT' ? ceRecheckOf(bom, facts, model.releasedBom?.status === 'ready' ? model.releasedBom.value : null) : null
  // owr-s5-f5 (PRODUCTS row 8; prototype mat.js:47-48): the flag shows while a mark of the re-check is not checked yet (the BOM's
  // `ceChecked`: the newest "It is checked"); its marks are what "It is checked" sends.
  const ceMarks = ce && ceMarkShown(ce, bom.ceChecked) ? ceMarksOf(ce) : null
  // owb-pd-lm15: Each size up only for a product made in sizes (the prototype's `sized`, mat.js:37 `!p.mtm && sizes > 1`). owr-s4-14b
  // (look SP-8): "made to measure" is a product with NO size range (the sheet's rule, factory-domain sheet/paper `madeToMeasure`); a
  // product in sizes that may ALSO be made to measure (mtmAllowed) keeps the column — on a draft as on a released revision.
  const sized = bom.sizes.length > 1
  // owr-s4-14b (look SP-8; prototype prod.js:73 matLock "… A cost can change at any time." for the owner): the person who types a cost on
  // a released revision (the cost grain + the material price right, MaterialTable's `costTyped`) reads that line.
  const costOpen = costs !== null && model.can.materialsCost === true && style.status !== 'ARCHIVED'

  const showMe = (issue: BomView['issues'][number]) => {
    const view: BomViewMode = issue.size ? 'sizes' : issue.colourwayId ? 'colours' : 'lines'
    actions?.onBomView?.(view)
    requestAnimationFrame(() => {
      const selector = issue.size ? `[data-cell="${issue.lineId}:${issue.size}"]` : issue.colourwayId ? `[data-cell="${issue.lineId}:${issue.colourwayId}"]` : `[row-id="${issue.lineId}"]`
      document.querySelector<HTMLElement>(selector)?.focus()
    })
    if (issue.size && issue.lineId) depthActions?.onShowSize?.(issue.lineId, issue.size)
  }
  // B-W2b-241: "Show me" of THE check lands on the cell to fix.
  const showTarget = (target: ShowMe) => {
    switch (target.to) {
      case 'add':
        actions?.onDialog?.({ kind: 'bomLine', lineId: null })
        return
      case 'sizes':
        actions?.onBomView?.('sizes')
        depthActions?.onShowSize?.(target.lineId, target.size)
        return
      case 'colours':
        actions?.onBomView?.('colours')
        requestAnimationFrame(() => document.querySelector<HTMLElement>(target.colourwayId ? `[data-cell="${target.lineId}:${target.colourwayId}"]` : `[row-id="${target.lineId}"]`)?.focus())
        return
      case 'line':
        depthActions?.onDialog?.({ kind: 'line', lineId: target.lineId, part: target.part })
        return
      case 'edit':
        actions?.onDialog?.({ kind: 'bomLine', lineId: target.lineId })
        return
      case 'yield':
        requestAnimationFrame(() => document.getElementById('fw-bmd-yield')?.focus())
        return
      case 'row':
        actions?.onBomView?.('lines')
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[row-id="${target.lineId}"] [col-id="material"]`)?.focus())
        return
    }
  }

  return (
    <div className="fw-pt fw-pd-mat">
      {/* owb-pd5 (step 5.1): the top line — lines, the leather, what the customer sends, the longest wait, one piece's cost (cost grain). */}
      <MaterialsAnswer top={top} currency={costs?.currency ?? null} draft={revision.status === 'DRAFT'} ceMarks={ceMarks} mayCheck={model.can.ceCheck === true} onChecked={actions?.onCeChecked} />
      {/* owb-pd-lm7 (A6, prototype matLock): ONE quiet line for a released revision, and the way to the draft or the next revision.
          owr-s4-14b (look SP-8; prototype prod.js:73): who types a cost reads "… A cost can change at any time." (no start sentence). */}
      <LockLine style={style} model={model} actions={actions} words={costOpen ? 'mat.lockCost' : 'mat.lock'} start={!costOpen} />
      {revision.status === 'DRAFT' && structure ? (
        <CheckCard structure={structure} depth={ready(depth.depth)} bom={bom} routing={routing} onShowMe={showTarget} />
      ) : (
        revision.status === 'DRAFT' &&
        bomIssues.length > 0 && (
          <Card header={t('bom.check.title', { count: bomIssues.length })} description={t('bom.check.intro')}>
            <ul className="fw-st-checklist">
              {bomIssues.map((issue, index) => {
                const words = issueWords(issue, bom, routing)
                return (
                  <li key={`${issue.code}-${index}`} className="fw-st-check is-blocked">
                    <CircleX size={14} aria-hidden />
                    <span>{t(words.key, words.params)}</span>
                    {(issue.lineId || issue.code === 'NO_LINES') && (
                      <Button size="sm" variant="link" onClick={() => (issue.code === 'NO_LINES' ? actions?.onDialog?.({ kind: 'bomLine', lineId: null }) : showMe(issue))}>
                        {t('check.showMe')}
                      </Button>
                    )}
                  </li>
                )
              })}
              {bomWarnings.map((issue, index) => {
                const words = issueWords(issue, bom, routing)
                return (
                  <li key={`w${index}`} className="fw-st-check is-warning">
                    <CircleAlert size={14} aria-hidden />
                    <span>
                      {t(words.key, words.params)} <span className="fw-st-hint">· {t('release.warningPasses')}</span>
                    </span>
                    <span />
                  </li>
                )
              })}
            </ul>
          </Card>
        )
      )}
      {/* owb-pd8b (pd3): the BOM's own refusal the last write met, in the tab's words (the studio's notice points here). */}
      {bomRefused && <Banner tone="danger" title={td(`mat.refusal.${bomRefused}`)} />}
      {depth.notice && (
        <Banner
          tone={depth.notice.tone}
          title={td(depth.notice.key, depth.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => depthActions?.onDismissNotice?.()}>
              {t('common.dismiss')}
            </Button>
          }
        />
      )}
      {(depth.structure.status === 'error' || depth.depth.status === 'error') && model.bomView !== 'tree' && (
        <Banner tone="warning" title={td('depth.failed')} action={<Button size="sm" onClick={() => depthActions?.onRetry?.()}>{t('common.retry')}</Button>} />
      )}

      <div className="fw-pt-pairs">
        {/* owr-s4-f11 (walk W8; design mat.js:49 `prot ? sec('Main material') : ''`): the Main material card only on a protective product */}
        {isProtective(style) ? <MainSection style={style} bom={bom} facts={facts} editable={editable} draft={revision.status === 'DRAFT'} model={model} actions={actions} /> : null}
        <BeforeSection facts={facts} />
      </div>

      <Section
        id="pd-mat-list"
        icon={<List />}
        tone="slate"
        count={bom.lines.length || null}
        title={td('mat.list.titlePlain')}
        // owr-s4-15b (look W80; prototype mat.js:53 the Material list's `sec` has no answer): no extra line under the head ("Every material
        // of one garment in revision n." was words only — the revision in view says itself in the band and in the lock line).
        info={
          <>
            <p>{td('mat.list.info')}</p>
            {/* owb-pd-lm15: the list's keys in its ONE ⓘ. */}
            <ul className="fw-pd-mt-keys">
              <li>
                <Kbd>n</Kbd> {td('keyHint.add')}
              </li>
              <li>
                <Kbd>v</Kbd> {td('keyHint.views')}
              </li>
              <li>
                <Kbd>⌥</Kbd> <Kbd>↑</Kbd> {td('keyHint.move')}
              </li>
            </ul>
          </>
        }
        // owr-s4-15b (look W80): the card-head ⋯ — kept, why: it holds the material list's Export (Excel, CSV, PDF) and Import, an existing
        // feature with no other door on the tab (prototype mat.js:53 draws no ⋯; nothing would be lost only if they moved, so they stay).
        more={
          <Menu
            label={<MoreHorizontal size={16} aria-hidden />}
            align="right"
            triggerProps={{ 'aria-label': td('mat.list.more') }}
            items={[
              ...(['xlsx', 'csv', 'pdf'] as const).map((format) => ({
                id: format,
                label: t(`bom.export.${format}`),
                icon: <Download size={14} aria-hidden />,
                description: model.exporting ? t('bom.export.making') : t(`bom.export.${format}Hint`),
                disabled: !!model.exporting,
                onSelect: () => actions?.onExportBom?.(format),
              })),
              { id: 'import', label: t('bom.import.open'), icon: <Upload size={14} aria-hidden />, disabled: !!importHeld, description: importHeld ?? undefined, onSelect: () => actions?.onImportBom?.() },
            ]}
          />
        }
      >
        {/* owb-pd5 (step 5.1): the material list first; By size, By colourway and Tree stay as more views of the same lines. */}
        <span className="fw-pd-mat-views">
          <Layers3 size={13} aria-hidden />
          <SegmentedControl
            size="sm"
            ariaLabel={t('bom.viewLabel')}
            value={model.bomView}
            onChange={(value) => actions?.onBomView?.(value as BomViewMode)}
            options={VIEWS.map((view) => ({ value: view, label: view === 'tree' ? td('view.tree') : view === 'lines' ? td('mat.list.view') : t(`bom.view.${view}`) }))}
          />
        </span>
        {model.bomView === 'tree' ? (
          <TreeSection model={depth} actions={depthActions} prefix={model.prefix} />
        ) : bom.lines.length === 0 ? (
          <EmptyState
            title={t('bom.empty.title')}
            description={t('bom.empty.body')}
            action={
              <Button size="sm" variant="primary" heldReason={heldWhy} onClick={() => actions?.onDialog?.({ kind: 'bomLine', lineId: null })}>
                {t('bom.addFirst')}
              </Button>
            }
          />
        ) : model.bomView === 'sizes' ? (
          <SizesGrid
            bom={bom}
            editable={editable}
            heldWhy={editable ? null : heldWhy}
            marks={depth.marks}
            offline={depth.offline}
            focus={depth.focus}
            onCell={(lineId, size, value) => (depthActions?.onSizeCell ? depthActions.onSizeCell(lineId, size, value) : actions?.onLineSizes?.(lineId, [{ size, qty: value }]))}
            onFill={(lineId) => depthActions?.onDialog?.({ kind: 'fill', lineId })}
            onFocused={() => depthActions?.onFocused?.()}
          />
        ) : model.bomView === 'colours' ? (
          <ColoursView bom={bom} model={model} editable={editable} actions={actions} />
        ) : (
          // owb-pd-lm15 (A6): ONE table with the fields typed in place and "Add a material" under it (prototype bomt + bomadd).
          <MaterialTable style={style} bom={bom} model={model} depth={depth} depthActions={depthActions} actions={actions} facts={facts} costs={costs} editable={editable} sized={sized} />
        )}
      </Section>

      {/* owb-pd5 (step 5.1): what an order needs (browser arithmetic, nothing saved) beside what the open orders need. */}
      {model.orders ? (
        <div className="fw-pt-pairs">
          <OrderNeedSection bom={bom} facts={facts} costs={costs} />
          <OpenNeedSection bom={bom} facts={facts} model={model} actions={actions} />
        </div>
      ) : (
        <OrderNeedSection bom={bom} facts={facts} costs={costs} />
      )}

      <LeatherCard bom={bom} model={model} editable={editable} actions={actions} />

      {model.bomImport && <SheetImportDialog model={model.bomImport} actions={actions?.bomImport} />}
      {model.dialog?.kind === 'bomLine' && <LineDialog bom={bom} model={model} actions={actions} lineId={model.dialog.lineId} start={model.dialog} />}
      {model.dialog?.kind === 'removeLine' && <RemoveLineDialog bom={bom} model={model} actions={actions} lineId={model.dialog.lineId} />}
      <DepthDialogs bom={bom} model={depth} actions={depthActions} recordActions={actions} materials={model.materials} prefix={model.prefix} styleId={style.id} />
    </div>
  )
}

function ColoursView({ bom, model, editable, actions }: { bom: BomView; model: StyleRecordViewModel; editable: boolean; actions?: StyleRecordActions }) {
  const t = useT('products')
  const lines = bom.lines.filter((line) => line.colourDependent)
  const colourways = bom.colourways.filter((colourway) => colourway.status === 'ACTIVE')
  const needed = useMemo(() => [...new Set(lines.map((line) => line.item.id))].join(','), [lines])
  const load = useRef(actions?.onLoadMaterial)
  load.current = actions?.onLoadMaterial
  useEffect(() => {
    for (const id of needed.split(',')) if (id && !(id in model.materials)) load.current?.(id)
    // The materials of the colour-dependent lines, once each.
  }, [needed])
  if (lines.length === 0) return <EmptyState title={t('bom.colours.empty.title')} description={t('bom.colours.empty.body')} />
  return (
    <div className="fw-st-stack">
      <div className="fw-st-scroll">
        <table className="fw-st-grid" aria-label={t('bom.view.colours')}>
          <thead>
            <tr>
              <th scope="col" className="fw-st-grid-first">
                {t('bom.col.material')}
              </th>
              {colourways.map((colourway) => (
                <th key={colourway.id} scope="col">
                  {colourway.code}
                  <span className="fw-st-hint"> · {colourway.name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const material = model.materials[line.item.id] ?? null
              const choices = material?.colours.filter((colour) => colour.status === 'ACTIVE') ?? []
              return (
                <tr key={line.id}>
                  <th scope="row" className="fw-st-grid-first">
                    <span className="fw-st-cellstack">
                      <b>
                        {line.seq} · {line.item.code}
                      </b>
                      <span className="fw-st-hint">{line.placement ?? line.item.name}</span>
                    </span>
                  </th>
                  {colourways.map((colourway) => {
                    const cell = line.colours.find((entry) => entry.colourwayId === colourway.id)?.itemColour ?? null
                    const key = `${line.id}:${colourway.id}`
                    return (
                      <td key={colourway.id} className={cell ? undefined : 'is-missing'}>
                        {editable && material ? (
                          <Select
                            size="sm"
                            data-cell={key}
                            value={cell?.id ?? ''}
                            aria-label={t('bom.colourCell', { line: `${line.seq} · ${line.item.code}`, colourway: colourway.code })}
                            aria-invalid={!cell || undefined}
                            onChange={(event) => actions?.onLineColours?.(line.id, [{ colourwayId: colourway.id, itemColourId: event.target.value || null }])}
                          >
                            <option value="">{t('bom.colours.choose')}</option>
                            {choices.map((colour) => (
                              <option key={colour.id} value={colour.id}>
                                {colour.code} · {colour.name}
                                {colour.supplierColourCode ? ` (${colour.supplierColourCode})` : ''}
                              </option>
                            ))}
                            {cell && !choices.some((colour) => colour.id === cell.id) && <option value={cell.id}>{cell.code}</option>}
                          </Select>
                        ) : cell ? (
                          <span>
                            {cell.code} · {cell.name}
                          </span>
                        ) : (
                          <span className="fw-st-danger">{editable ? t('bom.colours.loading') : t('bom.colours.none')}</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="fw-st-hint">{t('bom.colours.hint')}</p>
    </div>
  )
}

function LeatherCard({ bom, model, editable, actions }: { bom: BomView; model: StyleRecordViewModel; editable: boolean; actions?: StyleRecordActions }) {
  const t = useT('products')
  const locale = useLocale()
  const leather = bom.lines.filter((line) => line.item.kind === 'LEATHER')
  const read = { yield: editText(bom.revision.plannedHideYieldPct, locale) }
  const form = useTypedForm<typeof read>({
    read,
    of: bom.revision.id,
    named: (_, says) => [t('bom.leather.yield'), says.yield && `${says.yield} %`],
    onSave: (now) => actions?.onHideYield?.(decimalInput(now.yield, 4) ?? null),
  })
  const yieldText = form.draft?.yield ?? read.yield
  const needed = leather.map((line) => line.item.id).join(',')
  const load = useRef(actions?.onLoadMaterial)
  load.current = actions?.onLoadMaterial
  useEffect(() => {
    for (const id of needed.split(',')) if (id && !(id in model.materials)) load.current?.(id)
  }, [needed])
  if (leather.length === 0) return null
  const base = bom.style.baseSize
  const typed = decimalInput(yieldText, 4)
  const yieldHeld = typed === undefined || (typed !== null && (Number(typed) <= 0 || Number(typed) > 100)) ? t('bom.leather.yieldRange') : model.busy ? t('held.busy') : typed === (bom.revision.plannedHideYieldPct === null ? null : decimalInput(bom.revision.plannedHideYieldPct, 4)) ? t('sku.gtinSame') : null
  return (
    <Card header={t('bom.leather.title')} description={t('bom.leather.intro')}>
      <div className="fw-st-stack">
        {leather.map((line) => {
          const material: MaterialView | null = model.materials[line.item.id] ?? null
          const atBase = line.bySize.find((entry) => entry.size === base)
          const perHide = material?.purchaseUom === 'HIDE' ? Number(material.units.purchase.factor) : null
          const gross = atBase?.base ? Number(atBase.base) : null
          return (
            <div key={line.id} className="fw-st-stack">
              <p className="fw-st-h3">
                {line.seq} · {line.item.code} — {line.item.name}
              </p>
              {atBase?.qty && atBase.gross ? (
                <p>{t('bom.leather.sentence', { size: base ?? '—', net: decimalText(atBase.qty, locale, 2), gross: decimalText(atBase.gross, locale, 2), unit: t(`uom.${line.uom}`), pct: decimalText(line.wastagePct, locale) })}</p>
              ) : (
                <p className="fw-st-hint">{t('bom.leather.noBase')}</p>
              )}
              <KeyValue
                columns={3}
                labelCase="sentence"
                dense
                items={[
                  { label: t('bom.leather.hideArea'), value: perHide ? `${counted(decimalText(String(perHide), locale, 2), t(`uom.${line.item.baseUom}`))}` : t('bom.leather.hideUnknown') },
                  { label: t('bom.leather.perGarment'), value: perHide && gross ? decimalText((gross / perHide).toFixed(3), locale, 3) : '—' },
                  { label: t('bom.leather.per100'), value: perHide && gross ? decimalText(((gross / perHide) * 100).toFixed(1), locale, 1) : '—' },
                ]}
              />
              {/* B-W2b-241: the grade mix and minimum grade per pattern piece cut from this line (B-W2b-95's pieces). */}
              <LeatherGrades pieces={model.pieces} lineId={line.id} filesHref={`${model.prefix}/products/styles/${bom.style.id}?tab=patterns&rev=${bom.revision.id}#pd-pt-more` /* B-TH-261: Files & patterns is Patterns; owr-s4-8: the grades stand in its closed More */} locale={locale} />
            </div>
          )
        })}
        <Field label={t('bom.leather.yield')} hint={t('bom.leather.yieldHint')}>
          {editable ? (
            <span className="fw-st-inline">
              <Input id="fw-bmd-yield" inputMode="decimal" value={yieldText} onChange={(event) => form.setDraft({ yield: event.target.value })} aria-label={t('bom.leather.yield')} suffix="%" />
              <Button size="sm" heldReason={yieldHeld} onClick={form.save}>
                {t('bom.leather.saveYield')}
              </Button>
            </span>
          ) : (
            <p className="fw-st-static">{bom.revision.plannedHideYieldPct ? `${decimalText(bom.revision.plannedHideYieldPct, locale)} %` : '—'}</p>
          )}
        </Field>
      </div>
    </Card>
  )
}

/** What a line's window reads of a material; of one that was picked without the library only its name, units and colours are known. */
type LineMaterial = Pick<MaterialView, 'id' | 'code' | 'name' | 'kind' | 'baseUom' | 'consumptionUom' | 'purchaseUom' | 'requiresCrViTest' | 'isPpeComponent'> & { readonly colours: readonly Pick<MaterialView['colours'][number], 'id' | 'code' | 'name' | 'status'>[] }
const pickedOf = (found: FoundMaterial | undefined): LineMaterial | null => (found ? { ...found, requiresCrViTest: false, isPpeComponent: false, colours: (found.colours ?? []).map((colour) => ({ ...colour, status: 'ACTIVE' as const })) } : null)

function LineDialog({ bom, model, actions, lineId, start }: { bom: BomView; model: StyleRecordViewModel; actions?: StyleRecordActions; lineId: string | null; start?: Extract<StyleDialog, { kind: 'bomLine' }> }) {
  const t = useT('products')
  const locale = useLocale()
  const current = lineId ? bom.lines.find((line) => line.id === lineId) ?? null : null
  // owb-pd-lm15: a leather picked in Main material starts chosen; a name typed in the list starts the search.
  const [itemId, setItemId] = useState<string | null>(current?.item.id ?? start?.itemId ?? model.lineDraft?.material.id ?? null)
  const material: LineMaterial | null = (itemId ? model.materials[itemId] : null) ?? (model.lineDraft && model.lineDraft.material.id === itemId ? model.lineDraft.material : null) ?? pickedOf(itemId ? model.picked?.[itemId] : undefined)
  // An existing line's material is read when the dialog opens (only leather and colour-dependent lines are read beforehand).
  const loadMaterial = useRef(actions?.onLoadMaterial)
  loadMaterial.current = actions?.onLoadMaterial
  useEffect(() => {
    if (itemId && !(itemId in model.materials) && model.lineDraft?.material.id !== itemId) loadMaterial.current?.(itemId)
  }, [itemId, model.materials, model.lineDraft])
  const [query, setQuery] = useState(start?.query ?? '')
  const typedQuery = useRef(Boolean(start?.query))
  const search = useRef(actions?.onMaterialQuery)
  search.current = actions?.onMaterialQuery
  useEffect(() => {
    if (!typedQuery.current) return
    const timer = setTimeout(() => search.current?.(query), 250)
    return () => clearTimeout(timer)
  }, [query])
  const [placement, setPlacement] = useState(current?.placement ?? '')
  const [uom, setUom] = useState<BomLine['uom'] | ''>(current?.uom ?? '')
  const [qty, setQty] = useState(current ? editText(current.qty, locale) : '')
  const [wastage, setWastage] = useState(current ? editText(current.wastagePct, locale) : '0')
  const [sizeDependent, setSizeDependent] = useState(current?.sizeDependent ?? false)
  const [colourDependent, setColourDependent] = useState(current?.colourDependent ?? false)
  const [itemColourId, setItemColourId] = useState<string | null>(current?.itemColour?.id ?? null)
  const [colourwayId, setColourwayId] = useState<string | null>(current?.colourway?.id ?? null)
  const [routingSeq, setRoutingSeq] = useState<number | null>(current?.routingStep?.seq ?? null)
  const steps = model.routing.status === 'ready' ? model.routing.value.steps : null
  const [note, setNote] = useState(current?.note ?? '')
  useEffect(() => {
    if (material && !uom) setUom(material.consumptionUom)
  }, [material, uom])

  const qtyValue = decimalInput(qty, 4)
  const wastageValue = decimalInput(wastage, 4)
  const held = !material
    ? t('bom.line.held.material')
    : !sizeDependent && (qtyValue === undefined || qtyValue === null || Number(qtyValue) <= 0)
      ? t('bom.line.held.qty')
      : wastageValue === undefined || wastageValue === null || Number(wastageValue) > 60
        ? t('bom.line.held.wastage')
        : model.busy
          ? t('held.busy')
          : null
  const run = () => {
    if (held || !material) return
    const input: BomLineInput = {
      placement: placement.trim() || null,
      uom: uom || material.consumptionUom,
      ...(sizeDependent ? {} : { qty: qtyValue ?? undefined }),
      wastagePct: wastageValue ?? '0',
      sizeDependent,
      colourDependent,
      itemColourId: colourDependent ? null : itemColourId,
      colourwayId,
      note: note.trim() || null,
      routingSeq,
    }
    const done = current ? actions?.onEditLine?.(current.id, input) : actions?.onAddLine?.({ ...input, itemId: material.id, ...(start?.main ? { isMain: true } : {}) })
    void done?.then((ok) => ok && actions?.onDialog?.(null))
  }
  const results = model.materialSearch.results
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      size="lg"
      title={current ? t('bom.line.editTitle', { line: current.seq, code: current.item.code }) : t('bom.line.addTitle')}
      footer={
        <>
          <Button onClick={() => actions?.onDialog?.(null)}>{t('common.back')}</Button>
          <Button variant="primary" heldReason={held} onClick={run} aria-keyshortcuts="Meta+Enter Control+Enter">
            {current ? t('bom.line.save') : t('bom.line.add')}
          </Button>
        </>
      }
    >
      <div
        className="fw-st-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            run()
          }
        }}
      >
        {!material ? (
          itemId ? (
            <p className="fw-st-hint" role="status">
              <Spinner size={14} /> {t('bom.line.loadingMaterial')}
            </p>
          ) : (
            <>
              <Field label={t('bom.line.material')} hint={t('bom.line.materialHint')}>
                <Input
                  type="search"
                  autoFocus
                  leadingIcon={<Search size={13} aria-hidden />}
                  value={query}
                  placeholder={t('bom.line.materialPlaceholder')}
                  onChange={(event) => {
                    typedQuery.current = true
                    setQuery(event.target.value)
                  }}
                />
              </Field>
              {model.materialSearch.problem ? (
                <Banner tone="danger" title={t(model.materialSearch.problem)} />
              ) : (
                <fieldset className="fw-st-choices">
                  <legend className="fw-st-legend" aria-live="polite">
                    {results === null ? (typedQuery.current ? t('bom.line.searching') : t('bom.line.typeToSearch')) : results.length === 0 ? t('bom.line.noneFound') : t('bom.line.found', { count: results.length })}
                  </legend>
                  {(results ?? []).map((row) => (
                    <RadioCard
                      key={row.id}
                      variant="row"
                      name="fw-st-material"
                      value={row.id}
                      checked={false}
                      onChange={() => {
                        setItemId(row.id)
                        actions?.onLoadMaterial?.(row.id)
                      }}
                      title={`${row.code} · ${row.name}`}
                      description={[t(`kind.${row.kind}`), t(`uom.${row.consumptionUom}`), row.defaultSupplier?.name, row.colourCount > 0 ? t('bom.line.colours', { count: row.colourCount }) : null].filter(Boolean).join(' · ')}
                    />
                  ))}
                  {results !== null && results.length === 0 && query.trim() !== '' && actions?.onNewMaterial ? (
                    <NewThing
                      key={query.trim()}
                      start={query}
                      may={model.can.materialsManage === true}
                      facts={model.leatherFacts ?? null}
                      onLeather={actions.onLeatherFacts}
                      onMake={async (thing) => {
                        const made = await actions.onNewMaterial!(thing)
                        if ('problem' in made) return made.problem
                        setItemId(made.id)
                        actions.onLoadMaterial?.(made.id)
                        return null
                      }}
                    />
                  ) : null}
                </fieldset>
              )}
            </>
          )
        ) : (
          <>
            <div className="fw-st-chosen">
              <span className="fw-st-cellstack">
                <b>
                  {material.code} · {material.name}
                </b>
                <span className="fw-st-hint">
                  {t(`kind.${material.kind}`)} · {t('bom.line.baseUnit', { unit: t(`uom.${material.baseUom}`) })}
                  {material.requiresCrViTest ? ` · ${t('bom.line.crVi')}` : ''}
                  {material.isPpeComponent ? ` · ${t('bom.line.ppeComponent')}` : ''}
                </span>
              </span>
              {!current && (
                <Button size="sm" variant="quiet" onClick={() => setItemId(null)}>
                  {t('bom.line.change')}
                </Button>
              )}
            </div>
            <div className="fw-st-form-grid">
              <Field label={t('bom.col.placement')} hint={t('bom.line.placementHint')}>
                <Input value={placement} maxLength={120} onChange={(event) => setPlacement(event.target.value)} />
              </Field>
              <Field label={t('bom.line.unit')}>
                <Select value={uom || material.consumptionUom} onChange={(event) => setUom(event.target.value as BomLine['uom'])}>
                  {unitsFor(material).map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`uom.${unit}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('bom.line.sizeDependent')} hint={t('bom.line.sizeDependentHint')}>
                <span className="fw-st-inline">
                  <Toggle checked={sizeDependent} onChange={setSizeDependent} aria-label={t('bom.line.sizeDependent')} />
                  {t(sizeDependent ? 'common.yes' : 'common.no')}
                </span>
              </Field>
              {!sizeDependent && (
                <Field label={t('bom.line.qty')} required hint={t('bom.line.qtyHint')}>
                  <Input inputMode="decimal" value={qty} onChange={(event) => setQty(event.target.value)} />
                </Field>
              )}
              <Field label={t('bom.col.wastage')} hint={t(material.kind === 'LEATHER' ? 'bom.line.wastageLeather' : 'bom.line.wastageHint')}>
                <Input inputMode="decimal" value={wastage} onChange={(event) => setWastage(event.target.value)} suffix="%" />
              </Field>
              <Field label={t('bom.line.colourDependent')} hint={t('bom.line.colourDependentHint')}>
                <span className="fw-st-inline">
                  <Toggle checked={colourDependent} onChange={setColourDependent} aria-label={t('bom.line.colourDependent')} />
                  {t(colourDependent ? 'common.yes' : 'common.no')}
                </span>
              </Field>
              {!colourDependent && (
                <Field label={t('bom.line.oneColour')} hint={t('bom.line.oneColourHint')}>
                  <Select value={itemColourId ?? ''} onChange={(event) => setItemColourId(event.target.value || null)}>
                    <option value="">{t('bom.line.noColour')}</option>
                    {material.colours
                      .filter((colour) => colour.status === 'ACTIVE')
                      .map((colour) => (
                        <option key={colour.id} value={colour.id}>
                          {colour.code} · {colour.name}
                        </option>
                      ))}
                  </Select>
                </Field>
              )}
              <Field label={t('bom.line.onlyIn')} hint={t('bom.line.onlyInHint')}>
                <Select value={colourwayId ?? ''} onChange={(event) => setColourwayId(event.target.value || null)}>
                  <option value="">{t('bom.line.everyColourway')}</option>
                  {bom.colourways
                    .filter((colourway) => colourway.status === 'ACTIVE')
                    .map((colourway) => (
                      <option key={colourway.id} value={colourway.id}>
                        {colourway.code} · {colourway.name}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
            <Field label={t('bom.line.operation')} hint={steps === null ? t('bom.line.operationLoading') : steps.length === 0 ? t('bom.line.operationNoRouting') : t('bom.line.operationHint')}>
              <Select value={routingSeq === null ? '' : String(routingSeq)} onChange={(event) => setRoutingSeq(event.target.value === '' ? null : Number(event.target.value))}>
                <option value="">{t('bom.line.noOperation')}</option>
                {(steps ?? []).map((step) => (
                  <option key={step.id} value={String(step.seq)}>
                    {stepLabel(step)} {step.name}
                  </option>
                ))}
                {current?.routingStep && !(steps ?? []).some((step) => step.seq === current.routingStep!.seq) && <option value={String(current.routingStep.seq)}>{stepLabel(current.routingStep)}</option>}
              </Select>
            </Field>
            <Field label={t('bom.line.note')}>
              <Textarea value={note} rows={2} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
            </Field>
            {sizeDependent && <p className="fw-st-hint">{t('bom.line.sizesAfter')}</p>}
            {colourDependent && <p className="fw-st-hint">{t('bom.line.coloursAfter')}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}

function RemoveLineDialog({ bom, model, actions, lineId }: { bom: BomView; model: StyleRecordViewModel; actions?: StyleRecordActions; lineId: string }) {
  const t = useT('products')
  const td = useT('products-bom-depth')
  const line = bom.lines.find((entry) => entry.id === lineId)
  // owb-pd5 (step 5.1): the main material cannot be taken out (pd3 MAIN_REQUIRED says the same).
  const mainHeld = line && isMainLine(line) ? td('mat.main.held') : null
  const run = () => void actions?.onRemoveLine?.(lineId).then((ok) => ok && actions?.onDialog?.(null))
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      size="sm"
      title={t('bom.removeTitle', { line: line?.seq ?? '', code: line?.item.code ?? '' })}
      footer={
        <>
          <Button onClick={() => actions?.onDialog?.(null)}>{t('common.back')}</Button>
          <Button variant="danger" heldReason={mainHeld ?? (model.busy ? t('held.busy') : null)} onClick={run}>
            {t('bom.remove')}
          </Button>
        </>
      }
    >
      <p>{t('bom.removeBody', { revision: bom.revision.revision })}</p>
    </Modal>
  )
}

// ---- owb-pd5 (steps 5.1, 5.2; design § 5zc, prototype mat.js prodMaterialsTab) — the Materials tab's sections ---------------------

/** The top line: how many lines, the leather, what the customer sends, the longest wait and (cost grain) one piece's material cost. */
function MaterialsAnswer({ top, currency, draft, ceMarks, mayCheck, onChecked }: { top: MaterialsTop; currency: string | null; draft: boolean; ceMarks: readonly string[] | null; mayCheck: boolean; onChecked?: (marks: readonly string[]) => Promise<boolean> }) {
  const td = useT('products-bom-depth')
  const locale = useLocale()
  const [checking, setChecking] = useState(false)
  // owb-pd-lm7 + lm15 (A6, prototype matHead): "6 material lines · Cowhide · 1 line from the customer · longest wait 21 days · materials
  // € 124 a piece." — the count, the days and the amount bold. owr-s4-14b (look SP-7; prototype mat.js:47): the product's leathers
  // ("Kangaroo or Cowhide"), the ones Main material presses; none on a draft → "the leather is not chosen yet" in bold, as the design —
  // the same fact as the card's "No leather is chosen yet" (a released revision says nothing of it, as its card).
  // owr-s5-f5 (PRODUCTS row 8; prototype mat.js:47-48): a CE mark not checked yet turns the line yellow and ends it with the flag
  // "CE: check the certificate again" and — for who may (prodCeOk: the owner; here compliance.certificates.manage) — "It is checked".
  // (Was owb-pd5 5.2's own section with a link to the Compliance tab, which the tab strip opens too.)
  const doors = ceMarks ? (
    <>
      <Tag tone="warning" className="fw-pd-things">
        <ShieldAlert size={13} aria-hidden /> {td('mat.ce.title')}
      </Tag>
      {mayCheck ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={checking}
          onClick={() => {
            if (!onChecked) return
            setChecking(true)
            void onChecked(ceMarks).finally(() => setChecking(false))
          }}
        >
          <Check size={14} aria-hidden /> {td('mat.ce.checked')}
        </Button>
      ) : null}
    </>
  ) : undefined
  return (
    <AnswerLine icon={<Layers3 size={16} />} tone={ceMarks ? 'yellow' : 'blue'} doors={doors}>
      <b>{td('mat.top.lines', { count: top.lines })}</b>
      {top.leathers === null ? (
        ''
      ) : top.leathers.length > 0 ? (
        ` · ${leathersWord(top.leathers, locale)}`
      ) : draft ? (
        <>
          {' · '}
          <b>{td('mat.top.noLeather')}</b>
        </>
      ) : (
        ''
      )}
      {top.customerLines > 0 ? ` · ${td('mat.top.customer', { count: top.customerLines })}` : ''}
      {top.longestWait !== null ? (
        <>
          {' · '}
          {td('mat.top.waitLead')} <b>{td('mat.before.days', { count: top.longestWait })}</b>
        </>
      ) : null}
      {top.cost !== null && currency ? (
        <>
          {' · '}
          {td('mat.top.costLead')} <b>{moneyText(top.cost, currency, locale)}</b> {td('mat.top.costTail')}
        </>
      ) : null}
      .
    </AnswerLine>
  )
}


/**
 * Main material: the line the customer's leather choice hangs on — it cannot be taken out (pd3 `isMain`). owb-pd-lm15 (A6, prototype
 * "Main material"): the leathers of the materials library as chips, the main line's leather pressed. On a draft a chip makes that
 * leather the main material (a line that has it is marked; a main leather line takes it instead; else the add window, marked main).
 */
function MainSection({ style, bom, facts, editable, draft, model, actions }: { style: StyleView; bom: BomView; facts: readonly LineFacts[]; editable: boolean; draft: boolean; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const td = useT('products-bom-depth')
  const t = useT('products')
  const locale = useLocale()
  const main = mainOf(facts)
  const read = model.leathers
  const view = read?.status === 'ready' ? read.value : null
  const mainIsLeather = main?.kind === 'LEATHER'
  const mainLine = main ? (bom.lines.find((line) => line.id === main.id) ?? null) : null
  // owr-s4-6 (C9; prototype mat.js:49): the leathers the product can be made in — SEVERAL pressed. owr-s4-14b (look SP-7; prototype
  // mat.js:49 `tog`: solid and pressable for who edits the draft): the read's own "why not" holds the chips only when a press writes the
  // product's leathers (a main leather line); without one a press is today's BOM pick, so the owner's chips on a draft are never faded.
  const heldBy = leatherChipsHeld({ editable, busy: model.busy, mainIsLeather, readHeld: view?.held ? view.held[locale] : null })
  const held = heldBy === 'frozen' ? td('mat.main.chipHeld') : heldBy === 'read' ? view!.held![locale] : heldBy === 'busy' ? t('held.busy') : null
  const pressed = view ? productLeathersOf(view, bom.lines) : []
  const chips = view ? leatherChipsOf(view) : []
  const press = (itemId: string) => {
    if (held || !view) return
    const plan = leatherPress(view, bom.lines, itemId)
    if (plan.kind === 'set') void actions?.onLeathers?.(plan.itemIds)
    else if (plan.kind === 'bom') {
      if (plan.pick.kind === 'mark') void actions?.onEditLine?.(plan.pick.lineId, { isMain: true })
      else if (plan.pick.kind === 'swap') void actions?.onEditLine?.(plan.pick.lineId, { itemId })
      else if (plan.pick.kind === 'add') actions?.onDialog?.({ kind: 'bomLine', lineId: null, itemId, main: true })
    }
  }
  // owr-s4-14b (look SP-7; prototype mat.js:49): "No leather is chosen yet: the product cannot be released." only on a DRAFT — a released
  // revision draws its chosen leathers pressed (read only, `.fw-pd-chips` keeps a pressed disabled chip clear) and no such line.
  // owr-s4-15b (look round 3 SP-7 a: the band said "Ready for release" while this card said no leather): the card reads the SAME answer as
  // the release gate — factory-domain sheet/paper lacksLeather on the leathers read's `mainMaterial` (ONE rule, the gate's NO_LEATHER).
  const noLeather = draft && view !== null && lacksLeather(style, view.mainMaterial)
  const answer = main && !mainIsLeather ? td('mat.main.answer', { code: main.code, name: main.name }) : noLeather ? td('mat.main.noLeather') : undefined
  return (
    <Section id="pd-mat-main" icon={<Layers3 />} tone="orange" title={td('mat.main.title')} answer={answer} info={<p>{td('mat.main.info')}</p>}>
      {read?.status === 'loading' ? <PartReading rows={1} height={32} /> : null}
      {read?.status === 'error' ? <Quiet>{td('mat.main.leathersFailed')}</Quiet> : null}
      {chips.length > 0 ? (
        // owr-s4-15b (look SP-7 b; prototype mat.js:49 `<div class="mfield"><div class="chips">` + v2.css:854 `.mfield .pchip{height:34px}`):
        // the leather chips 34 px (a phone 44 px), product.css `.fw-pd-mainchips`.
        <span className="fw-pd-chips fw-pd-mainchips" role="group" aria-label={td('mat.main.chips')}>
          {chips.map((chip) => {
            const on = pressed.includes(chip.itemId)
            const isMain = mainIsLeather && mainLine?.item.id === chip.itemId
            return (
              <FilterChip key={chip.itemId} pressed={on} disabled={held !== null} title={held ?? (isMain ? td('mat.main.mainStays') : undefined)} onClick={() => (isMain ? undefined : press(chip.itemId))}>
                {chip.name}
              </FilterChip>
            )
          })}
        </span>
      ) : read?.status === 'ready' ? (
        <Quiet>{main ? td('mat.main.fixed') : editable ? td('mat.main.howTo') : td('mat.main.noneRead')}</Quiet>
      ) : null}
    </Section>
  )
}

/** Before the work starts: the three longest waits (the first decides when to order) and the lines the customer sends. */
function BeforeSection({ facts }: { facts: readonly LineFacts[] }) {
  const td = useT('products-bom-depth')
  const waits = longestWaits(facts)
  const sent = customerSent(facts)
  return (
    // owr-s4-11 (look W80; prototype mat.js:50): "Order first: <material>. It takes n days." — the material's name, as the design.
    // owr-s4-15b (look W80; prototype mat.js:50 `Order first: <b>${esc(slow[0].m)}</b>.`): the name bold — `**{name}**` in the words, drawn
    // by the ONE `**…**` rule (cost/now/view/rich).
    <Section id="pd-mat-before" icon={<Clock />} tone="yellow" title={td('mat.before.title')} answer={waits[0] ? rich(td('mat.before.answer', { name: waits[0].name, count: waits[0].wait ?? 0 })) : td('mat.before.noWaits')} info={<p>{td('mat.before.info')}</p>}>
      {waits.length > 0 ? (
        <ol className="fw-pd-mat-rows">
          {waits.map((line) => (
            <li key={line.id} className="fw-pd-mat-row">
              <Clock size={14} aria-hidden />
              <span className="fw-pd-mat-name">{line.name}</span>
              <b>{td('mat.before.days', { count: line.wait ?? 0 })}</b>
            </li>
          ))}
        </ol>
      ) : null}
      {sent.length > 0 ? (
        <div className="fw-pt-blk">
          <h3 className="fw-pt-h3">{td('mat.before.sentTitle', { count: sent.length })}</h3>
          <ul className="fw-pd-mat-rows">
            {sent.map((line) => (
              <li key={line.id}>
                <span>
                  <b>{line.code}</b> {line.name}
                </span>
                <span className="fw-pt-sub">{line.sentBy ? td('mat.before.sentBy', { customer: line.sentBy }) : td('mat.customer')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  )
}

/**
 * owb-pd-lm15 (A6, prototype kv): each material's need — its name as the label, the need bold with its unit (waste included), the customer's
 * lines said as theirs. owr-s4-20c (look round 4 W80: two needs a row; design mat.js:57, :59 `kv(...)`, v2.css:883 `.kv{grid-template-columns:
 * repeat(auto-fit,minmax(170px,1fr))}` — three a row in the half card at 1440 — and :893 two on a phone): the design's kv grid, the one
 * Product facts and the Tech pack use (`fw-pd-kv`, record/product.css).
 */
function NeedTable({ rows }: { rows: readonly NeedRow[] }) {
  const td = useT('products-bom-depth')
  const t = useT('products')
  const locale = useLocale()
  return (
    <KeyValue
      className="fw-pd-kv"
      items={rows.map((row) => ({
        label: row.name,
        value: (
          <span>
            {row.need === null ? (
              <span className="fw-pd-mt-sub">{td('mat.need.unknown')}</span>
            ) : (
              <>
                <b>{decimalText(row.need, locale, 4)}</b> {wordFor(decimalText(row.need, locale, 4), t(`uom.${row.uom}`))}
              </>
            )}
            {row.sentBy !== null ? <span className="fw-pd-mt-sub"> · {td('mat.need.fromCustomer')}</span> : null}
          </span>
        ),
      }))}
    />
  )
}

/** What an order needs: pieces and a size → the need of each material, waste included. Arithmetic in the browser; nothing is saved. */
function OrderNeedSection({ bom, facts, costs }: { bom: BomView; facts: readonly LineFacts[]; costs: ReturnType<typeof costsOf> }) {
  const td = useT('products-bom-depth')
  const locale = useLocale()
  // owr-s4-15b (look W80; prototype mat.js:32 `needState = (p) => ({ n:1, size:baseOf(p), … })`): it starts at ONE piece in the base size.
  const [piecesText, setPiecesText] = useState('1')
  const [size, setSize] = useState<string>(bom.style.baseSize ?? bom.sizes[0]?.code ?? '')
  const pieces = piecesOf(piecesText)
  const rows = pieces === null ? [] : orderNeedOf(bom, facts, size || null, pieces)
  return (
    // owr-s4-11 (look W80; prototype mat.js:56): no answer sentence — the pieces, the size and the needs say it.
    <Section id="pd-mat-need" icon={<ChartColumn />} tone="emerald" title={td('mat.need.title')} info={<p>{td('mat.need.info')}</p>}>
      <div className="fw-pd-mat-need">
        <Field label={td('mat.need.pieces')} error={pieces === null ? td('mat.need.piecesHeld') : undefined}>
          <Input inputMode="numeric" value={piecesText} onChange={(event) => setPiecesText(event.target.value)} />
        </Field>
        {bom.sizes.length > 0 ? (
          <Field label={td('mat.need.size')}>
            <Select value={size} onChange={(event) => setSize(event.target.value)}>
              {bom.sizes.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.code === bom.style.baseSize ? td('mat.need.baseSize', { size: entry.code }) : sized(entry.code)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
      {rows.length > 0 ? <NeedTable rows={rows} /> : null}
      {/* owb-pd-lm15 (prototype "Materials for n pieces"): the cost grain only, and only at the base size (the cost sheet's own cell). */}
      {costs?.piece && pieces !== null && size === bom.style.baseSize ? (
        <div className="fw-pd-mat-row fw-pd-mt-total">
          <TagIcon size={14} aria-hidden />
          <span className="fw-pd-mat-name">{td('mat.need.costFor', { count: pieces })}</span>
          <b>{moneyText(String(Number(costs.piece) * pieces), costs.currency, locale)}</b>
        </div>
      ) : null}
    </Section>
  )
}

/** Open orders need: the open pieces of the open orders with this product, at the base size (marked: the sizes are not split here). */
function OpenNeedSection({ bom, facts, model, actions }: { bom: BomView; facts: readonly LineFacts[]; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const td = useT('products-bom-depth')
  const part = model.orders
  const pieces = part?.status === 'ready' ? part.value.totals.openPieces : 0
  const orders = part?.status === 'ready' ? part.value.totals.openOrders : 0
  // owr-s4-14b (look W80; prototype mat.js:59 `<b>${plural(pieces, 'piece')}</b> in ${plural(orders, 'open order')}.`): each number its own
  // plural (en + it: "12 pieces in 1 open order."), the pieces bold. A role that sees only the orders it is on (the designer's
  // orders.view.own) reads them as its own — "No open order of yours has this product." — never a "none" its read cannot know (owr-common
  // honest UI).
  const own = model.can.ordersAll === false
  const answer =
    part?.status !== 'ready' ? undefined : pieces > 0 ? (
      <>
        <b>{td('mat.open.pieces', { count: pieces })}</b> {td(own ? 'mat.open.inOrdersOwn' : 'mat.open.inOrders', { count: orders })}
      </>
    ) : (
      td(own ? 'mat.open.noneOwn' : 'mat.open.none')
    )
  return (
    <Section
      id="pd-mat-open"
      icon={<ShoppingBag />}
      tone="orange"
      count={part?.status === 'ready' ? orders || null : null}
      title={td('mat.open.title')}
      answer={answer}
      info={<p>{td('mat.open.info')}</p>}
    >
      {!part || part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <PartFailed part={td('mat.open.title')} problem={part.problem} onRetry={actions?.onRetryOrders} />
      ) : pieces > 0 ? (
        <>
          <NeedTable rows={openOrdersNeedOf(bom, facts, pieces)} />
          {/* owr-s5-f5a (PRODUCTS row 9; prototype mat.js:60 `open.orders.slice(0, 4)` → `office|order|<id>|lines`): under the needs, up
              to four of the open orders the card counts — Where it is used's ONE row (picture, number · subject, life · pieces, → Lines). */}
          <OrderLinkRows
            rows={openOrderRowsOf(part.value.lines, model.prefix, model.ordersOpen === true)}
            pictures={model.orderPictures}
            productPicture={bandPictureOf(model.gallery?.part.status === 'ready' ? model.gallery.part.value : null)}
          />
        </>
      ) : null}
    </Section>
  )
}
