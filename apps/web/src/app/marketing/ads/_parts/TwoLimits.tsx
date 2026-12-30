/** What a sale leaves for ads, in a cell: the number that Nexus works with, and under it the other one with its name. */
import { percent } from '../campaigns/_manager/format'
import { besideWords, leavesWords, type Limits } from '../_shared/leaves'
import './parts.css'

export function TwoLimits({ l }: { l: Limits | null }) {
  if (!l) return <>–</>
  const beside = besideWords(l)
  return <span className="ads-two-line ads-wraps" title={leavesWords(l)}><b>{percent(l.first, 0)}</b>{beside && <em>{beside}</em>}</span>
}
