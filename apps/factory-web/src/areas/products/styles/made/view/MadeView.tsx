'use client'

import { Fragment, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Check, ChevronRight, Clock, Ellipsis, FileText, History, Info, Layers, Lock, Package, Plus, Route as RouteIcon, Ruler, ShieldAlert, Undo2, X } from 'lucide-react'
import type { LeathersView } from '@nexus/factory-domain/product/leathers/contracts'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { Banner, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../../lib/department/model'
import { PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { BomLine, BomView, FoundMaterial, RoutingView, StyleView } from '../../api'
import { NewThing } from '../../../materials/quick/view/NewThing'
import type { NewThing as Thing } from '../../../materials/quick/model'
import { onlyMaterial, typedMaterial, unitsFor } from '../../bom/materials-model'
import type { PatternFileView } from '../../record/files-w2b/api'
import type { Part } from '../../record/record-model'
import type { RouteTemplate } from '../../routing/builder/api'
import type { Look, WaitingOrder, WhoGetsIt } from '../api'
import { amountOf, byColourOf, FIRST_ROWS, MADE_NS, orderCount, PRODUCT_COLOUR, takesIt, usualColour, usualRoute, type Draft, type MaterialColour, type NewMaterial, type ProductColour, type Ticks, type Tile, type Words } from '../model'
import '../made.css'

export interface MadeModel {
  readonly style: { readonly id: string; readonly name: string; readonly archived: boolean }
  readonly revision: StyleView['revisions'][number] | null
  readonly prefix: string
  readonly bom: Part<BomView>
  readonly routing: Part<RoutingView>
  /** The route with what was changed on it; null: not read, or work of it is done outside. */
  readonly route: readonly Tile[] | null
  readonly draft: Draft
  readonly changes: readonly Words[]
  readonly wrong: readonly string[]
  readonly who: WhoGetsIt | null
  /** What the press would do with these changes; null: nothing to save, or it is being read. */
  readonly look: Look | null
  /** The number of the version in use; null: none. */
  readonly inUse: number | null
  readonly ticks: Ticks
  /** It came with the press: read it, then press again. */
  readonly lookFirst: boolean
  readonly departments: readonly Department[]
  /** The ready routes; null: not asked yet. */
  readonly templates: readonly RouteTemplate[] | null
  readonly found: readonly FoundMaterial[] | null
  /** false: this person adds no material to the library. */
  readonly makesMaterials?: boolean
  /** The colours of the material picked in "Add a material"; null: none is picked, or they are being read. */
  readonly colours: { readonly itemId: string; readonly colours: readonly MaterialColour[] } | null
  /** The colours of the product itself. */
  readonly product: readonly ProductColour[]
  /** The picks of a new leather; null: not asked yet. */
  readonly leatherFacts?: LeatherFacts | null
  readonly selected: string | null
  readonly patterns: readonly PatternFileView[] | null
  readonly busy: boolean
  readonly stops: readonly string[]
  /** The leathers a customer can pick and this list does not follow, with what is cut then. `library`: they stand in this group of the library, for many products. */
  readonly leathers: { readonly rows: LeathersView['notInList']; readonly library: string | null }
  readonly amount: (value: string, uom: BomLine['uom']) => string
}

export interface MadeActions {
  readonly onRetry: () => void
  readonly onSelect: (key: string | null) => void
  readonly onMove: (key: string, by: -1 | 1) => void
  readonly onPlace: (key: string, to: number) => void
  readonly onTakeOut: (key: string) => void
  readonly onAddDepartment: (departmentId: string) => void
  /** The usual route: every department from Pattern to Packing. */
  readonly onUsual: () => void
  readonly onMinutes: (key: string, typed: string) => void
  readonly onTemplates: () => void
  readonly onTemplate: (id: string) => void
  readonly onAmount: (lineId: string, typed: string) => void
  readonly onSizeAmount: (lineId: string, size: string, typed: string) => void
  readonly onOut: (lineId: string, out: boolean) => void
  readonly onFind: (query: string) => void
  readonly onAdd: (row: Omit<NewMaterial, 'key'>) => void
  readonly onDropNew: (key: string) => void
  /** A material is picked: its colours are read. */
  readonly onPicked: (itemId: string) => void
  /** A new leather is said: what the library's leathers are is read. */
  readonly onLeather?: () => void
  /** Makes a material that the library does not have, in the product's colours. */
  readonly onNewMaterial: (thing: Thing) => Promise<{ readonly code: string; readonly name: string } | { readonly problem: string }>
  /** A row without a colour: what it can take is read, the usual answer stands. */
  readonly onColourOf: (line: BomLine) => void
  readonly onRowColour: (lineId: string, pick: string | null) => void
  /** Another material on this row; null: the old one again. */
  readonly onSwap: (line: BomLine, material: { readonly id: string; readonly name: string } | null) => void
  readonly onSwapColour: (lineId: string, colourId: string | null) => void
  readonly onTick: (orderId: string, on: boolean) => void
  /** An order on an older version takes the one in use. */
  readonly onTake: (order: { readonly id: string; readonly number: string }) => void
  readonly onUndoAll: () => void
  readonly onSave: () => void
  readonly onKeep: () => void
  readonly onAgain: () => void
}

const partHref = (model: MadeModel, part: string): string => `${model.prefix}/products/styles/${encodeURIComponent(model.style.id)}?tab=${part}${model.revision ? `&rev=${encodeURIComponent(model.revision.id)}` : ''}`

/** "How it is made": the route on top, the materials under it, and beside them the patterns and who gets the change. Draws one model, asks nothing itself. */
export function MadeView({ model, actions }: { model: MadeModel; actions: MadeActions }) {
  const t = useT(MADE_NS)
  const { revision, who } = model
  if (!revision) return <Quiet>{t('none')}</Quiet>
  const old = revision.status === 'OBSOLETE'
  const may = { route: !old && !model.style.archived && who?.may.route === true, materials: !old && !model.style.archived && who?.may.materials === true, use: who?.may.use === true }
  return (
    <div className="fw-pt fw-made">
      {old && (
        <Banner
          tone="info"
          title={t('old.title', { version: revision.revision })}
          action={
            who?.may.use && who.may.materials && !model.style.archived ? (
              <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={actions.onAgain}>
                <Undo2 size={14} aria-hidden /> {t('again')}
              </Button>
            ) : undefined
          }
        >
          {t('old.body')}
        </Banner>
      )}
      <div className="fw-made-cols">
        <div className="fw-made-main">
          <RouteSection model={model} actions={actions} may={may.route} />
          <MaterialsSection model={model} actions={actions} may={may.materials} />
        </div>
        <div className="fw-made-side">
          <PatternsSection model={model} />
          <WhoSection model={model} actions={actions} />
        </div>
      </div>
      <SaveBar model={model} actions={actions} may={may} />
      <nav className="fw-made-more" aria-label={t('more.label')}>
        {(['routing', 'bom', 'patterns'] as const).map((part) => (
          <Link key={part} href={partHref(model, part)} className="fw-made-more-row">
            <span>
              <b>{t(`more.${part}.title`)}</b>
              <small>{t(`more.${part}.body`)}</small>
            </span>
            <ChevronRight size={16} aria-hidden />
          </Link>
        ))}
      </nav>
    </div>
  )
}

function NotRead({ onRetry }: { onRetry: () => void }) {
  const t = useT(MADE_NS)
  return (
    <Banner
      tone="danger"
      title={t('failedRead')}
      action={
        <Button size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      }
    />
  )
}

// ---- the route -----------------------------------------------------------------------------------------------------------

function RouteSection({ model, actions, may }: { model: MadeModel; actions: MadeActions; may: boolean }) {
  const t = useT(MADE_NS)
  const locale = useLocale()
  const { route, routing, departments, selected, draft } = model
  const dragged = useRef<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const edit = may && route !== null
  const deptOf = (id: string) => departments.find((one) => one.id === id) ?? null
  const chosen = edit ? (route.find((tile) => tile.key === selected) ?? null) : null
  const open = departments.filter((one) => one.id && !one.closed)
  const ready: MenuItemDef[] = (model.templates ?? []).map((one) => ({ id: one.id, label: one.name, description: one.steps.map((step) => deptOf(step.departmentId)?.shortName ?? '').join(' → '), onSelect: () => actions.onTemplate(one.id) }))
  const usual: MenuItemDef[] = usualRoute(departments).length > 1 ? [{ id: 'usual', label: t('route.usual'), description: usualRoute(departments).map((step) => deptOf(step.departmentId)?.shortName ?? '').join(' → '), onSelect: actions.onUsual }] : []
  const buttons = edit
    ? [
        <span key="ready" onPointerDown={actions.onTemplates} onFocus={actions.onTemplates}>
          <Menu align="right" label={t('route.ready')} triggerProps={{ className: 'nds-btn sm' }} items={[...usual, ...(ready.length > 0 ? ready : model.templates && usual.length > 0 ? [] : [{ id: 'none', label: model.templates ? t('route.noReady') : t('reading'), disabled: true }])]} />
        </span>,
      ]
    : []

  const drop = (event: DragEvent, to: number) => {
    event.preventDefault()
    if (dragged.current) actions.onPlace(dragged.current, to)
    dragged.current = null
    setOver(null)
  }
  const onKey = (event: KeyboardEvent, key: string) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      actions.onSelect(key)
      actions.onMove(key, event.key === 'ArrowLeft' ? -1 : 1)
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      actions.onTakeOut(key)
    }
  }

  return (
    <Section id="md-route" icon={<RouteIcon />} tone="cyan" title={t('route.title')} count={route?.length ?? null} buttons={buttons} info={edit ? <p>{t('route.keys')}</p> : undefined}>
      {routing.status === 'error' ? (
        <NotRead onRetry={actions.onRetry} />
      ) : routing.status !== 'ready' ? (
        <PartReading rows={1} height={84} />
      ) : !route ? (
        <Quiet>
          {t('route.outside')} <Link href={partHref(model, 'routing')}>{t('more.routing.title')}</Link>
        </Quiet>
      ) : (
        <>
          {route.length === 0 && <Quiet>{t(edit ? 'route.emptyEdit' : 'route.empty')}</Quiet>}
          <ol className="fw-made-route" aria-label={t('route.title')}>
            {route.map((tile, index) => {
              const dept = deptOf(tile.departmentId)
              const name = dept?.shortName ?? '…'
              const face = <DepartmentFace dept={dept} name={name} />
              return (
                <Fragment key={tile.key}>
                  <li
                    className={`fw-made-tile ${departmentToneClass(dept?.tone ?? 'slate')}`}
                    data-on={selected === tile.key || undefined}
                    data-new={tile.stepId === null || undefined}
                    data-over={over === tile.key || undefined}
                    draggable={edit}
                    onDragStart={(event) => {
                      // Marking the figure in the field moves no department.
                      if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) return event.preventDefault()
                      dragged.current = tile.key
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', name)
                    }}
                    onDragEnd={() => {
                      dragged.current = null
                      setOver(null)
                    }}
                    onDragOver={(event) => {
                      if (!dragged.current) return
                      event.preventDefault()
                      setOver(tile.key)
                    }}
                    onDrop={(event) => drop(event, index)}
                  >
                    {edit ? (
                      <button type="button" className="fw-made-tile-face" aria-pressed={selected === tile.key} aria-label={t('route.tile', { name, place: index + 1, count: route.length })} onClick={() => actions.onSelect(selected === tile.key ? null : tile.key)} onKeyDown={(event) => onKey(event, tile.key)}>
                        {face}
                      </button>
                    ) : (
                      <span className="fw-made-tile-face">{face}</span>
                    )}
                    {edit ? (
                      <label className="fw-made-tile-min">
                        <Input
                          size="sm"
                          inputMode="decimal"
                          maxLength={8}
                          value={draft.minutes[tile.key] ?? (locale === 'it' ? (tile.minutes ?? '').replace('.', ',') : (tile.minutes ?? ''))}
                          aria-label={t('route.minutesOf', { name })}
                          aria-invalid={model.wrong.includes(tile.key) || undefined}
                          onChange={(event) => actions.onMinutes(tile.key, event.target.value)}
                        />
                        <span aria-hidden>{t('route.minUnit')}</span>
                      </label>
                    ) : null}
                    {edit && (
                      <button type="button" className="fw-made-tile-x" aria-label={t('route.takeOutOne', { name })} title={t('route.takeOut')} onClick={() => actions.onTakeOut(tile.key)}>
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </li>
                  {index < route.length - 1 && (
                    <li className="fw-made-then" aria-hidden="true">
                      <ChevronRight size={14} />
                    </li>
                  )}
                </Fragment>
              )
            })}
            {edit && (
              <li className="fw-made-addtile">
                <Menu
                  align="right"
                  label={
                    <>
                      <Plus size={16} aria-hidden /> {t('route.add')}
                    </>
                  }
                  triggerProps={{ className: 'fw-made-add', 'aria-label': t('route.addLabel') }}
                  items={open.map((dept) => ({ id: dept.id!, label: dept.name, onSelect: () => actions.onAddDepartment(dept.id!) }))}
                />
              </li>
            )}
          </ol>
          {chosen && (
            <div className="fw-made-chosen" role="group" aria-label={deptOf(chosen.departmentId)?.name ?? ''}>
              <b>{deptOf(chosen.departmentId)?.name}</b>
              <Button size="sm" heldReason={route[0]!.key === chosen.key ? t('route.isFirst') : null} onClick={() => actions.onMove(chosen.key, -1)}>
                <ArrowLeft size={14} aria-hidden /> {t('route.earlier')}
              </Button>
              <Button size="sm" heldReason={route.at(-1)!.key === chosen.key ? t('route.isLast') : null} onClick={() => actions.onMove(chosen.key, 1)}>
                {t('route.later')} <ArrowRight size={14} aria-hidden />
              </Button>
              <Button size="sm" variant="quiet" onClick={() => actions.onTakeOut(chosen.key)}>
                <X size={14} aria-hidden /> {t('route.takeOut')}
              </Button>
            </div>
          )}
          {edit && route.length > 0 && <p className="fw-made-hint">{t('route.hint')}</p>}
        </>
      )}
    </Section>
  )
}

/** A department as a tile says it: its sign and its short name, in its tone. */
export function DepartmentFace({ dept, name }: { dept: Department | null; name: string }) {
  const Icon = departmentIconOf(dept?.icon ?? '')
  return (
    <>
      <span className="fw-made-tile-i">{Icon ? <Icon size={16} aria-hidden /> : null}</span>
      <span className="fw-made-tile-n" title={dept && dept.name !== name ? dept.name : undefined}>
        {name}
      </span>
    </>
  )
}

// ---- the materials --------------------------------------------------------------------------------------------------------

/** The amount as it stands in the row's field. */
const typedOf = (line: BomLine, draft: Draft, locale: string): string => draft.amounts[line.id] ?? (locale === 'it' ? line.qty.replace('.', ',') : line.qty)

function MaterialsSection({ model, actions, may }: { model: MadeModel; actions: MadeActions; may: boolean }) {
  const t = useT(MADE_NS)
  const locale = useLocale()
  const [all, setAll] = useState(false)
  const [asked, setAsked] = useState<boolean | null>(null)
  const { bom, draft } = model
  const lines = bom.status === 'ready' ? bom.value.lines : []
  // A list with nothing in it asks for its first material by itself.
  const adding = asked ?? (may && bom.status === 'ready' && lines.length === 0 && draft.add.length === 0)
  // A row with a change of its own never hides.
  const shown = all ? lines : lines.filter((line, index) => index < FIRST_ROWS || draft.out.includes(line.id) || draft.amounts[line.id] !== undefined || draft.sizes[line.id] !== undefined || draft.swaps[line.id] !== undefined)
  const hidden = lines.length - shown.length
  // A column that nobody fills is only noise.
  const suppliers = lines.some((line) => line.supplier !== null)
  const buttons = may
    ? [
        <Button key="add" size="sm" aria-expanded={adding} onClick={() => setAsked(!adding)}>
          <Plus size={14} aria-hidden /> {t('materials.add')}
        </Button>,
      ]
    : []
  return (
    <Section id="md-materials" icon={<Layers />} tone="orange" title={t('materials.title')} count={bom.status === 'ready' ? lines.length : null} buttons={buttons}>
      {bom.status === 'error' ? (
        <NotRead onRetry={actions.onRetry} />
      ) : bom.status !== 'ready' ? (
        <PartReading rows={5} height={40} />
      ) : (
        <>
          {model.leathers.rows.map((leather) => (
            <Banner key={leather.valueId} tone="warning" title={t('materials.leather.title', { leather: leather.nameI18n?.[locale] ?? leather.name })}>
              <p>
                {t(leather.cut.length > 0 ? 'materials.leather.cut' : 'materials.leather.none', { cut: leather.cut.join(', ') })} {model.leathers.library ? <Link href={`${model.prefix}/products/options/${encodeURIComponent(model.leathers.library)}?tab=effects`}>{t('materials.leather.library')}</Link> : <Link href={partHref(model, 'bom')}>{t('materials.leather.open')}</Link>}
              </p>
            </Banner>
          ))}
          {adding && <AddMaterial model={model} actions={actions} focus={asked === true} onDone={() => setAsked(false)} />}
          {lines.length === 0 && draft.add.length === 0 ? (
            <Quiet>{t(may ? 'materials.emptyEdit' : 'materials.empty')}</Quiet>
          ) : (
            <table className="fw-made-table">
              <thead>
                <tr>
                  <th scope="col">{t('materials.col.material')}</th>
                  <th scope="col">{t('materials.col.colour')}</th>
                  <th scope="col">{t('materials.col.for')}</th>
                  <th scope="col" className="is-num">
                    {t('materials.col.amount')}
                  </th>
                  {suppliers && <th scope="col">{t('materials.col.supplier')}</th>}
                  {may && (
                    <th scope="col">
                      <span className="nds-vh">{t('materials.col.more')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((line) => (
                  <MaterialRowView key={line.id} line={line} model={model} actions={actions} may={may} suppliers={suppliers} />
                ))}
                {draft.add.map((row) => (
                  <tr key={row.key} data-changed>
                    <th scope="row">
                      {row.name} <Tag tone="info">{t('materials.new')}</Tag>
                    </th>
                    <td data-label={t('materials.col.colour')} data-none={(row.colour === null && !row.byColour) || undefined}>
                      {row.byColour ? t('materials.byColour') : (row.colour?.name ?? '—')}
                    </td>
                    <td data-label={t('materials.col.for')} data-none={row.placement === '' || undefined}>
                      {row.placement || '—'}
                    </td>
                    <td data-label={t('materials.col.amount')} className="is-num">
                      {model.amount(row.qty, row.uom)}
                    </td>
                    {suppliers && (
                      <td data-label={t('materials.col.supplier')} data-none>
                        —
                      </td>
                    )}
                    <td className="is-act">
                      <Button size="sm" variant="quiet" aria-label={t('materials.dropNew', { name: row.name })} onClick={() => actions.onDropNew(row.key)}>
                        <X size={14} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {hidden > 0 && (
            <button type="button" className="fw-made-all" onClick={() => setAll(true)}>
              {t('materials.more', { count: hidden })}
            </button>
          )}
        </>
      )}
    </Section>
  )
}

function MaterialRowView({ line, model, actions, may, suppliers }: { line: BomLine; model: MadeModel; actions: MadeActions; may: boolean; suppliers: boolean }) {
  const t = useT(MADE_NS)
  const tp = useT('products')
  const locale = useLocale()
  const { draft } = model
  const [open, setOpen] = useState(false)
  const [swapping, setSwapping] = useState(false)
  const out = draft.out.includes(line.id)
  const swap = out ? undefined : draft.swaps[line.id]
  const colour = draft.colours[line.id]
  const wrong = model.wrong.includes(line.id)
  const name = line.item.name
  const sizes = model.bom.status === 'ready' ? model.bom.value.sizes : []
  const typed = typedOf(line, draft, locale)
  const changed = out || wrong || swap !== undefined || Boolean(colour?.pick) || draft.sizes[line.id] !== undefined || (draft.amounts[line.id] !== undefined && Number(amountOf(typed)) !== Number(line.qty))
  const amounts = line.sizes.map((cell) => Number(cell.qty)).filter((value) => value > 0)
  const range = amounts.length > 0 ? `${model.amount(String(Math.min(...amounts)), line.uom)} – ${model.amount(String(Math.max(...amounts)), line.uom)}` : '—'
  const items: MenuItemDef[] = [
    ...(out ? [] : [swap ? { id: 'same', label: t('materials.keepOld', { name }), onSelect: () => actions.onSwap(line, null) } : { id: 'swap', label: t('materials.another'), onSelect: () => setSwapping(true) }]),
    { id: 'details', label: t('materials.details'), href: `${partHref(model, 'bom')}` },
    ...(line.isMain ? [] : [{ id: 'out', label: out ? t('materials.keep') : t('materials.takeOut'), onSelect: () => actions.onOut(line.id, !out) }]),
  ]
  return (
    <>
      <tr data-changed={changed || undefined} data-out={out || undefined}>
        <th scope="row">
          {swap ? swap.name : name} {line.isMain && <Tag tone="neutral">{t('materials.main')}</Tag>}
          {swap && <Tag tone="info">{t('materials.insteadOf', { name })}</Tag>}
          {out && <Tag tone="warning">{t('materials.goesOut')}</Tag>}
        </th>
        <td data-label={t('materials.col.colour')} data-none={(!line.colourDependent && !line.itemColour && !swap) || undefined}>
          {swap && !swap.byColour && swap.colours.length > 0 ? (
            <ColourSelect label={t('materials.colourOf', { name: swap.name })} colours={swap.colours} value={swap.colourId} onPick={(colourId) => actions.onSwapColour(line.id, colourId)} />
          ) : line.colourDependent ? (
            t('materials.byColour')
          ) : swap ? (
            '—'
          ) : line.itemColour || !may || out ? (
            (line.itemColour?.name ?? '—')
          ) : !colour ? (
            <Button size="sm" aria-label={t('materials.pickColourOf', { name })} onClick={() => actions.onColourOf(line)}>
              {t('materials.pickColour')}
            </Button>
          ) : colour.colours.length === 0 ? (
            <Link href={`${model.prefix}/products/materials/${encodeURIComponent(line.item.id)}?tab=colours`}>{t('materials.noneYet')}</Link>
          ) : (
            <ColourSelect label={t('materials.colourOf', { name })} colours={colour.colours} byProduct={colour.byColour !== null} value={colour.pick} onPick={(pick) => actions.onRowColour(line.id, pick)} />
          )}
        </td>
        <td data-label={t('materials.col.for')} data-none={line.placement === null || undefined}>
          {line.placement ?? '—'}
        </td>
        <td data-label={t('materials.col.amount')} className="is-num">
          {line.sizeDependent ? (
            may && !out ? (
              <Button size="sm" aria-expanded={open} aria-label={t('materials.sizesOf', { name })} onClick={() => setOpen((current) => !current)}>
                {range}
              </Button>
            ) : (
              range
            )
          ) : may && !out ? (
            <span className="fw-made-amount">
              <Input size="sm" inputMode="decimal" maxLength={10} value={typed} aria-label={t('materials.amountOf', { name })} aria-invalid={wrong || undefined} onChange={(event) => actions.onAmount(line.id, event.target.value)} />
              <span>{tp(`uom.${line.uom}`)}</span>
            </span>
          ) : (
            model.amount(line.qty, line.uom)
          )}
        </td>
        {suppliers && (
          <td data-label={t('materials.col.supplier')} data-none={line.supplier === null || undefined}>
            {line.supplier?.name ?? '—'}
          </td>
        )}
        {may && (
          <td className="is-act">
            <Menu align="right" label={<Ellipsis size={15} aria-hidden />} triggerProps={{ 'aria-label': t('materials.moreOf', { name }), className: 'nds-btn quiet sm' }} items={items} />
          </td>
        )}
      </tr>
      {swapping && !out && !swap && (
        <tr className="fw-md-sizes" data-changed>
          <td colSpan={6}>
            <SwapMaterial line={line} model={model} actions={actions} onDone={() => setSwapping(false)} />
          </td>
        </tr>
      )}
      {open && line.sizeDependent && !out && (
        <tr className="fw-md-sizes" data-changed>
          <td colSpan={6}>
            <div className="fw-made-sizegrid" role="group" aria-label={t('materials.sizesOf', { name })}>
              {sizes.map((size) => {
                const was = line.sizes.find((cell) => cell.size === size.code)?.qty ?? ''
                return (
                  <label key={size.code}>
                    <span>{size.label}</span>
                    <Input size="sm" inputMode="decimal" maxLength={10} value={draft.sizes[line.id]?.[size.code] ?? (locale === 'it' ? was.replace('.', ',') : was)} onChange={(event) => actions.onSizeAmount(line.id, size.code, event.target.value)} />
                  </label>
                )
              })}
              <span className="fw-made-hint">{tp(`uom.${line.uom}`)}</span>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function ColourSelect({ label, colours, byProduct = false, value, onPick }: { label: string; colours: readonly MaterialColour[]; /** It has every colour of the product. */ byProduct?: boolean; value: string | null; onPick: (colourId: string | null) => void }) {
  const t = useT(MADE_NS)
  return (
    <Select size="sm" aria-label={label} value={value ?? ''} onChange={(event) => onPick(event.target.value || null)}>
      <option value="">{t('materials.noColour')}</option>
      {byProduct && <option value={PRODUCT_COLOUR}>{t('materials.productColour')}</option>}
      {colours.map((colour) => (
        <option key={colour.id} value={colour.id}>
          {colour.name}
        </option>
      ))}
    </Select>
  )
}

/** The found materials for what is typed, a moment after the last letter. */
function useSearch(name: string, onFind: (query: string) => void) {
  const find = useRef(onFind)
  find.current = onFind
  useEffect(() => {
    if (name.trim().length < 2) return
    const timer = setTimeout(() => find.current(name.trim()), 250)
    return () => clearTimeout(timer)
  }, [name])
}

function NotFound({ model, name }: { model: MadeModel; name: string }) {
  const t = useT(MADE_NS)
  if (name.trim().length < 2 || model.found?.length !== 0) return null
  return (
    <p className="fw-made-hint">
      {t('materials.notFound')} {model.makesMaterials === false ? t('materials.askNew') : <Link href={`${model.prefix}/products/materials?new=1`}>{t('materials.makeNew')}</Link>}
    </p>
  )
}

/** Another material on a row: one name, and it is there with the row's amount, department and colour. */
function SwapMaterial({ line, model, actions, onDone }: { line: BomLine; model: MadeModel; actions: MadeActions; onDone: () => void }) {
  const t = useT(MADE_NS)
  const [name, setName] = useState('')
  useSearch(name, actions.onFind)
  const material = typedMaterial(name, model.found)
  const same = material?.id === line.item.id
  // Counted in another unit, the row's amount says nothing about it.
  const otherUnit = material !== null && !same && !unitsFor(material).includes(line.uom)
  const done = useRef(false)
  useEffect(() => {
    if (!material || same || otherUnit || done.current) return
    done.current = true
    actions.onSwap(line, { id: material.id, name: material.name })
    onDone()
  }, [actions, line, material, onDone, otherUnit, same])
  return (
    <div className="fw-made-addrow" onKeyDown={(event) => event.key === 'Escape' && onDone()}>
      <label className="is-wide">
        <span>{t('materials.anotherFor', { name: line.item.name })}</span>
        <Input size="sm" autoFocus list="fw-md-found" maxLength={120} value={name} placeholder={t('materials.findIt')} onChange={(event) => setName(event.target.value)} />
        <datalist id="fw-md-found">
          {(model.found ?? []).map((row) => (
            <option key={row.id} value={`${row.code} · ${row.name}`} />
          ))}
        </datalist>
      </label>
      <Button size="sm" variant="quiet" onClick={onDone}>
        {t('materials.leaveIt')}
      </Button>
      {otherUnit && <p className="fw-made-hint">{t('materials.otherUnit')}</p>}
      <NotFound model={model} name={material ? '' : name} />
    </div>
  )
}

function AddMaterial({ model, actions, focus, onDone }: { model: MadeModel; actions: MadeActions; /** It was asked for: the field takes the keyboard. */ focus: boolean; onDone: () => void }) {
  const t = useT(MADE_NS)
  const tp = useT('products')
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [uom, setUom] = useState<string | null>(null)
  const [placement, setPlacement] = useState('')
  const [colourId, setColourId] = useState<string | null>(null)
  useSearch(name, actions.onFind)
  const material = typedMaterial(name, model.found)
  // Leaving the field with words that only one material has takes that one.
  const takeOnly = () => {
    const only = material ? null : onlyMaterial(name, model.found)
    if (only) setName(`${only.code} · ${only.name}`)
  }
  const picked = useRef(actions.onPicked)
  picked.current = actions.onPicked
  const itemId = material?.id ?? null
  useEffect(() => {
    setColourId(null)
    if (itemId) picked.current(itemId)
  }, [itemId])
  const colours = model.colours && model.colours.itemId === itemId ? model.colours.colours : []
  const byColour = byColourOf(model.product, colours)
  // Every colour of the product, or one colour only, is no question.
  const pick = colourId ?? usualColour(colours, byColour)
  const colour = colours.find((one) => one.id === pick) ?? null
  const units = material ? unitsFor(material) : []
  const unit = material ? (units.find((one) => one === uom) ?? material.consumptionUom) : null
  const amount = amountOf(qty)
  const missing = !material && name.trim().length > 1 && model.found?.length === 0
  const held = !name.trim() ? t('materials.held.name') : !material ? t('materials.held.pick') : amount === null ? t('materials.held.amount') : null
  const add = () => {
    if (held || !material || !unit || amount === null) return
    actions.onAdd({ itemId: material.id, name: material.name, qty: amount, uom: unit, placement, colour, byColour: pick === PRODUCT_COLOUR ? byColour : null })
    onDone()
  }
  return (
    <div
      className="fw-made-addrow"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone()
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && !(event.target as HTMLElement).closest('.is-new')) {
          event.preventDefault()
          add()
        }
      }}
    >
      <label className="is-wide">
        <span>{t('materials.col.material')}</span>
        <Input size="sm" autoFocus={focus} list="fw-md-found" maxLength={120} value={name} placeholder={t('materials.findIt')} onChange={(event) => setName(event.target.value)} onBlur={takeOnly} />
        <datalist id="fw-md-found">
          {(model.found ?? []).map((row) => (
            <option key={row.id} value={`${row.code} · ${row.name}`} />
          ))}
        </datalist>
      </label>
      {colours.length > 0 && (
        <label>
          <span>
            {t('materials.col.colour')}
            {colour?.hex ? <i className="fw-made-dot" style={{ background: colour.hex }} aria-hidden /> : null}
          </span>
          <ColourSelect label={t('materials.col.colour')} colours={colours} byProduct={byColour !== null} value={pick || null} onPick={(next) => setColourId(next ?? '')} />
        </label>
      )}
      <label>
        <span>{t('materials.col.for')}</span>
        <Input size="sm" maxLength={120} value={placement} placeholder={t('materials.where')} onChange={(event) => setPlacement(event.target.value)} />
      </label>
      <label>
        <span>{t('materials.col.amount')}</span>
        <Input size="sm" inputMode="decimal" maxLength={10} value={qty} onChange={(event) => setQty(event.target.value)} />
      </label>
      <label>
        <span>{t('materials.unit')}</span>
        <Select size="sm" value={unit ?? ''} disabled={!material} onChange={(event) => setUom(event.target.value)}>
          {material ? units.map((one) => <option key={one} value={one}>{tp(`uom.${one}`)}</option>) : <option value="">—</option>}
        </Select>
      </label>
      <Button size="sm" variant="primary" heldReason={held} onClick={add}>
        <Plus size={14} aria-hidden /> {t('materials.addIt')}
      </Button>
      {missing && model.makesMaterials !== false ? (
        <div className="is-new">
          <NewThing
            key={name.trim()}
            start={name}
            may
            facts={model.leatherFacts ?? null}
            onLeather={actions.onLeather}
            onMake={async (thing) => {
              const made = await actions.onNewMaterial(thing)
              if ('problem' in made) return made.problem
              setName(`${made.code} · ${made.name}`)
              return null
            }}
          />
        </div>
      ) : (
        <NotFound model={model} name={material ? '' : name} />
      )}
    </div>
  )
}

// ---- beside them ----------------------------------------------------------------------------------------------------------

function PatternsSection({ model }: { model: MadeModel }) {
  const t = useT(MADE_NS)
  const locale = useLocale()
  const href = partHref(model, 'patterns')
  return (
    <Section
      id="md-patterns"
      icon={<Ruler />}
      tone="blue"
      title={t('patterns.title')}
      buttons={[
        <Button key="add" size="sm" asChild>
          <Link href={href}>
            <Plus size={14} aria-hidden /> {t('patterns.add')}
          </Link>
        </Button>,
      ]}
    >
      {!model.patterns || model.patterns.length === 0 ? (
        <Quiet>{t('patterns.none')}</Quiet>
      ) : (
        <ul className="fw-made-files">
          {model.patterns.slice(0, 4).map((file) => (
            <li key={file.id}>
              <FileText size={16} aria-hidden />
              <span>
                <b>{file.sizes.length > 0 ? t('patterns.sizes', { sizes: file.sizes.join(', ') }) : t('patterns.all')}</b>
                <small>{formatDate(file.createdAt, { locale })}</small>
              </span>
              <Link href={href}>{t('patterns.look')}</Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function WhoSection({ model, actions }: { model: MadeModel; actions: MadeActions }) {
  const t = useT(MADE_NS)
  const { who, look } = model
  const numbers = (orders: WhoGetsIt['next']): ReactNode => {
    const more = orders.count - orders.first.length
    return `${orders.first.map((order) => order.number).join(' · ')}${more > 0 ? ` ${t('who.more', { count: more })}` : ''}`
  }
  return (
    <Section id="md-who" icon={<Info />} tone="slate" title={t('who.title')}>
      {!who ? (
        <PartReading rows={2} height={32} />
      ) : (
        <ul className="fw-made-who">
          <li>
            <Check size={16} aria-hidden data-tone="ok" />
            <span>
              <b>{t('who.next')}</b>
              <small>{who.next.count > 0 && !look ? t('who.nextOrders', { count: who.next.count }) : t('who.fromNow')}</small>
              {who.next.count > 0 && !look && <small>{numbers(who.next)}</small>}
            </span>
          </li>
          {who.older.length > 0 && !look && <OlderOrders model={model} actions={actions} older={who.older} may={who.may.use} />}
          {look && look.orders.length > 0 && <WaitingOrders orders={look.orders} model={model} actions={actions} />}
          {look && look.certificates.length > 0 && (
            <li>
              <ShieldAlert size={16} aria-hidden data-tone="warn" />
              <span>
                <b>{t('who.certificate', { numbers: look.certificates.map((one) => one.number).join(', ') })}</b>
                <small>{look.checker ? t('who.checker', { name: look.checker }) : t('who.noChecker')}</small>
              </span>
            </li>
          )}
          <li>
            <Clock size={16} aria-hidden />
            <span>
              {who.inWork.count === 0 ? (
                <small>{t('who.nobody')}</small>
              ) : (
                <>
                  <b>{t('who.inWork', { count: who.inWork.count })}</b>
                  <small>{numbers(who.inWork)}</small>
                  <Link href={`${model.prefix}/production/now`}>{t('who.oneBasket')}</Link>
                </>
              )}
            </span>
          </li>
        </ul>
      )}
    </Section>
  )
}

/** Orders that kept an older version: which, why, and the one press that takes the version in use after all. */
function OlderOrders({ older, model, actions, may }: { older: WhoGetsIt['older']; model: MadeModel; actions: MadeActions; may: boolean }) {
  const t = useT(MADE_NS)
  const now = model.inUse
  return (
    <li>
      <History size={16} aria-hidden />
      <span>
        <b>{t('who.older', { count: older.length })}</b>
        <span className="fw-made-orders" role="group" aria-label={t('who.older', { count: older.length })}>
          {older.map((order) => (
            <span key={order.id} className="fw-md-order">
              <span className="fw-made-fixed">
                {order.number}
                {may && order.mayTake && now !== null && (
                  <Button size="sm" heldReason={model.busy ? t('busy') : null} aria-label={t('who.takeOf', { order: order.number, version: now })} onClick={() => actions.onTake(order)}>
                    {t('who.take', { version: now })}
                  </Button>
                )}
              </span>
              <small data-tone={order.yesTo !== null ? 'warn' : undefined}>{order.yesTo !== null ? t('stay.YES', { version: order.yesTo }) : t(`stay.${order.why ?? 'LEFT'}`, { version: order.version })}</small>
            </span>
          ))}
        </span>
      </span>
    </li>
  )
}

/** The orders that are not printed yet, each with its tick: it takes the change, or it keeps its version and why. */
function WaitingOrders({ orders, model, actions }: { orders: readonly WaitingOrder[]; model: MadeModel; actions: MadeActions }) {
  const t = useT(MADE_NS)
  return (
    <li>
      <Package size={16} aria-hidden />
      <span>
        <b>{t('who.waiting', { count: orders.length })}</b>
        <span className="fw-made-orders" role="group" aria-label={t('who.waiting', { count: orders.length })}>
          {orders.map((order) => (
            <span key={order.id} className="fw-md-order">
              {order.mayTick ? (
                <Checkbox label={order.number} checked={takesIt(order, model.ticks)} disabled={model.busy} onChange={(event) => actions.onTick(order.id, event.target.checked)} />
              ) : (
                <span className="fw-made-fixed">
                  <Lock size={14} aria-hidden /> {order.number}
                </span>
              )}
              {order.yesTo !== null && <small data-tone="warn">{t('stay.YES', { version: order.yesTo })}</small>}
              {order.why !== null && !order.mayTick && <small>{t(`stay.${order.why}`, { version: order.version })}</small>}
            </span>
          ))}
        </span>
      </span>
    </li>
  )
}

// ---- the press -------------------------------------------------------------------------------------------------------------

/** The changes in words, and the one press. It stands at the foot while something is changed, or while a started version waits. */
function SaveBar({ model, actions, may }: { model: MadeModel; actions: MadeActions; may: { readonly route: boolean; readonly materials: boolean; readonly use: boolean } }) {
  const t = useT(MADE_NS)
  const locale = useLocale()
  const { changes, wrong, revision, busy, stops, look } = model
  const counted = look && look.orders.length > 0 ? orderCount(look, model.ticks) : null
  const started = revision?.status === 'DRAFT'
  if (!may.route && !may.materials) return null
  if (changes.length === 0 && wrong.length === 0 && stops.length === 0 && !(started && may.use)) return null
  const held = busy ? t('busy') : wrong.length > 0 ? t('held.wrong') : null
  return (
    <div className="fw-made-bar" role="region" aria-label={t('bar.label')}>
      {stops.length > 0 && (
        <div className="fw-made-stops" role="alert">
          {stops.map((stop) => (
            <p key={stop}>{stop}</p>
          ))}
        </div>
      )}
      <p className="fw-made-changes" aria-live="polite">
        <b>{changes.length > 0 ? t('bar.changes', { count: changes.length }) : started ? t('bar.started', { version: revision.revision }) : t('bar.none')}</b>
        {changes.length > 0 && <span>{changes.map((change) => t(change.key, change.params)).join(' · ')}</span>}
        {changes.length > 0 && started && <span>{t('bar.startedToo', { version: revision.revision })}</span>}
        {look && look.certificates.length > 0 && (
          <span data-tone="warn">{t(counted && counted.take > 0 ? 'bar.certificateOrders' : 'bar.certificate', { numbers: look.certificates.map((one) => one.number).join(', '), count: counted?.take ?? 0 })}</span>
        )}
        {look && look.stops.length > 0 && <span data-tone="warn">{t(look.stops.every((stop) => stop.asks) ? 'bar.asks' : 'bar.stops', { words: look.stops.map((stop) => stop.said?.[locale] ?? stop.words).join(' ') })}</span>}
        {look && look.empty.length > 0 && look.stops.length === 0 && <span>{t('bar.empty', { things: look.empty.map((code) => t(`empty.${code}`)).join(', ') })}</span>}
        {counted && (
          <span>
            {[...(counted.take > 0 ? [t('bar.take', { count: counted.take })] : []), ...(counted.stay > 0 ? [t('bar.stay', { count: counted.stay })] : [])].join(' ')} <a href="#md-who">{t('bar.who')}</a>
          </span>
        )}
      </p>
      {model.lookFirst && (
        <div className="fw-made-stops" role="alert">
          <p>{t('bar.lookFirst')}</p>
        </div>
      )}
      <div className="fw-made-acts">
        {(changes.length > 0 || wrong.length > 0) && (
          <Button heldReason={busy ? t('busy') : null} onClick={actions.onUndoAll}>
            <Undo2 size={14} aria-hidden /> {t('bar.undoAll')}
          </Button>
        )}
        {may.use ? (
          <>
            {stops.length > 0 && changes.length > 0 && (
              <Button heldReason={held} onClick={actions.onKeep}>
                {t('keep')}
              </Button>
            )}
            <Button variant="primary" heldReason={held} onClick={actions.onSave}>
              <Check size={16} aria-hidden /> {changes.length > 0 ? t('save') : t('use')}
            </Button>
          </>
        ) : changes.length > 0 ? (
          <Button variant="primary" heldReason={held} onClick={actions.onKeep}>
            <Check size={16} aria-hidden /> {t('sendOn')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
