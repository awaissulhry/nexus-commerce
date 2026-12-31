'use client'

import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactElement } from 'react'
import Link from 'next/link'
import { ArrowRightLeft, ChevronDown, ChevronRight, Eye, Hand, Layers, List, Maximize2, Minus, Plus, Route, Search, ShieldCheck, User, UserCheck, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { PageRefused } from '../../../../list-frame/ListRefused' // gh-b-34 (VS9)
import { Note } from '../../../../lib/note/Note'
import { useRoomWidth } from '../../../../lib/order-cells/use-room-width'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { roomOf } from '../../../../lib/window-shell/model'
import type { PersonRow } from '../api'
import { roleShown, dragOf, dragText, fitZoomOf, hitsOf, levelsOf, listRowsOf, STRUCTURE_NS, structureHref, viewOf, ZOOM, zoomBy, type Drag, type Tree, type UnitNode, type Words } from '../model'
import { PageBand } from '../parts/PageBand'
import '../structure.css'

/**
 * owb-ss8 (8.1; design § 5zb; prototype org.js structurePage, orgNode, orgRow) — People › Factory structure: the CHART (cards with lines
 * down: picture, name, how many people and units, the leader's row, the faces; drag a card or a face onto a unit → the Move window asks
 * first and says what moves) and the LIST (one row a unit, the same buttons; a phone starts with it). The find box marks the cards of a
 * person, a role or a unit. The chart scrolls inside its own box, never the page sideways; Fit and − / + zoom it; every drag has its
 * keyboard twin (Move…, in the list and on the profile). Read only without the right to manage. Draws one model; fetches nothing.
 * owb-ss-lm3a (look match): the page head line through the band row, the answer line (a tinted card with the buttons), the drag note,
 * the tools row (Chart · List, the find box, Fit and zoom, Close all), the prototype's card, "In no unit yet" as a section.
 */

export interface StructureViewModel {
  /** `/w/<company>/people/structure`. */
  readonly path: string
  readonly state: 'reading' | 'failed' | 'ready'
  /** The read's failure (a key of `factory-structure`). */
  readonly problem: string | null
  readonly tree: Tree | null
  readonly manage: boolean
  /** Add a person (today's employee create + move: people.employees.manage and people.teams.manage). */
  readonly addPerson: boolean
  /** The address's view; null = by the page's room (a narrow room starts with the list). */
  readonly view: 'chart' | 'list' | null
  readonly query: string
  /** The units whose units under them are hidden (list and chart). */
  readonly shut: ReadonlySet<string>
  readonly notice: Words | null
  /** Production › Order structures, for the head line's link (null: the reader does not open that page). */
  readonly structuresHref?: string | null
}

export interface StructureViewActions {
  readonly onRetry: () => void
  readonly onView: (view: 'chart' | 'list') => void
  readonly onQuery: (query: string) => void
  readonly onToggle: (unitId: string) => void
  readonly onOpenAll: (open: boolean) => void
  readonly onNewUnit: (parentId: string | null) => void
  readonly onAddPerson: (unitId: string | null) => void
  readonly onReadyMade: () => void
  readonly onMove: (drag: Drag) => void
  readonly onDrop: (drag: Drag, targetUnitId: string) => void
  readonly onDismissNotice: () => void
}

export function StructureView({ model, actions }: { model: StructureViewModel; actions?: StructureViewActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const room = useRoomWidth(roomOf, 'wide')
  const view = viewOf(model.view, room.value === 'narrow')
  const tree = model.tree
  const finding = model.query.trim().length > 0
  const hits = tree ? hitsOf(tree, model.query) : new Set<string>()
  const units = tree?.order.length ?? 0
  const teams = tree?.order.filter((node) => node.unit.takesOrders).length ?? 0
  const people = tree ? tree.order.reduce((sum, node) => sum + node.here.length, 0) + tree.loose.length : 0
  const anyShut = model.shut.size > 0
  const [zoom, setZoom] = useState(100)
  const chart = useRef<HTMLDivElement>(null)
  const treeBox = useRef<HTMLUListElement>(null)
  const fit = () => {
    const box = chart.current
    const roots = treeBox.current ? [...treeBox.current.children] : []
    if (!box || roots.length === 0) return
    // The width of the units at 100 % (not of the tree: it is as wide as its box at the least).
    const natural = roots.reduce((sum, root) => sum + root.getBoundingClientRect().width, 0) / (zoom / 100) + 24 * Math.max(0, roots.length - 1)
    setZoom(fitZoomOf(box.clientWidth, natural))
  }
  // owb-ss-lm3d (prototype: the chart opens in the middle of its box): a chart wider than its box starts centred, not at its left edge.
  const roots = tree?.roots.length ?? 0
  useEffect(() => {
    const box = chart.current
    if (view === 'chart' && box && box.scrollWidth > box.clientWidth) box.scrollLeft = Math.max(0, (box.scrollWidth - box.clientWidth) / 2)
  }, [view, roots, zoom])
  // gh-b-34 (glitch hunt V05-P26#2, VS9): with neither people.view nor people.structure.view (the page asks nothing; or the read answered
  // 403) the page keeps its title and says the refusal ONCE — no empty summary band, no Chart · List and find box, no red "could not be
  // read" with a Try again that cannot help.
  if (model.state === 'failed' && model.problem === 'error.forbidden') {
    return (
      <div className="fw-fs" ref={room.ref}>
        <PageBand title={t('head.title')} meta={t('head.subtitle')} />
        <PageRefused />
      </div>
    )
  }
  return (
    <div className="fw-fs" ref={room.ref}>
      <PageBand
        title={t('head.title')}
        meta={
          <>
            <span>{t('head.subtitle')}</span>
            {model.structuresHref ? (
              <Link className="fw-fs-pband-link" href={model.structuresHref}>
                {t('head.toStructures')}
                <ChevronRight size={14} aria-hidden />
              </Link>
            ) : null}
          </>
        }
      />

      <div className="fw-fs-ans t-violet">
        <span className="fw-fs-ans-i" aria-hidden>
          <Route size={17} />
        </span>
        <p className="fw-fs-ans-p" role="status">
          {tree ? (
            <>
              <b>{t('head.units', { count: units })}</b>
              {' · '}
              {t('head.teams', { count: teams })}
              {' · '}
              {t('head.people', { count: people })}
              {' · '}
              {t('head.levels', { count: levelsOf(tree) })}
              {tree.loose.length ? (
                <>
                  {' · '}
                  <b>{t('head.loose', { count: tree.loose.length })}</b>
                </>
              ) : null}
              {'.'}
            </>
          ) : null}
        </p>
        <span className="fw-fs-ans-c">
          {model.manage ? (
            <>
              <Button size="sm" onClick={() => actions?.onNewUnit(tree?.roots[0]?.unit.id ?? null)}>
                <Plus size={14} aria-hidden />
                {t('head.newUnit')}
              </Button>
              {model.addPerson ? (
                <Button size="sm" onClick={() => actions?.onAddPerson(null)}>
                  <Plus size={14} aria-hidden />
                  {t('head.addPerson')}
                </Button>
              ) : null}
              <Button size="sm" onClick={() => actions?.onReadyMade()}>
                <Layers size={14} aria-hidden />
                {t('head.readyMade')}
              </Button>
            </>
          ) : (
            <Tag tone="neutral">
              <Eye size={12} aria-hidden /> {t('head.readOnly')}
            </Tag>
          )}
        </span>
      </div>

      {model.manage ? (
        // owr-s3-10 (owr-b-13 13.2; prototype org.js:115 `.note.info.rnote`): the design's note — the hand, the bold first sentence, the rest.
        <Note tone="info" icon={<Hand aria-hidden />} lead={t('head.dragTitle')}>
          {t('head.dragMore')}
        </Note>
      ) : null}

      {model.notice ? (
        <Banner
          tone={model.notice.key.startsWith('error.') ? 'danger' : 'success'}
          title={t(model.notice.key, model.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice()}>
              {t('notice.dismiss')}
            </Button>
          }
        />
      ) : null}

      <div className="fw-fs-tools">
        <span className="fw-fs-seg" role="group" aria-label={t('tools.view')}>
          <Button size="sm" className="fw-fs-seg-b" aria-pressed={view === 'chart'} onClick={() => actions?.onView('chart')}>
            <Route size={14} aria-hidden />
            {t('tools.chart')}
          </Button>
          <Button size="sm" className="fw-fs-seg-b" aria-pressed={view === 'list'} onClick={() => actions?.onView('list')}>
            <List size={14} aria-hidden />
            {t('tools.list')}
          </Button>
        </span>
        <span className="fw-fs-find">
          <Input size="sm" leadingIcon={<Search size={14} aria-hidden />} value={model.query} onChange={(event) => actions?.onQuery(event.target.value)} placeholder={t('tools.find')} aria-label={t('tools.findAll')} title={t('tools.findAll')} />
        </span>
        {finding ? (
          <>
            <span className={`fw-fs-hits${hits.size > 0 ? '' : ' is-none'}`} role="status">
              {hits.size > 0 ? t('tools.marked', { count: hits.size }) : t('tools.nothing', { query: model.query.trim() })}
            </span>
            <Button size="sm" onClick={() => actions?.onQuery('')}>
              <X size={14} aria-hidden />
              {t('tools.showAll')}
            </Button>
          </>
        ) : null}
        <span className="fw-fs-grow" />
        {view === 'chart' && tree && tree.roots.length > 0 ? (
          <span className="fw-fs-zoom">
            <Button size="sm" onClick={fit}>
              <Maximize2 size={14} aria-hidden />
              {t('tools.fit')}
            </Button>
            <Button size="sm" variant="quiet" className="icon" aria-label={t('tools.smaller')} title={t('tools.smaller')} disabled={zoom <= ZOOM.min} onClick={() => setZoom((value) => zoomBy(value, -ZOOM.step))}>
              <Minus size={14} aria-hidden />
            </Button>
            <span className="fw-fs-zoom-n" aria-live="polite">
              {zoom}%
            </span>
            <Button size="sm" variant="quiet" className="icon" aria-label={t('tools.bigger')} title={t('tools.bigger')} disabled={zoom >= ZOOM.max} onClick={() => setZoom((value) => zoomBy(value, ZOOM.step))}>
              <Plus size={14} aria-hidden />
            </Button>
          </span>
        ) : null}
        {tree && tree.order.some((node) => node.children.length > 0) ? (
          <Button size="sm" onClick={() => actions?.onOpenAll(anyShut)}>
            <Layers size={14} aria-hidden />
            {t(anyShut ? 'tools.openAll' : 'tools.closeAll')}
          </Button>
        ) : null}
      </div>

      {model.state === 'reading' ? (
        <div className="fw-fs-skel" aria-busy="true">
          <Skeleton height={72} />
          <Skeleton height={72} />
        </div>
      ) : model.state === 'failed' || !tree ? (
        <Banner
          tone="danger"
          title={t('failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : tree.roots.length === 0 ? (
        <p className="fw-fs-quiet">{t('empty')}</p>
      ) : view === 'chart' ? (
        <div className="fw-fs-chart" ref={chart} tabIndex={0} aria-label={t('tools.chartLabel')}>
          <ul className="fw-fs-tree" ref={treeBox} style={zoom === 100 ? undefined : ({ zoom: zoom / 100 } as CSSProperties)}>
            {tree.roots.map((node) => (
              <ChartNode key={node.unit.id} node={node} model={model} actions={actions} hits={hits} finding={finding} />
            ))}
          </ul>
        </div>
      ) : (
        <ul className="fw-fs-list">
          {listRowsOf(tree, model.shut, finding).map((node) => (
            <ListRow key={node.unit.id} node={node} model={model} actions={actions} hit={hits.has(node.unit.id)} />
          ))}
        </ul>
      )}

      {tree && tree.loose.length > 0 ? (
        <section className="fw-fs-sec t-yellow" aria-label={t('loose.title')}>
          <header className="fw-fs-sec-h">
            <span className="fw-fs-sec-i" aria-hidden>
              <User size={16} />
            </span>
            <h2 className="fw-fs-h2">{t('loose.title')}</h2>
            <span className="fw-fs-sec-n">{tree.loose.length}</span>
          </header>
          {model.manage ? <p className="fw-fs-sec-a">{t('loose.hint')}</p> : null}
          <ul className="fw-fs-faces">
            {tree.loose.map((row) => (
              <li key={row.employeeId}>
                <PersonChip row={row} model={model} actions={actions} full />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="fw-fs-quiet fw-fs-privacy">
        <ShieldCheck size={14} aria-hidden />
        {t('privacy')}
      </p>
    </div>
  )
}

/** Drag and drop: a card or a face starts a drag; a unit takes the drop; the model says what it asks (the Move window). */
function useDrop(model: StructureViewModel, actions: StructureViewActions | undefined, unitId: string) {
  const [over, setOver] = useState(false)
  if (!model.manage) return { over: false, props: {} }
  return {
    over,
    props: {
      onDragOver: (event: DragEvent) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (!over) setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        event.preventDefault()
        event.stopPropagation()
        setOver(false)
        const drag = dragOf(event.dataTransfer.getData('text/plain'))
        if (drag) actions?.onDrop(drag, unitId)
      },
    },
  }
}

const dragProps = (manage: boolean, drag: Drag) =>
  manage
    ? {
        draggable: true,
        onDragStart: (event: DragEvent) => {
          event.stopPropagation()
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', dragText(drag))
        },
      }
    : {}

function ChartNode({ node, model, actions, hits, finding }: { node: UnitNode; model: StructureViewModel; actions?: StructureViewActions; hits: ReadonlySet<string>; finding: boolean }): ReactElement {
  const shut = !finding && model.shut.has(node.unit.id)
  return (
    <li className="fw-fs-node">
      <UnitCard node={node} model={model} actions={actions} hit={hits.has(node.unit.id)} />
      {node.children.length > 0 && !shut ? (
        <ul className="fw-fs-kids">
          {node.children.map((kid) => (
            <ChartNode key={kid.unit.id} node={kid} model={model} actions={actions} hits={hits} finding={finding} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/** "4 people · 1 unit" (prototype orgNode's count: the people in it and under it, the units right under it). */
function useCountOf() {
  const t = useT(STRUCTURE_NS)
  return (node: UnitNode) => [t('head.people', { count: node.total }), ...(node.children.length ? [t('head.units', { count: node.children.length })] : [])].join(' · ')
}

function UnitCard({ node, model, actions, hit }: { node: UnitNode; model: StructureViewModel; actions?: StructureViewActions; hit: boolean }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const countOf = useCountOf()
  const drop = useDrop(model, actions, node.unit.id)
  const unit = node.unit
  const faces = node.here.filter((row) => !row.isLeader)
  const shown = faces.slice(0, faces.length > 4 ? 3 : 4)
  const shut = model.shut.has(unit.id)
  const kind = unit.takesOrders ? t('unit.team') : unit.kindWord
  const leader = unit.leader ? (node.here.find((row) => row.employeeId === unit.leader!.employeeId) ?? null) : null
  return (
    <div className={`fw-fs-card${unit.takesOrders ? ' is-team' : ''}${hit ? ' is-hit' : ''}${drop.over ? ' is-over' : ''}`} {...drop.props} {...dragProps(model.manage && unit.parentId !== null, { kind: 'unit', id: unit.id })}>
      <Link className="fw-fs-card-main" href={structureHref(model.path, { unit: unit.id })} title={[unit.name, kind, unit.takesOrders ? t('unit.takesOrders') : null, countOf(node)].filter(Boolean).join(' · ')}>
        <PeoplePicture source={sourceOfPicture(unit.name, unit.picture, 'team')} nameBeside />
        <span className="fw-fs-card-t">
          <span className="fw-fs-card-name">{unit.name}</span>
          <span className="fw-fs-card-sub">{countOf(node)}</span>
        </span>
      </Link>
      {unit.leader ? (
        <span className="fw-fs-lead" {...dragProps(model.manage, { kind: 'person', id: unit.leader.employeeId })}>
          <Link className="fw-fs-lead-l" href={structureHref(model.path, { person: unit.leader.employeeId })} title={[unit.leader.name, leader ? roleShown(leader, locale) : null, t('unit.leadsShort')].filter(Boolean).join(' · ')}>
            <PeoplePicture source={sourceOfPicture(unit.leader.name, leader?.picture ?? null, 'person')} size="sm" nameBeside />
            <b className="fw-fs-lead-n">{unit.leader.name}</b>
            <small className="fw-fs-lead-w">{t('unit.leadsShort')}</small>
          </Link>
        </span>
      ) : (
        <span className="fw-fs-lead is-none">
          <User size={14} aria-hidden />
          <span>{t('unit.noLeader')}</span>
        </span>
      )}
      <span className="fw-fs-card-foot">
        {shown.length > 0 ? (
          <ul className="fw-fs-faces" aria-label={t('unit.peopleOf', { unit: unit.name })}>
            {shown.map((row) => (
              <li key={row.employeeId}>
                <PersonChip row={row} model={model} actions={actions} named={faces.length <= NAMED_FACES} />
              </li>
            ))}
            {faces.length > shown.length ? (
              <li>
                <Link className="fw-fs-more" href={structureHref(model.path, { unit: unit.id, tab: 'people' })}>
                  {t('unit.more', { count: faces.length - shown.length })}
                </Link>
              </li>
            ) : null}
          </ul>
        ) : null}
        <span className="fw-fs-grow" />
        {model.manage ? <UnitButtons node={node} actions={actions} addPerson={model.addPerson} move={false} /> : null}
        {node.children.length > 0 ? (
          <Button size="xs" variant="quiet" className="icon" aria-expanded={!shut} aria-label={t(shut ? 'unit.show' : 'unit.hide', { unit: unit.name })} title={t(shut ? 'unit.show' : 'unit.hide', { unit: unit.name })} onClick={() => actions?.onToggle(unit.id)}>
            {shut ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
          </Button>
        ) : null}
      </span>
    </div>
  )
}

function UnitButtons({ node, actions, addPerson, move }: { node: UnitNode; actions?: StructureViewActions; addPerson: boolean; move: boolean }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const unit = node.unit
  return (
    <span className="fw-fs-unit-acts">
      {unit.takesOrders ? null : (
        <Button size="xs" variant="quiet" className="icon" aria-label={t('unit.newUnder', { unit: unit.name })} title={t('unit.newUnder', { unit: unit.name })} onClick={() => actions?.onNewUnit(unit.id)}>
          <Plus size={16} aria-hidden />
        </Button>
      )}
      {addPerson ? (
        <Button size="xs" variant="quiet" className="icon" aria-label={t('unit.addPersonTo', { unit: unit.name })} title={t('unit.addPersonTo', { unit: unit.name })} onClick={() => actions?.onAddPerson(unit.id)}>
          <UserCheck size={16} aria-hidden />
        </Button>
      ) : null}
      {move && unit.parentId !== null ? (
        <Button size="xs" variant="quiet" className="icon" aria-label={t('unit.moveOne', { unit: unit.name })} title={t('unit.moveOne', { unit: unit.name })} onClick={() => actions?.onMove({ kind: 'unit', id: unit.id })}>
          <ArrowRightLeft size={16} aria-hidden />
        </Button>
      ) : null}
    </span>
  )
}

function ListRow({ node, model, actions, hit }: { node: UnitNode; model: StructureViewModel; actions?: StructureViewActions; hit: boolean }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const drop = useDrop(model, actions, node.unit.id)
  const unit = node.unit
  const shut = model.shut.has(unit.id)
  return (
    <li className={`fw-fs-row${hit ? ' is-hit' : ''}${drop.over ? ' is-over' : ''}`} style={{ '--fw-fs-d': node.depth } as CSSProperties} {...drop.props}>
      {node.children.length > 0 ? (
        <Button size="xs" variant="quiet" className="icon" aria-expanded={!shut} aria-label={t(shut ? 'unit.show' : 'unit.hide', { unit: unit.name })} onClick={() => actions?.onToggle(unit.id)}>
          {shut ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
        </Button>
      ) : (
        <span className="fw-fs-row-sp" aria-hidden />
      )}
      <Link className="fw-fs-row-main" href={structureHref(model.path, { unit: unit.id })}>
        <PeoplePicture source={sourceOfPicture(unit.name, unit.picture, 'team')} nameBeside />
        <span className="fw-fs-card-t">
          <span className="fw-fs-card-name">{unit.name}</span>
          <span className="fw-fs-card-sub">{[unit.takesOrders ? t('unit.team') : unit.kindWord, unit.leader ? unit.leader.name : t('unit.noLeaderLower'), t('head.people', { count: node.total })].filter(Boolean).join(' · ')}</span>
        </span>
      </Link>
      {model.manage ? <UnitButtons node={node} actions={actions} addPerson={model.addPerson} move /> : null}
    </li>
  )
}

/** So few people in a unit stand on its card by name; more of them by their letters. */
const NAMED_FACES = 2

function PersonChip({ row, model, actions, full = false, named = false }: { row: PersonRow; model: StructureViewModel; actions?: StructureViewActions; full?: boolean; /** Their name beside the picture, and nothing else. */ named?: boolean }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const role = roleShown(row, locale)
  const said = [row.name, role].filter(Boolean).join(' · ')
  return (
    <span className="fw-fs-person" {...dragProps(model.manage, { kind: 'person', id: row.employeeId })}>
      <Link className={`fw-fs-person-l${full ? ' is-full' : ''}`} href={structureHref(model.path, { person: row.employeeId })} title={said} aria-label={said}>
        <PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} size="sm" nameBeside />
        {full ? (
          <>
            <span className="fw-fs-person-n">{row.name}</span>
            {role ? <span className="fw-fs-ptag">{role}</span> : null}
          </>
        ) : named ? (
          <span className="fw-fs-person-n">{row.name}</span>
        ) : null}
      </Link>
      {full && model.manage ? (
        <Button size="xs" variant="quiet" className="icon" aria-label={t('person.moveOne', { name: row.name })} title={t('person.moveOne', { name: row.name })} onClick={() => actions?.onMove({ kind: 'person', id: row.employeeId })}>
          <ArrowRightLeft size={14} aria-hidden />
        </Button>
      ) : null}
    </span>
  )
}
