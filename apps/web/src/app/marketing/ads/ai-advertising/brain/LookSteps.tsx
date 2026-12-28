'use client'

/** New steps of the Brain, before they are saved, and a part that starts again: what will work alone stands first, in words, and has a tick. */
import { useState } from 'react'
import { Play } from 'lucide-react'
import type { AdsBrainStep } from '@nexus/shared/ads-brain'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Tag } from '@/design-system/primitives'
import { waitWords } from '../../_parts/stopTime'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { isMore, PART, placeOf, STEP, type PartRow } from './brainWords'
import '../../rules-automation/_rules/rules.css'

/** The words of the tick, wherever the Brain may do more. */
export const ALONE = 'I understand: the Brain changes this without asking me.'

export function LookSteps({ list, onSave, onClose }: { list: ReadonlyArray<{ row: PartRow; to: AdsBrainStep }>; onSave: () => void; onClose: () => void }) {
  const auto = list.filter((x) => x.to === 'AUTO'), [sure, setSure] = useState(false)
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Save ${plural(list.length, 'new step')}?`} subtitle={`You can stop it for ${waitWords()}. No bid, budget or word changes by this step alone.`} footer={<><Button onClick={onClose}>Go back</Button><span className="ads-grow" /><Button variant="primary" heldReason={auto.length && !sure ? 'Tick the box first' : null} onClick={onSave}>Save</Button></>}>
      <div className="ads-col ads-gap">
        {auto.length > 0 && <Banner tone="warning" title={auto.length === 1 ? 'One part will work alone' : `${auto.length} parts will work alone`}>The Brain then changes this without asking you, inside your limits: {auto.map((x) => `it ${PART[x.row.part].does} of ${placeOf(x.row.product)}`).join('; ')}. It stands on top of this page, and you can stop it at any time.</Banner>}
        <Table narrow label="New steps" columns={['Product', 'Part', 'Now', 'New', '']} widths={['36%', '22%', '14%', '14%', '14%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={list.map(({ row, to }) => ({ id: row.id, cells: [placeOf(row.product), PART[row.part].name, STEP[row.now.step], <b key="b">{STEP[to]}</b>, isMore(row.now.step, to) ? <Tag key="t" tone="warning">More</Tag> : <Tag key="t" tone="positive">Less</Tag>] }))} />
        {auto.length > 0 && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label={ALONE} />}
      </div>
    </Modal>
  )
}

/** Parts that a person stopped here. One that worked alone does so again at once, so it needs the tick; the others start with one press (`Alone.tsx`, `BrainWindow.tsx`). */
export const worksAloneAgain = (rows: readonly PartRow[]): boolean => rows.some((r) => r.now.step === 'AUTO')
export function StartAgain({ rows, onStart, onClose }: { rows: readonly PartRow[]; onStart: () => void; onClose: () => void }) {
  const [sure, setSure] = useState(false)
  return (
    <Modal open size="sm" initialFocus="dialog" onClose={onClose} title="Start it again?" subtitle={`Each part goes on with the step it had. You can stop it for ${waitWords()}.`} footer={<><Button onClick={onClose}>Leave it stopped</Button><span className="ads-grow" /><Button variant="primary" heldReason={sure ? null : 'Tick the box first'} onClick={onStart}><Play size={13} aria-hidden /> Start again</Button></>}>
      <div className="ads-col ads-gap">
        <ul className="ads-b-alsolist">{rows.map((r) => <li key={r.id}><b>{PART[r.part].name}</b> of {placeOf(r.product)}: {STEP[r.now.step]}</li>)}</ul>
        <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label={ALONE} />
      </div>
    </Modal>
  )
}
