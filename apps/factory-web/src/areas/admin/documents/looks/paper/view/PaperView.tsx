'use client'

import { useCallback, useState, type CSSProperties, type ReactNode } from 'react'
import { pageLabel } from '@nexus/factory-domain/documents/compose'
import { fittedSize, NUMBER_COLUMNS, TOTALS_GAP, type ArrangedCell, type ArrangedPaper, type ArrangedRow, type Content, type PictureBox, type TextLine } from '@nexus/factory-domain/documents/look/arrange'
import { LINE_EM, LINE_GAP, PAGE, type Type } from '@nexus/factory-domain/documents/look/theme'
import type { PictureSrc } from '../on-screen'
import '../paper.css'

/**
 * A paper drawn on the screen from its arrangement (factory-domain documents/look/arrange.ts), as the PDF painter draws it (apps/
 * factory-api platform/documents/pdf.ts): the same sizes in points, scaled to the width it is given. One long page: where a page ends
 * is the PDF's to say. The colours here are the paper's own, never the app's (a paper is white in the dark theme too).
 */

/** Points of the paper, at the size it is drawn (`--pt`, paper.css). */
export const pt = (points: number): string => `calc(${Math.round(points * 100) / 100} * var(--pt))`
const ALIGN = { LEFT: 'left', CENTRE: 'center', RIGHT: 'right' } as const
/** The room inside a band, above and under what stands on it (pdf.ts BAND_PAD), and the foot's (FOOT_END). */
const BAND_PAD = 18
const FOOT_END = 20

const lead = (size: number, letters: ArrangedPaper['letters']): string => pt(size * LINE_EM[letters] + LINE_GAP)

export interface PaperParts {
  readonly paper: ArrangedPaper
  readonly pictureSrc: PictureSrc
}

/** The white sheet: everything on it is sized in points of its width. */
export function PaperPage({ paper, children, className }: { readonly paper: ArrangedPaper; readonly children?: ReactNode; readonly className?: string }) {
  return (
    <div className={['fw-lkp', className].filter(Boolean).join(' ')}>
      <div className={`fw-lkp-page ${paper.letters === 'BOOK' ? 'book' : 'inter'}`} style={{ minHeight: pt(PAGE.height), padding: `${pt(paper.edge)} ${pt(paper.edge)} ${pt(FOOT_END)}`, color: paper.theme.text }}>
        {children}
      </div>
    </div>
  )
}

/** A whole paper to look at: one picture for a screen reader, its name in `label`. */
export function PaperView({ paper, pictureSrc, label }: PaperParts & { readonly label: string }) {
  return (
    <div role="img" aria-label={label}>
      <div aria-hidden>
        <PaperPage paper={paper}>
          <RowsView paper={paper} pictureSrc={pictureSrc} rows={paper.top} first />
          <SheetView paper={paper} />
          <RowsView paper={paper} pictureSrc={pictureSrc} rows={paper.after} />
          <FootView paper={paper}>
            <RowsView paper={paper} pictureSrc={pictureSrc} rows={paper.foot} foot />
          </FootView>
        </PaperPage>
      </div>
    </div>
  )
}

function RowsView({ rows, first = false, foot = false, ...parts }: PaperParts & { readonly rows: readonly ArrangedRow[]; readonly first?: boolean; readonly foot?: boolean }) {
  return (
    <>
      {rows.map((row, index) => (
        <RowFrame key={row.id} paper={parts.paper} row={row} atTop={first && index === 0} foot={foot}>
          {row.cells.map((cell) => (
            <CellFrame key={cell.id} cell={cell}>
              <ContentView {...parts} cell={cell} />
            </CellFrame>
          ))}
        </RowFrame>
      ))}
    </>
  )
}

/** Room that takes all that is left of the page stands in a row of its own. */
export const isFill = (row: Pick<ArrangedRow, 'cells'>): boolean => row.cells.length === 1 && row.cells[0]!.content?.type === 'space' && row.cells[0]!.content.height === 'FILL'

/** A row on twelve steps; a band goes to the edges of the page. */
export function RowFrame({ paper, row, atTop, foot = false, children }: { readonly paper: ArrangedPaper; readonly row: Pick<ArrangedRow, 'band' | 'cells' | 'gapAfter'>; readonly atTop: boolean; readonly foot?: boolean; readonly children?: ReactNode }) {
  const style: CSSProperties = { columnGap: pt(paper.theme.gapCell), marginBottom: foot || isFill(row) ? 0 : pt(row.gapAfter) }
  if (row.band) {
    const out = `calc(-1 * ${pt(paper.edge)})`
    Object.assign(style, { background: paper.colour, color: paper.inkOnMine, marginLeft: out, marginRight: out, padding: `${pt(BAND_PAD)} ${pt(paper.edge)}`, alignItems: 'center', ...(atTop ? { marginTop: out } : {}) })
  }
  return (
    <div className={`fw-lkp-row${isFill(row) ? ' fill' : ''}`} style={style}>
      {children}
    </div>
  )
}

export function CellFrame({ cell, children }: { readonly cell: Pick<ArrangedCell, 'at' | 'span'>; readonly children?: ReactNode }) {
  return (
    <div className="fw-lkp-cell" style={{ gridColumn: `${cell.at + 1} / span ${cell.span}` }}>
      {children}
    </div>
  )
}

export function FootView({ paper, children }: { readonly paper: ArrangedPaper; readonly children?: ReactNode }) {
  return (
    <div className="fw-lkp-foot" style={{ borderTop: `${pt(0.4)} solid ${paper.theme.rule}`, paddingTop: pt(6) }}>
      {children}
    </div>
  )
}

function Line({ line, letters, align }: { readonly line: TextLine; readonly letters: ArrangedPaper['letters']; readonly align: 'left' | 'center' | 'right' }) {
  return (
    <div
      className={`fw-lkp-line${line.oneLine ? ' one' : ''}`}
      style={{ fontSize: pt(line.size), lineHeight: lead(line.size, letters), marginTop: line.before ? pt(line.before) : undefined, color: line.ink, fontWeight: line.bold ? 700 : 400, fontStyle: line.italic ? 'italic' : undefined, textAlign: align }}
    >
      {line.text.trim() === '' ? ' ' : line.text}
      {line.value !== undefined && <b> {line.value}</b>}
    </div>
  )
}

function Lines({ lines, letters, align }: { readonly lines: readonly TextLine[]; readonly letters: ArrangedPaper['letters']; readonly align: 'left' | 'center' | 'right' }) {
  return (
    <>
      {lines.map((line, index) => (
        <Line key={index} line={line} letters={letters} align={align} />
      ))}
    </>
  )
}

/** A picture at its height, no wider than its place; its proportions are known once the browser has it. */
function Picture({ picture, src, align }: { readonly picture: PictureBox; readonly src: string | null; readonly align: 'left' | 'center' | 'right' }) {
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(null)
  const read = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth > 0) setSize((known) => known ?? { width: image.naturalWidth, height: image.naturalHeight })
  }, [])
  if (!src) return null
  const wide = size ? (picture.height * size.width) / size.height : null
  // The logo above a company's name is never made bigger than it is (its own points); the others fill their height.
  const width = wide === null ? null : picture.maxWidth === null ? wide : Math.min(wide, picture.maxWidth, size!.width)
  return (
    <div className="fw-lkp-picture" style={{ textAlign: align }}>
      {/* A stored file of the company at the size the look gives it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={read}
        src={src}
        alt=""
        // The browser's own pull of a picture would end the designer's.
        draggable={false}
        onLoad={(event) => read(event.currentTarget)}
        className={picture.plate ? 'plate' : undefined}
        style={{ ...(width === null ? { height: pt(picture.height) } : { width: `min(100%, ${pt(width)})`, aspectRatio: `${size!.width} / ${size!.height}` }), ...(picture.plate ? { padding: pt(4) } : {}) }}
      />
    </div>
  )
}

/** What stands in one cell; nothing for a thing with nothing to say on this paper. */
export function ContentView({ paper, pictureSrc, cell }: PaperParts & { readonly cell: ArrangedCell }) {
  const { content } = cell
  const align = ALIGN[cell.align]
  const { letters, theme } = paper
  if (!content) return null
  switch (content.type) {
    case 'words':
      return (
        <div style={frameOf(content)}>
          {content.picture && (
            <div style={{ marginBottom: pt(6) }}>
              <Picture picture={content.picture} src={pictureSrc(content.picture.source)} align={align} />
            </div>
          )}
          <Lines lines={content.lines} letters={letters} align={align} />
        </div>
      )
    case 'boxes':
      return (
        <div className="fw-lkp-boxes" style={{ gap: pt(10) }}>
          {content.blocks.map((lines, index) => (
            <div key={index} style={{ border: `${pt(0.6)} solid ${theme.rule}`, padding: pt(6) }}>
              <Lines lines={lines} letters={letters} align="left" />
            </div>
          ))}
        </div>
      )
    case 'facts':
      return <Facts paper={paper} content={content} />
    case 'totals':
      return <Totals paper={paper} content={content} align={align} />
    case 'notices':
      return (
        <div className="fw-lkp-notices" style={{ gap: pt(theme.notice.gap) }}>
          {content.notices.map((notice, index) => (
            <div key={index} style={{ border: `${pt(theme.notice.line)} solid ${theme.text}`, padding: `${pt(theme.notice.pad)} ${pt(6)}` }}>
              <Line line={notice} letters={letters} align="left" />
            </div>
          ))}
        </div>
      )
    case 'signatures':
      return (
        <div className="fw-lkp-boxes" style={{ gap: pt(12), minHeight: pt(60), paddingTop: pt(40) }}>
          {content.captions.map((caption, index) => (
            <div key={index} style={{ borderTop: `${pt(0.6)} solid ${theme.text}`, paddingTop: pt(3) }}>
              <Line line={caption} letters={letters} align="center" />
            </div>
          ))}
        </div>
      )
    case 'picture':
      return <Picture picture={content.picture} src={pictureSrc(content.picture.source)} align={align} />
    case 'rule':
      return <div style={{ height: pt(content.width), background: content.ink }} />
    case 'space':
      return <div style={content.height === 'FILL' ? undefined : { height: pt(content.height) }} />
    case 'page':
      return <Line line={{ ...content.line, text: pageLabel(content.template, 1, 1) }} letters={letters} align={align} />
  }
}

function frameOf(content: Extract<Content, { type: 'words' }>): CSSProperties | undefined {
  if (content.frame === 'BOX') return { border: `${pt(0.6)} solid ${content.frameInk}`, padding: pt(6), height: '100%' }
  if (content.frame === 'BAR') return { borderLeft: `${pt(2.4)} solid ${content.frameInk}`, paddingLeft: pt(6.6) }
  return undefined
}

function Facts({ paper, content }: { readonly paper: ArrangedPaper; readonly content: Extract<Content, { type: 'facts' }> }) {
  const { frame, pad, top, bottom } = paper.theme.facts
  const { rule } = paper.theme
  const line = (points: number) => `${pt(points)} solid ${rule}`
  const outer: CSSProperties = frame === 'BOX' ? { border: line(0.7), borderRadius: pt(2) } : frame === 'LINES' ? { borderTop: line(0.7), borderBottom: line(0.7) } : {}
  return (
    <div style={outer}>
      {content.rows.map((facts, at) => (
        <div key={at} className="fw-lkp-facts" style={{ gridTemplateColumns: `repeat(${content.fixed ?? facts.length}, minmax(0, 1fr))`, borderTop: frame !== 'CELLS' && at > 0 ? line(0.4) : undefined }}>
          {facts.map((fact, index) => (
            <div key={index} style={{ padding: `${pt(top)} ${pt(pad)} ${pt(bottom)}`, ...(frame === 'CELLS' ? { border: line(0.4) } : index > 0 ? { borderLeft: line(0.6) } : {}) }}>
              <Line line={fact.label} letters={paper.letters} align="left" />
              <Line line={fact.value} letters={paper.letters} align="left" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function inkOf(paper: ArrangedPaper, type: Type): string {
  return type.mine ? paper.inkMine : type.muted ? paper.theme.muted : paper.theme.text
}

function Totals({ paper, content, align }: { readonly paper: ArrangedPaper; readonly content: Extract<Content, { type: 'totals' }>; readonly align: 'left' | 'center' | 'right' }) {
  const { totals } = paper.theme
  const over = totals.rule === 'OVER'
  return (
    // The totals stand at the right edge of their cell unless the look puts them in its middle.
    <div style={{ width: `min(100%, ${pt(content.width)})`, marginLeft: 'auto', marginRight: align === 'center' ? 'auto' : undefined }}>
      {content.rows.map((row, index) => (
        // As the PDF paints it: the label takes the lines it needs, the amount stands whole on the first; the row grows with the label.
        <div
          key={index}
          className="fw-lkp-total"
          style={{
            gap: pt(TOTALS_GAP),
            fontSize: pt(row.size),
            lineHeight: lead(row.size, paper.letters),
            color: row.ink,
            paddingBottom: pt(Math.max(0, row.height - (row.strong && over ? 6 : 0) - (row.size * LINE_EM[paper.letters] + LINE_GAP))),
            ...(row.strong && over ? { borderTop: `${pt(1.4)} solid ${content.ruleInk}`, paddingTop: pt(4.6) } : {}),
            ...(row.strong && !over ? { borderBottom: `${pt(0.4)} solid ${content.ruleInk}` } : {}),
          }}
        >
          <span style={{ fontWeight: row.bold ? 700 : 400 }}>{row.label}</span>
          <b>{row.value}</b>
        </div>
      ))}
      <Lines lines={content.reasons} letters={paper.letters} align="left" />
    </div>
  )
}

/**
 * The lines. The designer puts its column letters above the names (`letters`: one cell per column) and marks a column (`marked`), and
 * draws a cell of its own where a person writes (`cellOf`: null for the paper's own text).
 */
export function SheetView({ paper, letters, marked = null, cellOf }: { readonly paper: ArrangedPaper; readonly letters?: ReactNode; readonly marked?: string | null; readonly cellOf?: (row: number, key: string) => ReactNode | null }) {
  const { sheet, theme } = paper
  const { sheet: look } = theme
  const padX = pt(look.padX)
  const head: CSSProperties = {
    ...(look.headFill === 'MINE' ? { background: paper.colour, color: paper.inkOnMine } : look.headFill === 'SHADE' ? { background: theme.shade } : { borderBottom: `${pt(1.2)} solid ${theme.text}` }),
    fontSize: pt(look.head.size),
    lineHeight: lead(look.head.size, paper.letters),
  }
  const rule = `${pt(look.rule)} solid ${theme.rule}`
  const count = sheet.columns.length
  const quantity = sheet.columns.findIndex((column) => column.key === 'quantity')
  const mark = (key: string): string | undefined => (marked === key ? 'marked' : undefined)
  const extra = (id: string, label: string, value: string, place: number) => (
    <tr key={id} style={{ borderBottom: rule, fontSize: pt(look.cell.size), lineHeight: lead(look.cell.size, paper.letters) }}>
      {place > 0 && (
        <th scope="row" colSpan={place} style={{ padding: `${pt(look.padTop)} ${padX}`, textAlign: 'right' }}>
          {label}
        </th>
      )}
      <td className={mark(sheet.columns[place]!.key)} style={{ padding: `${pt(look.padTop)} ${padX}`, textAlign: sheet.columns[place]!.align, fontWeight: 700 }}>
        {place === 0 ? `${label} ${value}` : value}
      </td>
      {sheet.columns.slice(place + 1).map((column) => (
        <td key={column.key} className={mark(column.key)} />
      ))}
    </tr>
  )
  return (
    <table className="fw-lkp-sheet" style={{ marginBottom: pt(look.gapAfter) }}>
      <colgroup>
        {sheet.columns.map((column) => (
          <col key={column.key} style={{ width: `${column.width / 10}%` }} />
        ))}
      </colgroup>
      <thead>
        {letters && <tr className="fw-lkp-letters">{letters}</tr>}
        <tr style={head}>
          {sheet.columns.map((column) => (
            <th key={column.key} scope="col" className={mark(column.key)} style={{ padding: `${pt(look.headPad)} ${padX}`, textAlign: column.align }}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.flatMap((row, at) => [
          <tr key={at} style={{ borderBottom: rule, background: sheet.stripes && at % 2 === 1 ? theme.stripe : undefined }}>
            {row.cells.map((cell, index) => {
              const column = sheet.columns[index]!
              const type = index === sheet.main ? look.main : look.cell
              const number = NUMBER_COLUMNS.includes(column.key)
              const size = number ? fittedSize(type.size, cell, ((PAGE.width - 2 * paper.edge) * column.width) / 1000 - 2 * look.padX) : type.size
              return (
                <td key={column.key} className={mark(column.key)} style={{ padding: `${pt(look.padTop)} ${padX} ${pt(look.padBottom)}`, textAlign: column.align, verticalAlign: 'middle', whiteSpace: number ? 'nowrap' : undefined, fontSize: pt(size), lineHeight: lead(size, paper.letters), fontWeight: type.bold ? 700 : 400, color: inkOf(paper, type) }}>
                  {cellOf?.(at, column.key) ?? cell}
                  {index === sheet.main && row.detail && (
                    <div style={{ fontSize: pt(look.detail.size), lineHeight: lead(look.detail.size, paper.letters), fontWeight: 400, color: inkOf(paper, look.detail) }}>{row.detail}</div>
                  )}
                </td>
              )
            })}
          </tr>,
          ...sheet.sums.filter((sum) => sum.after === at).map((sum, index) => extra(`sum-${at}-${index}`, sum.label, sum.value, count - 1)),
        ])}
        {sheet.count && extra('count', sheet.count.label, sheet.count.value, quantity < 0 ? count - 1 : quantity)}
      </tbody>
    </table>
  )
}
