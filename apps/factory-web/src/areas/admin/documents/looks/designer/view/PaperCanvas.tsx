'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { Lock, Plus } from 'lucide-react'
import type { ArrangedCell, ArrangedPaper, ArrangedRow } from '@nexus/factory-domain/documents/look/arrange'
import { DESIGN_LIMITS, type Part, type Row, type ThingOf } from '@nexus/factory-domain/documents/look/design'
import { isOwnColumn } from '@nexus/factory-domain/documents/look/papers'
import { LINE_EM, LINE_GAP, POINTS_PER_MM } from '@nexus/factory-domain/documents/look/theme'
import { Menu } from '@nexus/ui/components'
import { useT } from '../../../../../../lib/i18n/provider'
import type { PictureSrc } from '../../paper/on-screen'
import { CellFrame, ContentView, FootView, PaperPage, pt, RowFrame, SheetView } from '../../paper/view/PaperView'
import { addColumn, changeThing, columnLetter, mayAddOwn, moveColumn, nudgeThing, offeredColumns, ownColumnKey, placeOf, pullEdge, sheetOf, shownRows, shownWords, spanThing, takeColumn, takeOff, typedWords, valuesFor } from '../model'
import { columnAt } from '../pull'
import type { DesignerActions, DesignerModel } from '../state'
import { pullAlong, type Pull, type Pulled } from '../use-pull'
import { useThingWords } from './words'

export interface CanvasProps {
  readonly model: DesignerModel
  readonly actions?: DesignerActions
  readonly arranged: ArrangedPaper
  readonly pictureSrc: PictureSrc
  readonly paperRef: RefObject<HTMLDivElement | null>
  readonly pull: Pull | null
  readonly onPull: (event: ReactPointerEvent, what: Pulled, onPress?: () => void) => void
  readonly mayChange: boolean
  /** The words being written on the paper: the panel's "Put in…" writes at their caret. */
  readonly wordsRef: RefObject<HTMLTextAreaElement | null>
}

/**
 * The paper of the designer: drawn as it prints, each thing in a dashed box to press, pull, or move with the keys (Tab goes from thing
 * to thing, Alt with an arrow moves it, Delete takes it off), the lines under their letters A, B, C. A press opens the thing in the
 * panel; words are written where they stand.
 */
export function PaperCanvas(props: CanvasProps) {
  const t = useT('admin-looks')
  const { model, arranged, paperRef, pull } = props
  const { design, paper } = model
  return (
    <div className="fw-lkd-desk">
      <div className="fw-lkd-parts" aria-hidden>
        <span>{t('part.top')}</span>
        <span>{t('part.lines')}</span>
        <span>{t('part.after')}</span>
        <span>{t('part.foot')}</span>
      </div>
      <div className="fw-lkd-paper" ref={paperRef} onClick={(event) => event.target instanceof Element && !event.target.closest('[data-lk-thing],[data-lk-sheet]') && props.actions?.onSelect?.(null)}>
        <PaperPage paper={arranged}>
          <PartRows {...props} part="top" rows={shownRows(design, 'top', paper)} drawn={arranged.top} />
          <Sheet {...props} />
          <PartRows {...props} part="after" rows={shownRows(design, 'after', paper)} drawn={arranged.after} />
          <FootView paper={arranged}>
            <PartRows {...props} part="foot" rows={shownRows(design, 'foot', paper)} drawn={arranged.foot} />
          </FootView>
        </PaperPage>
      </div>
      {pull?.landing && <div className="fw-lkd-bar" style={{ left: pull.landing.bar.left, top: pull.landing.bar.top, width: pull.landing.bar.width, height: pull.landing.bar.height }} aria-hidden />}
      {pull && (
        <div className={`fw-lkd-ghost${pull.landing ? '' : ' no'}`} style={{ left: pull.x + 12, top: pull.y + 10 }} aria-hidden>
          <GhostWords what={pull.what} model={model} />
          <b>{pull.landing ? t('pull.here') : t('pull.no')}</b>
        </div>
      )}
    </div>
  )
}

function GhostWords({ what, model }: { what: Pulled; model: DesignerModel }) {
  const words = useThingWords()
  const place = what.kind === 'thing' ? placeOf(model.design, model.paper, what.id) : null
  return <span>{what.kind === 'tool' ? words.kind(what.tool) : place ? words.kind(place.cell.thing.kind) : ''}</span>
}

function PartRows({ part, rows, drawn, ...props }: CanvasProps & { readonly part: Part; readonly rows: readonly Row[]; readonly drawn: readonly ArrangedRow[] }) {
  const { arranged } = props
  return (
    <div className={`fw-lkd-part ${part}`} data-lk-part={part}>
      {rows.map((row, index) => {
        const shown = drawn.find((candidate) => candidate.id === row.id)
        // A row with nothing to say on this paper is left out when it prints; here it can still be seen and moved.
        const frame = shown ?? { id: row.id, band: row.band === true, gapAfter: arranged.theme.gapRow, cells: row.cells.map((cell): ArrangedCell => ({ id: cell.thing.id, kind: cell.thing.kind, locked: false, at: cell.at, span: cell.span, align: cell.thing.align ?? 'LEFT', content: null })) }
        return (
          <div key={row.id} className={frame.cells.length === 1 && frame.cells[0]!.content?.type === 'space' && frame.cells[0]!.content.height === 'FILL' ? 'fw-lkd-row fill' : 'fw-lkd-row'} data-lk-row={row.id} data-part={part} data-index={index}>
            <RowFrame paper={arranged} row={frame} atTop={part === 'top' && index === 0} foot={part === 'foot'}>
              {frame.cells.map((cell) => (
                <CellFrame key={cell.id} cell={cell}>
                  <ThingBox {...props} part={part} row={row} cell={cell} />
                </CellFrame>
              ))}
            </RowFrame>
          </div>
        )
      })}
    </div>
  )
}

const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const

function ThingBox({ model, actions, arranged, pictureSrc, pull, onPull, mayChange, wordsRef, part, row, cell }: CanvasProps & { readonly part: Part; readonly row: Row; readonly cell: ArrangedCell }) {
  const t = useT('admin-looks')
  const words = useThingWords()
  const { design, paper, selected } = model
  const box = useRef<HTMLDivElement>(null)
  const thing = row.cells.find((candidate) => candidate.thing.id === cell.id)!.thing
  const on = selected?.kind === 'thing' && selected.id === cell.id
  const writing = on && mayChange && thing.kind === 'text'
  const pulled = pull?.what.kind === 'thing' && pull.what.id === cell.id
  const name = words.kind(thing.kind)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      actions?.onSelect?.({ kind: 'thing', id: cell.id })
      return
    }
    if (!mayChange) return
    const way = ARROWS[event.key as keyof typeof ARROWS]
    if (way && event.altKey) {
      event.preventDefault()
      const next = nudgeThing(design, paper, cell.id, way)
      actions?.onDesign?.(next.design)
      actions?.onSelect?.({ kind: 'thing', id: next.id })
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      const next = takeOff(design, paper, cell.id)
      if (next === design) return
      actions?.onDesign?.(next)
      actions?.onSelect?.(null)
    }
  }

  const pullCorner = (event: ReactPointerEvent) => {
    const base = design
    const wide = box.current?.closest('.fw-lkp-row')?.getBoundingClientRect().width ?? 1
    const size = (box.current?.closest('.fw-lkp')?.getBoundingClientRect().width ?? 595) / 595.28
    const span = row.cells.find((candidate) => candidate.thing.id === cell.id)!.span
    pullAlong(
      event,
      ({ x, y }) => {
        if (thing.kind === 'logo' || thing.kind === 'picture') {
          const { min, max } = DESIGN_LIMITS.pictureMm
          actions?.onDesign?.(changeThing<'logo'>(base, paper, cell.id, { height: Math.round(Math.max(min, Math.min(max, thing.height + y / size / POINTS_PER_MM))) }), 'corner')
        } else if (thing.kind === 'space' && thing.height !== 'FILL') {
          const { min, max } = DESIGN_LIMITS.spaceMm
          actions?.onDesign?.(changeThing<'space'>(base, paper, cell.id, { height: Math.round(Math.max(min, Math.min(max, thing.height + y / size / POINTS_PER_MM))) }), 'corner')
        } else actions?.onDesign?.(spanThing(base, paper, cell.id, span + Math.round((x / wide) * 12)), 'corner')
      },
      () => actions?.onSettle?.(),
    )
  }

  return (
    <div
      ref={box}
      data-lk-thing={cell.id}
      className={['fw-lkd-thing', on ? 'on' : '', pulled ? 'pulled' : '', mayChange ? '' : 'still', cell.content === null ? 'empty' : ''].filter(Boolean).join(' ')}
      role={writing ? 'group' : 'button'}
      tabIndex={0}
      aria-label={cell.locked ? t('thing.locked', { name }) : name}
      aria-pressed={writing ? undefined : on}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.target instanceof Element && event.target.closest('textarea,.fw-lkd-corner')) return
        const press = () => actions?.onSelect?.({ kind: 'thing', id: cell.id })
        if (mayChange) onPull(event, { kind: 'thing', id: cell.id }, press)
        else press()
      }}
    >
      {on && (
        <span className="fw-lkd-tag" aria-hidden>
          {cell.locked && <Lock size={10} />} {name}
        </span>
      )}
      {writing ? <WordsBox thing={thing} model={model} actions={actions} part={part} wordsRef={wordsRef} arranged={arranged} align={cell.align} band={row.band === true} /> : cell.content === null ? <Nothing>{t('thing.empty')}</Nothing> : <ContentView paper={arranged} pictureSrc={pictureSrc} cell={cell} />}
      {cell.content?.type === 'space' && <span className="fw-lkd-space">{thing.kind === 'space' && thing.height === 'FILL' ? t('space.fill') : t('space.mm', { mm: thing.kind === 'space' ? Number(thing.height) : 0 })}</span>}
      {on && mayChange && !(thing.kind === 'space' && thing.height === 'FILL') && <span className="fw-lkd-corner" onPointerDown={pullCorner} aria-hidden />}
    </div>
  )
}

const Nothing = ({ children }: { children: ReactNode }) => <span className="fw-lkd-nothing">{children}</span>

/** Words written where they stand, in the paper's language: a value of the paper is its name in brackets. */
function WordsBox({ thing, model, actions, part, wordsRef, arranged, align, band }: { thing: ThingOf<'text'>; model: DesignerModel; actions?: DesignerActions; part: Part; wordsRef: RefObject<HTMLTextAreaElement | null>; arranged: ArrangedPaper; align: ArrangedCell['align']; band: boolean }) {
  const t = useT('admin-looks')
  const { value } = useThingWords()
  const { design, paper, language } = model
  const said = shownWords(thing.words[language], value)
  const [typed, setTyped] = useState({ said, text: said })
  // Changed from outside (Undo, "Put in…", the other field): the box follows.
  const text = typed.said === said ? typed.text : said
  const ink = band ? arranged.inkOnMine : thing.ink === 'TEXT' ? arranged.theme.text : thing.ink === 'MUTED' ? arranged.theme.muted : thing.ink === 'MINE' ? arranged.inkMine : thing.ink
  const style: CSSProperties = { fontSize: pt(thing.size), lineHeight: pt(thing.size * LINE_EM[arranged.letters] + LINE_GAP), fontWeight: thing.bold ? 700 : 400, fontStyle: thing.italic ? 'italic' : undefined, textAlign: align === 'RIGHT' ? 'right' : align === 'CENTRE' ? 'center' : 'left', color: ink }
  useLayoutEffect(() => {
    const area = wordsRef.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  })
  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body || active.closest('.fw-lkd-paper')) wordsRef.current?.focus({ preventScroll: true })
    // Once, when the words are opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <textarea
      ref={wordsRef}
      className="fw-lkd-words"
      rows={1}
      style={style}
      value={text}
      maxLength={DESIGN_LIMITS.words}
      placeholder={t('text.write')}
      aria-label={t(`text.in.${language}`)}
      onChange={(event) => {
        const next = typedWords(event.target.value, valuesFor(thing, part, paper), value)
        setTyped({ said: shownWords(next, value), text: event.target.value })
        actions?.onDesign?.(changeThing<'text'>(design, paper, thing.id, { words: { ...thing.words, [language]: next } }), `words:${thing.id}`)
      }}
      onBlur={() => actions?.onSettle?.()}
    />
  )
}

// ── the lines ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Sheet({ model, actions, arranged, mayChange }: CanvasProps) {
  const t = useT('admin-looks')
  const words = useThingWords()
  const { design, paper, selected } = model
  const sheet = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState<number | null>(null)
  const { columns } = sheetOf(design, paper)
  const on = selected?.kind === 'sheet'
  const marked = on ? selected.column : null
  const letterBoxes = () => [...(sheet.current?.querySelectorAll<HTMLElement>('[data-lk-column]') ?? [])].map((element) => element.getBoundingClientRect())

  const pullLetter = (event: ReactPointerEvent, key: string) => {
    if (event.button !== 0) return
    actions?.onSelect?.({ kind: 'sheet', column: key })
    if (!mayChange) return
    const boxes = letterBoxes()
    const start = event.clientX
    let to: number | null = null
    pullAlong(
      event,
      ({ x }) => {
        if (Math.abs(x) < 5 && to === null) return
        to = columnAt(boxes, start + x)
        const left = sheet.current!.getBoundingClientRect().left
        setBar((boxes[to]?.left ?? boxes.at(-1)!.right) - left)
      },
      () => {
        setBar(null)
        if (to !== null) actions?.onDesign?.(moveColumn(design, paper, key, to))
      },
    )
    // The letter keeps the focus, so its keys work after the press.
    ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
  }

  const pullColumnEdge = (event: ReactPointerEvent, key: string) => {
    const base = design
    const wide = sheet.current?.querySelector('table')?.getBoundingClientRect().width ?? 1
    pullAlong(event, ({ x }) => actions?.onDesign?.(pullEdge(base, paper, key, (x / wide) * 1000), 'edge'), () => actions?.onSettle?.())
  }

  const onLetterKey = (event: KeyboardEvent, key: string, index: number) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      actions?.onSelect?.({ kind: 'sheet', column: key })
    } else if (mayChange && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      actions?.onDesign?.(moveColumn(design, paper, key, event.key === 'ArrowLeft' ? index - 1 : index + 2))
      actions?.onSelect?.({ kind: 'sheet', column: key })
    } else if (mayChange && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault()
      const next = takeColumn(design, paper, key)
      if (next === design) return
      actions?.onDesign?.(next)
      actions?.onSelect?.({ kind: 'sheet', column: null })
    }
  }

  // A person writes into a column of their own on the draft invoice shown: one box for each line.
  const lines = model.shown?.mayChange ? model.shown.lineKeys : null
  const cellOf = useMemo(() => {
    if (!lines) return undefined
    return (row: number, key: string): ReactNode | null => {
      const line = lines[row]
      if (!isOwnColumn(key) || line === undefined) return null
      return <input className="fw-lkd-own" value={model.words[key]?.[line] ?? ''} maxLength={200} aria-label={t('own.cell', { row: row + 1 })} onClick={(event) => event.stopPropagation()} onChange={(event) => actions?.onWords?.(key, line, event.target.value)} />
    }
  }, [actions, lines, model.words, t])

  const offered = offeredColumns(paper).filter((key) => !columns.some((column) => column.key === key))
  return (
    <div className={`fw-lkd-sheet${on ? ' on' : ''}${mayChange ? '' : ' still'}`} ref={sheet} data-lk-sheet onClick={(event) => !(event.target as Element).closest('[data-lk-column]') && !on && actions?.onSelect?.({ kind: 'sheet', column: null })}>
      <SheetView
        paper={arranged}
        marked={marked}
        cellOf={cellOf}
        letters={columns.map((column, index) => (
          <th key={column.key} scope="col" className={marked === column.key ? 'on' : undefined} data-lk-column={column.key}>
            <button type="button" className="fw-lkd-letter" aria-pressed={marked === column.key} aria-label={t('column.letter', { letter: columnLetter(index), name: words.column(column, paper, model.language) })} onPointerDown={(event) => pullLetter(event, column.key)} onKeyDown={(event) => onLetterKey(event, column.key, index)}>
              {columnLetter(index)}
            </button>
            {mayChange && index < columns.length - 1 && <span className="fw-lkd-edge" onPointerDown={(event) => pullColumnEdge(event, column.key)} aria-hidden />}
          </th>
        ))}
      />
      {bar !== null && <span className="fw-lkd-colbar" style={{ left: bar }} aria-hidden />}
      {mayChange && (offered.length > 0 || mayAddOwn(design, paper)) && (
        <Menu
          className="fw-lkd-plus"
          align="right"
          label={<Plus size={13} aria-hidden />}
          triggerProps={{ 'aria-label': t('column.add'), title: t('column.add'), className: 'nds-btn xs' }}
          items={[
            ...offered.map((key) => ({
              id: key,
              label: words.column({ key }, paper, model.language),
              onSelect: () => {
                actions?.onDesign?.(addColumn(design, paper, key))
                actions?.onSelect?.({ kind: 'sheet', column: key })
              },
            })),
            ...(mayAddOwn(design, paper)
              ? [
                  ...(offered.length > 0 ? [{ id: 'line', separator: true }] : []),
                  {
                    id: 'own',
                    label: t('column.own'),
                    onSelect: () => {
                      const key = ownColumnKey(design, paper)
                      actions?.onDesign?.(addColumn(design, paper, key, { it: '', en: '' }))
                      actions?.onSelect?.({ kind: 'sheet', column: key })
                    },
                  },
                ]
              : []),
          ]}
        />
      )}
    </div>
  )
}

