'use client'

/** New steps of the Brain, before they are saved: what will work alone stands first, in words. */
import type { AdsBrainStep } from '@nexus/shared/ads-brain'
import { Banner, Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { waitWords } from '../../_parts/stopTime'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { isMore, PART, placeOf, STEP, type PartRow } from './brainWords'

export function LookSteps({ list, onSave, onClose }: { list: ReadonlyArray<{ row: PartRow; to: AdsBrainStep }>; onSave: () => void; onClose: () => void }) {
  const auto = list.filter((x) => x.to === 'AUTO')
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Save ${plural(list.length, 'new step')}?`} subtitle={`You can stop it for ${waitWords()}. No bid, budget or word changes by this step alone.`} footer={<><Button onClick={onClose}>Go back</Button><span className="ads-grow" /><Button variant="primary" onClick={onSave}>Save</Button></>}>
      <div className="ads-col ads-gap">
        {auto.length > 0 && <Banner tone="warning" title={auto.length === 1 ? 'One part will work alone' : `${auto.length} parts will work alone`}>The Brain then changes this without asking you, inside your limits: {auto.map((x) => `it ${PART[x.row.part].does} of ${placeOf(x.row.product)}`).join('; ')}. It stands on top of this page, and you can stop it at any time.</Banner>}
        <Table label="New steps" columns={['Product', 'Part', 'Now', 'New', '']} widths={['36%', '22%', '14%', '14%', '14%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={list.map(({ row, to }) => ({ id: row.id, cells: [placeOf(row.product), PART[row.part].name, STEP[row.now.step], <b key="b">{STEP[to]}</b>, isMore(row.now.step, to) ? <Tag key="t" tone="warning">More</Tag> : <Tag key="t" tone="positive">Less</Tag>] }))} />
      </div>
    </Modal>
  )
}
