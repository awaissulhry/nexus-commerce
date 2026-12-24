/** One page of paper, drawn from the marks the server made: the PDF has the same ones. Paper is white in the dark theme too. */
import { memo, useId } from 'react'
import { runs, type SheetPage } from './model'

export const PaperPage = memo(function PaperPage({ page, className }: { page: SheetPage; className?: string }) {
  const id = useId(), ground = page.marks[0], w = ground?.k === 'box' ? ground.w : page.w, h = ground?.k === 'box' ? ground.h : page.h
  const words = page.marks.flatMap((m) => (m.k === 'text' ? [m.t] : [])).slice(0, 12).join(' · ')
  return (
    <svg className={className} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${page.label}. ${words}`} lang={page.lang} fontFamily="var(--nds-font-sans)">
      {page.marks.map((m, i) => {
        if (m.k === 'box') return <rect key={i} x={m.x} y={m.y} width={m.w} height={m.h} rx={m.r ? Math.min(m.r, m.w / 2, m.h / 2) : undefined} fill={m.fill ?? 'none'} stroke={m.line} strokeWidth={m.line ? m.lw : undefined} />
        if (m.k === 'text') return <text key={i} x={m.x} y={m.y} fontSize={m.z} fontWeight={m.b ? 700 : 400} fill={m.c} textAnchor={m.a}>{m.t}</text>
        if (m.k === 'photo') return <g key={i}><clipPath id={`${id}${i}`}><rect x={m.x} y={m.y} width={m.w} height={m.h} rx={m.r} /></clipPath><image href={m.src} x={m.x} y={m.y} width={m.w} height={m.h} clipPath={`url(#${id}${i})`} preserveAspectRatio="xMidYMid meet" /></g>
        if (m.k === 'bars') { const unit = m.w / m.bits.length; return <path key={i} d={runs(m.bits).map(([a, n]) => `M${(m.x + a * unit).toFixed(2)} ${m.y}h${(n * unit).toFixed(2)}v${m.h}h-${(n * unit).toFixed(2)}z`).join('')} fill="black" /> }
        const unit = m.w / m.n
        return <path key={i} d={Array.from({ length: m.n }, (_, r) => runs(m.bits.slice(r * m.n, (r + 1) * m.n)).map(([a, n]) => `M${(m.x + a * unit).toFixed(2)} ${(m.y + r * unit).toFixed(2)}h${(n * unit).toFixed(2)}v${(unit * 1.02).toFixed(2)}h-${(n * unit).toFixed(2)}z`).join('')).join('')} fill="black" />
      })}
    </svg>
  )
})
