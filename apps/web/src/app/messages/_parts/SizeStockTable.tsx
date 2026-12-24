/**
 * All sizes of a product in one small table: free pieces here, at Amazon (locked: Amazon owns that number), on the way, and
 * the centimetres of the size table. The ordered size and the wanted size are marked by a ground AND by the words below.
 */
import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import type { SizeCell, SizeStockView } from '@nexus/shared/messages'
import s from './sizeStockTable.module.css'

const markOf = (cell: SizeCell) => (cell.wanted ? 'wanted' : cell.ordered ? 'ordered' : undefined)

export function SizeStockTable({ sizes }: { sizes: SizeStockView }) {
  const { cells, measures } = sizes
  const row = (key: string, label: ReactNode, values: ReactNode[], kind?: 'own' | 'cm') => (
    <div key={key} role="row" className={s.row} data-kind={kind}>
      <span role="rowheader" className={s.label}>{label}</span>
      {values.map((value, i) => <span key={cells[i].productId} role="cell" className={s.cell} data-mark={markOf(cells[i])}>{value}</span>)}
    </div>
  )
  const ordered = cells.filter((cell) => cell.ordered && !cell.wanted)
  const wanted = cells.filter((cell) => cell.wanted)
  return (
    <>
      <div className={s.scroll}>
        <div role="table" aria-label="Stock and centimetres of every size" className={s.table} style={{ ['--sizes' as string]: cells.length }}>
          <div role="row" className={s.row} data-kind="head">
            <span role="columnheader" className={s.label}><span className="nds-vh">What</span></span>
            {cells.map((cell) => <span key={cell.productId} role="columnheader" className={s.cell} data-mark={markOf(cell)} title={cell.sku}>{cell.size}</span>)}
          </div>
          {row('here', 'Here', cells.map((cell) => <b data-zero={cell.here <= 0 ? '' : undefined}>{cell.here}</b>), 'own')}
          {cells.some((cell) => cell.amazon !== null) && row('amazon', <span className={s.fba} title="Amazon owns this number. Nexus never changes it.">Amazon<Lock size={11} strokeWidth={2.25} role="img" aria-label="locked" /></span>, cells.map((cell) => cell.amazon ?? '–'))}
          {cells.some((cell) => cell.coming > 0) && row('coming', 'Coming', cells.map((cell) => cell.coming || '–'))}
          {measures.map((measure) => row(measure.key, measure.label, cells.map((_, i) => { const span = measure.values[i]; return span ? (span[0] === span[1] ? span[0] : <>{span[0]}<br />{span[1]}</>) : '–' }), 'cm'))}
        </div>
      </div>
      {(ordered.length > 0 || wanted.length > 0) && (
        <div className={s.legend}>
          {ordered.length > 0 && <span><i data-mark="ordered" />{ordered.map((cell) => cell.size).join(', ')} ordered</span>}
          {wanted.length > 0 && <span><i data-mark="wanted" />{wanted.map((cell) => cell.size).join(', ')} wanted</span>}
        </div>
      )}
    </>
  )
}
