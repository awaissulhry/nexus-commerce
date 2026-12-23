'use client'

import { Fragment, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Check, ChevronRight, Clock, Ellipsis, FileText, Info, Layers, Lock, Package, Plus, Route as RouteIcon, Ruler, ShieldAlert, Undo2, X } from 'lucide-react'
import { Banner, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../../lib/department/model'
import { PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { BomLine, BomView, MaterialRow, RoutingView, StyleView } from '../../api'
import { typedMaterial, unitsFor } from '../../bom/materials-model'
import type { PatternFileView } from '../../record/files-w2b/api'
import type { Part } from '../../record/record-model'
import type { RouteTemplate } from '../../routing/builder/api'
import type { Look, WaitingOrder, WhoGetsIt } from '../api'
import { amountOf, FIRST_ROWS, MADE_NS, orderCount, takesIt, type Draft, type NewMaterial, type Ticks, type Tile, type Words } from '../model'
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
  readonly ticks: Ticks
  /** It came with the press: read it, then press again. */
  readonly lookFirst: boolean
  readonly departments: readonly Department[]
  /** The ready routes; null: not asked yet. */
  readonly templates: readonly RouteTemplate[] | null
  readonly found: readonly MaterialRow[] | null
  readonly selected: string | null
  readonly patterns: readonly PatternFileView[] | null
  readonly busy: boolean
  readonly stops: readonly string[]
  readonly amount: (value: string, uom: BomLine['uom']) => string
}

export interface MadeActions {
  readonly onRetry: () => void
  readonly onSelect: (key: string | null) => void
  readonly onMove: (key: string, by: -1 | 1) => void
  readonly onPlace: (key: string, to: number) => void
  readonly onTakeOut: (key: string) => void
  readonly onAddDepartment: (departmentId: string) => void
  readonly onTemplates: () => void
  readonly onTemplate: (id: string) => void
  readonly onAmount: (lineId: string, typed: string) => void
  readonly onSizeAmount: (lineId: string, size: string, typed: string) => void
  readonly onOut: (lineId: string, out: boolean) => void
  readonly onFind: (query: string) => void
  readonly onAdd: (row: Omit<NewMaterial, 'key'>) => void
  readonly onDropNew: (key: string) => void
  readonly onTick: (orderId: string, on: boolean) => void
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
    <div className="fw-pt fw-md">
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
      <div className="fw-md-cols">
        <div className="fw-md-main">
          <RouteSection model={model} actions={actions} may={may.route} />
          <MaterialsSection model={model} actions={actions} may={may.materials} />
        </div>
        <div className="fw-md-side">
          <PatternsSection model={model} />
          <WhoSection model={model} actions={actions} />
        </div>
      </div>
      <SaveBar model={model} actions={actions} may={may} />
      <nav className="fw-md-more" aria-label={t('more.label')}>
        {(['routing', 'bom', 'patterns'] as const).map((part) => (
          <Link key={part} href={partHref(model, part)} className="fw-md-more-row">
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
  const { route, routing, departments, selected } = model
  const dragged = useRef<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const edit = may && route !== null
  const deptOf = (id: string) => departments.find((one) => one.id === id) ?? null
  const chosen = edit ? (route.find((tile) => tile.key === selected) ?? null) : null
  const open = departments.filter((one) => one.id && !one.closed)
  const ready: MenuItemDef[] = (model.templates ?? []).map((one) => ({ id: one.id, label: one.name, description: one.steps.map((step) => deptOf(step.departmentId)?.shortName ?? '').join(' → '), onSelect: () => actions.onTemplate(one.id) }))
  const buttons = edit
    ? [
        <span key="ready" onPointerDown={actions.onTemplates} onFocus={actions.onTemplates}>
          <Menu align="right" label={t('route.ready')} triggerProps={{ className: 'nds-btn sm' }} items={ready.length > 0 ? ready : [{ id: 'none', label: model.templates ? t('route.noReady') : t('reading'), disabled: true }]} />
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
          <ol className="fw-md-route" aria-label={t('route.title')}>
            {route.map((tile, index) => {
              const dept = deptOf(tile.departmentId)
              const name = dept?.shortName ?? '…'
              const face = <DepartmentFace dept={dept} name={name} />
              return (
                <Fragment key={tile.key}>
                  <li
                    className={`fw-md-tile ${departmentToneClass(dept?.tone ?? 'slate')}`}
                    data-on={selected === tile.key || undefined}
                    data-new={tile.stepId === null || undefined}
                    data-over={over === tile.key || undefined}
                    draggable={edit}
                    onDragStart={(event) => {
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
                      <button type="button" className="fw-md-tile-face" aria-pressed={selected === tile.key} aria-label={t('route.tile', { name, place: index + 1, count: route.length })} onClick={() => actions.onSelect(selected === tile.key ? null : tile.key)} onKeyDown={(event) => onKey(event, tile.key)}>
                        {face}
                      </button>
                    ) : (
                      <span className="fw-md-tile-face">{face}</span>
                    )}
                    {edit && (
                      <button type="button" className="fw-md-tile-x" aria-label={t('route.takeOutOne', { name })} title={t('route.takeOut')} onClick={() => actions.onTakeOut(tile.key)}>
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </li>
                  {index < route.length - 1 && (
                    <li className="fw-md-then" aria-hidden="true">
                      <ChevronRight size={14} />
                    </li>
                  )}
                </Fragment>
              )
            })}
            {edit && (
              <li className="fw-md-addtile">
                <Menu
                  align="right"
                  label={
                    <>
                      <Plus size={16} aria-hidden /> {t('route.add')}
                    </>
                  }
                  triggerProps={{ className: 'fw-md-add', 'aria-label': t('route.addLabel') }}
                  items={open.map((dept) => ({ id: dept.id!, label: dept.name, onSelect: () => actions.onAddDepartment(dept.id!) }))}
                />
              </li>
            )}
          </ol>
          {chosen && (
            <div className="fw-md-chosen" role="group" aria-label={deptOf(chosen.departmentId)?.name ?? ''}>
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
          {edit && route.length > 0 && <p className="fw-md-hint">{t('route.hint')}</p>}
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
      <span className="fw-md-tile-i">{Icon ? <Icon size={16} aria-hidden /> : null}</span>
      <span className="fw-md-tile-n" title={dept && dept.name !== name ? dept.name : undefined}>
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
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const { bom, draft } = model
  const lines = bom.status === 'ready' ? bom.value.lines : []
  // A row with a change of its own never hides.
  const shown = all ? lines : lines.filter((line, index) => index < FIRST_ROWS || draft.out.includes(line.id) || draft.amounts[line.id] !== undefined || draft.sizes[line.id] !== undefined)
  const hidden = lines.length - shown.length
  // A column that nobody fills is only noise.
  const suppliers = lines.some((line) => line.supplier !== null)
  const buttons = may
    ? [
        <Button key="add" size="sm" aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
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
          {adding && <AddMaterial model={model} actions={actions} onDone={() => setAdding(false)} />}
          {lines.length === 0 && draft.add.length === 0 ? (
            <Quiet>{t(may ? 'materials.emptyEdit' : 'materials.empty')}</Quiet>
          ) : (
            <table className="fw-md-table">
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
                    <td data-label={t('materials.col.colour')} data-none>
                      —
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
            <button type="button" className="fw-md-all" onClick={() => setAll(true)}>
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
  const out = draft.out.includes(line.id)
  const wrong = model.wrong.includes(line.id)
  const name = line.item.name
  const sizes = model.bom.status === 'ready' ? model.bom.value.sizes : []
  const typed = typedOf(line, draft, locale)
  const changed = out || wrong || draft.sizes[line.id] !== undefined || (draft.amounts[line.id] !== undefined && Number(amountOf(typed)) !== Number(line.qty))
  const amounts = line.sizes.map((cell) => Number(cell.qty)).filter((value) => value > 0)
  const range = amounts.length > 0 ? `${model.amount(String(Math.min(...amounts)), line.uom)} – ${model.amount(String(Math.max(...amounts)), line.uom)}` : '—'
  const items: MenuItemDef[] = [
    { id: 'details', label: t('materials.details'), href: `${partHref(model, 'bom')}` },
    ...(line.isMain ? [] : [{ id: 'out', label: out ? t('materials.keep') : t('materials.takeOut'), onSelect: () => actions.onOut(line.id, !out) }]),
  ]
  return (
    <>
      <tr data-changed={changed || undefined} data-out={out || undefined}>
        <th scope="row">
          {name} {line.isMain && <Tag tone="neutral">{t('materials.main')}</Tag>}
          {out && <Tag tone="warning">{t('materials.goesOut')}</Tag>}
        </th>
        <td data-label={t('materials.col.colour')} data-none={(!line.colourDependent && !line.itemColour) || undefined}>
          {line.colourDependent ? t('materials.byColour') : (line.itemColour?.name ?? '—')}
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
            <span className="fw-md-amount">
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
      {open && line.sizeDependent && !out && (
        <tr className="fw-md-sizes" data-changed>
          <td colSpan={6}>
            <div className="fw-md-sizegrid" role="group" aria-label={t('materials.sizesOf', { name })}>
              {sizes.map((size) => {
                const was = line.sizes.find((cell) => cell.size === size.code)?.qty ?? ''
                return (
                  <label key={size.code}>
                    <span>{size.label}</span>
                    <Input size="sm" inputMode="decimal" maxLength={10} value={draft.sizes[line.id]?.[size.code] ?? (locale === 'it' ? was.replace('.', ',') : was)} onChange={(event) => actions.onSizeAmount(line.id, size.code, event.target.value)} />
                  </label>
                )
              })}
              <span className="fw-md-hint">{tp(`uom.${line.uom}`)}</span>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function AddMaterial({ model, actions, onDone }: { model: MadeModel; actions: MadeActions; onDone: () => void }) {
  const t = useT(MADE_NS)
  const tp = useT('products')
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [uom, setUom] = useState<string | null>(null)
  const [placement, setPlacement] = useState('')
  const find = useRef(actions.onFind)
  find.current = actions.onFind
  useEffect(() => {
    if (name.trim().length < 2) return
    const timer = setTimeout(() => find.current(name.trim()), 250)
    return () => clearTimeout(timer)
  }, [name])
  const material = typedMaterial(name, model.found)
  const units = material ? unitsFor(material) : []
  const unit = material ? (units.find((one) => one === uom) ?? material.consumptionUom) : null
  const amount = amountOf(qty)
  const held = !name.trim() ? t('materials.held.name') : !material ? t('materials.held.pick') : amount === null ? t('materials.held.amount') : null
  const add = () => {
    if (held || !material || !unit || amount === null) return
    actions.onAdd({ itemId: material.id, name: material.name, qty: amount, uom: unit, placement })
    onDone()
  }
  return (
    <div
      className="fw-md-addrow"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone()
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') {
          event.preventDefault()
          add()
        }
      }}
    >
      <label className="is-wide">
        <span>{t('materials.col.material')}</span>
        <Input size="sm" autoFocus list="fw-md-found" maxLength={120} value={name} placeholder={t('materials.findIt')} onChange={(event) => setName(event.target.value)} />
        <datalist id="fw-md-found">
          {(model.found ?? []).map((row) => (
            <option key={row.id} value={`${row.code} · ${row.name}`} />
          ))}
        </datalist>
      </label>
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
      {name.trim().length >= 2 && !material && model.found?.length === 0 && (
        <p className="fw-md-hint">
          {t('materials.notFound')} <Link href={`${model.prefix}/products/materials?new=1`}>{t('materials.makeNew')}</Link>
        </p>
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
        <ul className="fw-md-files">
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
        <ul className="fw-md-who">
          <li>
            <Check size={16} aria-hidden data-tone="ok" />
            <span>
              <b>{t('who.next')}</b>
              <small>{who.next.count > 0 && !look ? t('who.nextOrders', { count: who.next.count }) : t('who.fromNow')}</small>
              {who.next.count > 0 && !look && <small>{numbers(who.next)}</small>}
            </span>
          </li>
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

/** The orders that are not printed yet, each with its tick: it takes the change, or it keeps its version and why. */
function WaitingOrders({ orders, model, actions }: { orders: readonly WaitingOrder[]; model: MadeModel; actions: MadeActions }) {
  const t = useT(MADE_NS)
  return (
    <li>
      <Package size={16} aria-hidden />
      <span>
        <b>{t('who.waiting', { count: orders.length })}</b>
        <span className="fw-md-orders" role="group" aria-label={t('who.waiting', { count: orders.length })}>
          {orders.map((order) => (
            <span key={order.id} className="fw-md-order">
              {order.mayTick ? (
                <Checkbox label={order.number} checked={takesIt(order, model.ticks)} disabled={model.busy} onChange={(event) => actions.onTick(order.id, event.target.checked)} />
              ) : (
                <span className="fw-md-fixed">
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
  const { changes, wrong, revision, busy, stops, look } = model
  const counted = look && look.orders.length > 0 ? orderCount(look, model.ticks) : null
  const started = revision?.status === 'DRAFT'
  if (!may.route && !may.materials) return null
  if (changes.length === 0 && wrong.length === 0 && stops.length === 0 && !(started && may.use)) return null
  const held = busy ? t('busy') : wrong.length > 0 ? t('held.wrong') : null
  return (
    <div className="fw-md-bar" role="region" aria-label={t('bar.label')}>
      {stops.length > 0 && (
        <div className="fw-md-stops" role="alert">
          {stops.map((stop) => (
            <p key={stop}>{stop}</p>
          ))}
        </div>
      )}
      <p className="fw-md-changes" aria-live="polite">
        <b>{changes.length > 0 ? t('bar.changes', { count: changes.length }) : started ? t('bar.started', { version: revision.revision }) : t('bar.none')}</b>
        {changes.length > 0 && <span>{changes.map((change) => t(change.key, change.params)).join(' · ')}</span>}
        {changes.length > 0 && started && <span>{t('bar.startedToo', { version: revision.revision })}</span>}
        {look && look.certificates.length > 0 && (
          <span data-tone="warn">{t(counted && counted.take > 0 ? 'bar.certificateOrders' : 'bar.certificate', { numbers: look.certificates.map((one) => one.number).join(', '), count: counted?.take ?? 0 })}</span>
        )}
        {counted && (
          <span>
            {[...(counted.take > 0 ? [t('bar.take', { count: counted.take })] : []), ...(counted.stay > 0 ? [t('bar.stay', { count: counted.stay })] : [])].join(' ')} <a href="#md-who">{t('bar.who')}</a>
          </span>
        )}
      </p>
      {model.lookFirst && (
        <div className="fw-md-stops" role="alert">
          <p>{t('bar.lookFirst')}</p>
        </div>
      )}
      <div className="fw-md-acts">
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
