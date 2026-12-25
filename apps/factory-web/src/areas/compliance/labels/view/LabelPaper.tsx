'use client'

import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { useT } from '../../../../lib/i18n/provider'
import { paperScale, type LabelPaper, type PaperLine, type StandIn } from '../paper'

/** A line of the label. One that the screen's letters make wider than its room is pressed together to fit, as in the PDF. */
function Line({ line, inner }: { readonly line: PaperLine; readonly inner: number }) {
  const ref = useRef<SVGTextElement>(null)
  useLayoutEffect(() => {
    const text = ref.current
    if (!text) return
    text.removeAttribute('textLength')
    if (text.getComputedTextLength() > inner) text.setAttribute('textLength', String(inner))
  }, [line.text, line.size, inner])
  return (
    <text ref={ref} x={line.x} y={line.y + line.size * 0.97} fontSize={line.size} fontWeight={line.bold ? 700 : 400} lengthAdjust="spacingAndGlyphs">
      {line.text}
    </text>
  )
}

/** A stand-in mark: a dashed box with the words of what it stands for. */
function StandInMark({ mark, standIn }: { readonly mark: StandIn; readonly standIn: string }) {
  const lines = mark.kind === 'ce' ? ['CE', standIn] : mark.kind === 'pictogram' ? [...mark.text.split(' ').filter(Boolean), standIn] : mark.kind === 'qr' ? ['QR', standIn] : [mark.text]
  const size = mark.kind === 'care' ? 30 : lines.length > 2 ? 17 : 18
  const top = 50 - ((lines.length - 1) * size * 1.1) / 2
  return (
    <>
      <rect x="3" y="3" width="94" height="94" rx="6" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="9 6" />
      {lines.map((line, index) => (
        <text key={index} x="50" y={top + index * size * 1.1} textAnchor="middle" dominantBaseline="middle" fontSize={size} aria-hidden>
          {line}
        </text>
      ))}
    </>
  )
}

/** The label on its paper (white with black print, in both themes), to scale and whole. Draws. */
export function LabelPaperView({ paper, name }: { readonly paper: LabelPaper; readonly name: string }) {
  const t = useT('labels')
  return (
    <svg className="fw-lb-paper" viewBox={`0 0 ${paper.wide} ${paper.drawn}`} style={{ '--fw-lb-paper-w': `${(paper.wide / 100) * paperScale(paper)}px` } as CSSProperties} fill="currentColor" role="group" aria-label={name}>
      {paper.end === null ? null : <rect className="fw-lb-paper-over" x="0" y={paper.end} width={paper.width} height={paper.drawn - paper.end} />}
      {paper.wide === paper.width ? null : <rect className="fw-lb-paper-over" x={paper.width} y="0" width={paper.wide - paper.width} height={paper.drawn} />}
      {paper.marks.map((mark, index) => (
        <svg key={index} x={mark.x} y={mark.y} width={mark.side} height={mark.side} viewBox="0 0 100 100" role="img" aria-label={mark.words} data-kind={mark.kind}>
          <StandInMark mark={mark} standIn={t('sheet.standIn')} />
        </svg>
      ))}
      {paper.codes.map((code) => (
        <g key={code.value} role="img" aria-label={t('sheet.barcode', { value: code.value })}>
          {code.bars.map((bar, index) => (
            <rect key={index} x={bar.x} y={bar.y} width={bar.width} height={bar.height} />
          ))}
        </g>
      ))}
      {paper.lines.map((line, index) => (
        <Line key={index} line={line} inner={Math.min(paper.inner, paper.width - line.x)} />
      ))}
      {paper.end === null ? null : <line className="fw-lb-paper-end" x1="0" x2={paper.width} y1={paper.end} y2={paper.end} />}
      {paper.wide === paper.width ? null : <line className="fw-lb-paper-end" x1={paper.width} x2={paper.width} y1="0" y2={paper.drawn} />}
    </svg>
  )
}
