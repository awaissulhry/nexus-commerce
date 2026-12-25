'use client'

/**
 * Outbound › Pick lists — what the printer gets: a sheet of its own, never the screen. The app's frame is one screen high and cuts
 * what is longer (a list of 34 rows came out with 11, without a word), and a grid cuts long words. So Print puts a plain sheet on
 * body and hides everything else on paper (`body[data-print-sheet]`, paper.module.css) while the browser prints.
 *
 *   const paper = usePaper(() => sheet)     <Button onClick={paper.print}>Print</Button>  …  {paper.element}
 *
 * The browser's own Print (Ctrl P) gives the same sheet. The lines are a real table: its head stands again on every page.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { PrintLine, PrintSheet } from './batchDetailModel'
import s from './paper.module.css'

const ON = 'data-print-sheet'

export function usePaper(make: () => PrintSheet | null): { print: () => void; element: ReactNode } {
  const [sheet, setSheet] = useState<PrintSheet | null>(null)
  const makeRef = useRef(make)
  makeRef.current = make
  /** The sheet stands on the page before the browser looks at it: it does not wait for the next render. */
  const lay = useCallback(() => {
    const next = makeRef.current()
    if (!next) return
    document.body.setAttribute(ON, '')
    flushSync(() => setSheet(next))
  }, [])
  useEffect(() => {
    const done = () => { document.body.removeAttribute(ON); setSheet(null) }
    window.addEventListener('beforeprint', lay)
    window.addEventListener('afterprint', done)
    return () => { window.removeEventListener('beforeprint', lay); window.removeEventListener('afterprint', done); document.body.removeAttribute(ON) }
  }, [lay])
  const print = useCallback(() => { lay(); window.print() }, [lay])
  return { print, element: sheet ? createPortal(<PaperSheet sheet={sheet} />, document.body) : null }
}

function Lines({ lines }: { lines: readonly PrintLine[] }) {
  return (
    <table className={s.lines}>
      <colgroup><col className={s.done} /><col className={s.bin} /><col className={s.sku} /><col /><col className={s.qtyCol} /></colgroup>
      <thead><tr><th scope="col">Done</th><th scope="col">Bin</th><th scope="col">SKU</th><th scope="col">Product</th><th scope="col" className={s.qty}>Qty</th></tr></thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={`${l.bin}|${l.sku}|${i}`}>
            <td><span className={s.tickBox} aria-hidden /></td>
            <td className={s.mono}>{l.bin}</td>
            <td className={s.mono}>{l.sku}</td>
            <td>{l.product}{l.note && <div className={s.note}>{l.note}</div>}</td>
            <td className={s.qty}>×{l.qty}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function PaperSheet({ sheet }: { sheet: PrintSheet }) {
  return (
    <div className={s.sheet}>
      <h1 className={s.title}>{sheet.title}</h1>
      <dl className={s.facts}>
        {sheet.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
      </dl>
      {sheet.apart && <p className={s.apart}>{sheet.apart}</p>}
      {sheet.held.length > 0 && (
        <div className={s.held}>
          <strong>On hold — do not pick:</strong>
          {sheet.held.map((h) => <div key={h}>{h}</div>)}
        </div>
      )}
      {sheet.pile && <Lines lines={sheet.pile} />}
      {sheet.orders?.map((o) => (
        <section key={o.ref} className={o.lines.length > 12 ? undefined : s.together}>
          <h2 className={s.head}>{o.ref} <span className={s.sub}>{o.sub}</span></h2>
          {o.hold && <p className={s.holdLine}>{o.hold}</p>}
          <Lines lines={o.lines} />
        </section>
      ))}
    </div>
  )
}
