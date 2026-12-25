'use client'

/** "Review N changes": what was typed in the list, now → new, one save for all. Nothing went anywhere before this. */
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { Step } from '../changes'
import { goesSays } from '../wait'
import { Go, GoesTo } from '../parts'
import { DoneFoot, PastLimits, Results, outcomeWords, useFlow } from './flow'
import type { WindowProps } from './Windows'

const WHAT: Partial<Record<Step['kind'], string>> = { budget: 'Budget a day', acos: 'Target ACoS', bid: 'Bid', rate: 'Rate', rates: 'Rate limits', onoff: 'Runs', bids: 'Bid limits', limits: 'Budget limits', places: 'Places', type: 'Bidding type', may: 'Nexus may write', portfolio: 'Portfolio', algo: 'Bid goal', self: 'Bids by itself', name: 'Name', run: 'Runs' }
/** `own`: on the page of one campaign, ad group or portfolio. */
export function ReviewWindow({ steps, own, testMode, onClose, onChanged }: WindowProps & { steps: Step[]; own?: boolean }) {
  const bids = steps.every((s) => s.kind === 'bid'), words = bids ? (steps.length === 1 ? 'bid' : 'bids') : steps.length === 1 ? 'change' : 'changes'
  const flow = useFlow(onChanged, testMode), done = flow.phase === 'done', past = steps.filter((s) => s.past)
  const shops = [...new Set(steps.filter((s) => s.to === 'shop').map((s) => (s.line.channel === 'EBAY' ? 'eBay' : 'Amazon')))]
  return (
    <>
      <Modal className="am-win" open onClose={onClose} size="xl" title={done ? outcomeWords(flow.outcomes) : `${own ? 'Look and save' : 'Review'} ${steps.length} ${words}`}
        subtitle={done ? undefined : testMode ? 'Test mode: everything stays in Nexus.' : shops.length ? `Goes to ${shops.join(' and ')} when you press ${own ? 'Save' : 'Send'}. ${goesSays(steps)}` : 'It stays in Nexus.'}
        footer={done ? <DoneFoot flow={flow} onClose={onClose} test={testMode} /> : <><GoesTo to={testMode || !shops.length ? 'Nexus' : shops.join(' and ')} /><span className="am-grow" />{flow.phase === 'sending' && <span className="am-sub" role="status">{flow.done} of {steps.length} sent</span>}<Button onClick={onClose}>Go on changing</Button><Go variant="primary" busy={flow.phase === 'sending'} onClick={() => flow.start(steps)}>{shops.length && !testMode && !own ? `Send ${steps.length} to ${shops.join(' and ')}` : `Save ${steps.length}`}</Go></>}>
        {done ? <Results outcomes={flow.outcomes} noun="Where" /> : (
          <div className="am-col am-gap">
            {past.length > 0 && <Banner tone="warning" title={steps.length === 1 ? 'This goes past a limit you set yourself' : `${past.length} of ${steps.length} ${past.length === 1 ? 'goes' : 'go'} past a limit you set yourself`}>You are asked before {past.length === 1 ? 'it is' : 'they are'} sent.</Banner>}
            <SummaryTable label="Changes" density="roomy" stackOnPhone columns={['Where', 'What', 'Now', 'New', 'Good to know']} widths={['34%', '14%', '12%', '14%', '26%']} align={[undefined, undefined, 'right', 'right', 'left']}
              rows={steps.map((s) => ({ id: s.id, cells: [<b key="n">{s.line.name}</b>, s.what ?? WHAT[s.kind] ?? s.kind, s.now, <b key="x" className="am-new">{s.next}</b>, <span key="g" className={s.past ? 'am-warnword' : 'am-sub'}>{s.past ?? s.note ?? '–'}</span>] }))} />
          </div>
        )}
      </Modal>
      <PastLimits flow={flow} />
    </>
  )
}
