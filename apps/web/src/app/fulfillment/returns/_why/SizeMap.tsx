'use client'

/** Product × size with the share that came back in every cell. One tab stop, the arrows move; a press says what the buyers said and leads to those returns. */
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { REASONS, type WhyCell, type WhyView } from '@nexus/shared/returns'
import { Thumbnail } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { shortTitle } from '../../../insights/_lib/words'
import s from './why.module.css'

type Scale = WhyView['scales'][number]
type Row = Scale['rows'][number]
const whyWords = (cell: WhyCell) => cell.why.map((one) => `${one.pieces} ${REASONS[one.id].toLowerCase()}`)
export function SizeMap({ scales, touch, onList }: { scales: readonly Scale[]; touch: boolean; onList: (cell: WhyCell) => void }) {
  const root = useRef<HTMLDivElement>(null)
  const flat = useMemo(() => scales.flatMap((scale) => scale.rows.map((row) => ({ row, sizes: scale.sizes }))), [scales])
  // The worst cell stands open first: it is the one to look at.
  const worst = useMemo(() => { let best: [number, number] = [0, 0], most = -1; flat.forEach(({ row }, r) => row.cells.forEach((cell, c) => { const weight = !cell ? -1 : cell.tone === 'none' ? cell.back / 1000 : cell.percent ?? 0; if (weight > most) { most = weight; best = [r, c] } })); return best }, [flat])
  const [picked, setPicked] = useState<[number, number] | null>(null)
  const [r0, c0] = picked && flat[picked[0]]?.row.cells[picked[1]] ? picked : worst
  const columns = Math.max(6, ...scales.map((scale) => scale.sizes.length))
  const press = (event: KeyboardEvent, r: number, c: number) => {
    const by: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }
    const step = by[event.key]
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setPicked([r, c]); return }
    if (!step) return
    event.preventDefault()
    let [rr, cc] = [r + step[0], c + step[1]]
    while (flat[rr] && cc >= 0 && cc < flat[rr].sizes.length && !flat[rr].row.cells[cc]) { rr += step[0]; cc += step[1] }
    if (!flat[rr]?.row.cells[cc]) return
    setPicked([rr, cc])
    root.current?.querySelector<HTMLElement>(`[data-at="${rr}-${cc}"]`)?.focus()
  }
  const open = flat[r0]?.row.cells[c0] ?? null
  const openRow: Row | undefined = flat[r0]?.row
  let index = -1
  return (
    <>
      <div className={s.scroll}>
        <div className={s.map} ref={root} role="grid" aria-label="Share that came back, by product and size" style={{ '--n-cols': columns } as CSSProperties}>
          {scales.map((scale) => (
            <div className={s.block} key={scale.sizes.join('·')} role="rowgroup">
              <div className={s.row} role="row"><span className={`${s.hd} ${s.first}`} role="columnheader">Size</span>{scale.sizes.map((size) => <span className={s.hd} key={size} role="columnheader">{size}</span>)}</div>
              {scale.rows.map((row) => {
                index += 1
                const r = index
                const name = [shortTitle(row.name), row.colour].filter(Boolean).join(' · ')
                return (
                  <div className={s.row} role="row" key={row.groupId}>
                    <span className={s.name} role="rowheader" title={[row.name, row.colour].filter(Boolean).join(', ')}><Thumbnail src={row.image} alt="" /><span>{name}</span></span>
                    {scale.sizes.map((size, c) => {
                      const cell = row.cells[c]
                      if (!cell) return <span role="gridcell" key={size} className={s.none} aria-label="No such size" />
                      const words = `${name}, size ${size}: ${cell.back} of ${cell.sold} came back${cell.why.length ? `: ${whyWords(cell).join(', ')}` : ''}`
                      const on = r === r0 && c === c0
                      return (
                        <span role="gridcell" key={size} className={s.cell} data-tone={cell.tone} data-at={`${r}-${c}`} data-open={on ? '' : undefined} aria-selected={on} tabIndex={on ? 0 : -1} title={words} aria-label={words} onKeyDown={(event) => press(event, r, c)} onClick={() => setPicked([r, c])}>
                          {cell.percent === null ? '–' : `${Math.round(cell.percent)} %`}{cell.tone === 'high' && cell.way === 'small' ? <ArrowUp size={12} aria-hidden /> : cell.tone === 'high' && cell.way === 'large' ? <ArrowDown size={12} aria-hidden /> : null}
                        </span>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      {open && openRow && <div className={s.foot} aria-live="polite"><span><b>{shortTitle(openRow.name)} {open.size}</b>{openRow.colour ? `, ${openRow.colour.toLowerCase()}` : ''}: {open.back} of {open.sold} came back.{open.why.length ? ` ${whyWords(open).slice(0, 2).join(', ')}` : ''}</span>{open.back > 0 && <Button size="sm" touch={touch} onClick={() => onList(open)}>{open.back === 1 ? 'Show this one' : `Show these ${open.back}`}</Button>}</div>}
      <div className={s.foot} data-legend=""><span className={s.leg}><span className={s.key} data-tone="high" /> 15 % or more</span><span className={s.leg}><span className={s.key} data-tone="some" /> 10 to 14 %</span><span className={s.leg}><span className={s.key} data-tone="none" /> fewer than 15 sold</span><span className={s.leg}><ArrowUp size={12} aria-hidden /> runs small</span><span className={s.leg}><ArrowDown size={12} aria-hidden /> runs large</span></div>
    </>
  )
}
