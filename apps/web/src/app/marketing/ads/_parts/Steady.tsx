/** A count in the word of a button: it keeps the room of the highest number it can be, so the buttons beside it stay where they are. */
export function Steady({ n, most }: { n: number; most: number }) {
  return <span className="ads-steady" style={{ minWidth: `${most.toLocaleString('en-GB').length}ch` }}>{n.toLocaleString('en-GB')}</span>
}
