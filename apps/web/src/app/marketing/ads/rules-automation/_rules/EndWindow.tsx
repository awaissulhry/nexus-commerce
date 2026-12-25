'use client'

/** The small window before a rule goes to the archive (what ends with it) or comes back from it (as Off). It saves nothing itself. */
import { Archive, ArchiveRestore } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { Wraps } from '../../_parts/Wraps'
import { plural, type BidRuleRow } from '../bid/rules/bidRulesModel'

type Rule = Pick<BidRuleRow, 'name' | 'waiting' | 'last7d'>
export type Ending = { rows: BidRuleRow[]; to: 'archive' | 'list' }
export const nameOf = (rows: ReadonlyArray<Pick<Rule, 'name'>>) => (rows.length === 1 ? `“${rows[0]!.name}”` : plural(rows.length, 'rule'))

export function EndWindow({ rows, to, stays, busy, onClose, onDo }: { rows: readonly Rule[]; to: Ending['to']; /** What it did before stays: said in the words of its page. */ stays: string; busy: boolean; onClose: () => void; onDo: () => void }) {
  const one = rows.length === 1, waiting = rows.reduce((n, r) => n + r.waiting, 0), ideas = rows.reduce((n, r) => n + r.last7d.brainInputs, 0), held = busy ? 'One moment…' : null
  const foot = (Icon: typeof Archive, label: string) => <><span className="ads-grow" /><Button onClick={onClose} heldReason={held}>Cancel</Button><Button variant="primary" heldReason={held} onClick={onDo}><Icon size={14} aria-hidden /> {label}</Button></>
  return to === 'list'
    ? <Modal open onClose={onClose} size="sm" title={<Wraps>{`Bring back ${nameOf(rows)}?`}</Wraps>} footer={foot(ArchiveRestore, 'Bring back')}><div className="ads-col"><p>{one ? 'It comes back as' : 'They come back as'} <b>Off</b>, with all checks and limits of before.</p><p className="ads-sub">Nothing changes your ads until you pick Watch or Ask me.</p></div></Modal>
    : <Modal open onClose={onClose} size="sm" title={<Wraps>{`Archive ${nameOf(rows)}?`}</Wraps>} footer={foot(Archive, 'Archive')}><div className="ads-col ads-gap"><ul className="ads-b-end-list"><li>{waiting ? <><b>{plural(waiting, 'question')}</b> that {waiting === 1 ? 'waits is' : 'wait are'} closed</> : 'No question waits'}</li>{ideas > 0 && <li><b>{plural(ideas, 'idea')}</b> {one ? 'it' : 'they'} gave to the Brain {ideas === 1 ? 'ends' : 'end'} now</li>}<li>What is not sent yet is stopped</li><li>{stays}</li></ul><p className="ads-sub">{one ? 'Its' : 'Their'} history stays. You can bring {one ? 'it' : 'them'} back with “Show archived”.</p></div></Modal>
}
