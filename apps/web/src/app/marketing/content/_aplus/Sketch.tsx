import { SKETCHES } from './model'
import s from './aplus.module.css'

/** The small drawing of a module kind: where its pictures and its texts stand. */
export function Sketch({ type }: { type: string }) {
  const [cols, cells] = SKETCHES[type] ?? ['1fr', 't']
  return <span className={s.sketch} style={{ gridTemplateColumns: cols }} aria-hidden>{[...cells].map((c, i) => <i key={i} data-t={c === 't' || undefined} />)}</span>
}
