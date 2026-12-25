'use client'

/** The list "Waiting for you": a yes or a no for each question, and the way back of both. */
import { useState } from 'react'
import { Banner, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { Card, Go } from '../_manager/parts'
import { noteChange } from '../_manager/read'
import { post } from '../_manager/send'
import { RULE_WAIT_SECONDS, stopSays } from '../_manager/wait'
import type { Ask_ } from './waiting'

type Answered = { said: 'yes' | 'no'; words: string; back?: () => Promise<string | null> } | { said: 'wait' } | { said: 'bad'; words: string }
const reasonOf = (status: number, b: Record<string, unknown>) => (status < 300 && b.ok !== false && !b.refused ? null : String(b.reason ?? b.error ?? b.message ?? `Nexus answered ${status}.`))
/** One write; null when it worked. */
async function tell(method: string, path: string, body?: Record<string, unknown>): Promise<{ why: string | null; body: Record<string, unknown> }> {
  try { const { status, body: b } = await post({ method, path: `/api${path}`, ...(body ? { body } : {}) }); noteChange(); return { why: reasonOf(status, b as Record<string, unknown>), body: b as Record<string, unknown> } } catch { return { why: 'No answer from Nexus. Look at it again.', body: {} } }
}
const only = async (p: ReturnType<typeof tell>) => (await p).why
const wordsOf = (why: string) => (why === 'automation_halted' ? 'All automation is stopped now: no answer is sent' : why)

export async function answer(a: Ask_, yes: boolean, test: boolean): Promise<Answered> {
  if (a.from === 'ebay') {
    const { why, body } = await tell('POST', '/ebay-ads/automation/proposals/decide', { ids: [a.id], decision: yes ? 'approve' : 'reject' }), one = ((body.results ?? []) as Array<{ ok?: boolean; error?: string; blocked?: string }>)[0]
    const bad = why ?? (one?.ok === false ? one.error ?? one.blocked ?? 'eBay refused it' : null)
    return bad ? { said: 'bad', words: bad } : yes ? { said: 'yes', words: 'Done', back: () => only(tell('POST', `/ebay-ads/automation/proposals/${encodeURIComponent(a.id)}/rollback`, {})) } : { said: 'no', words: 'No' }
  }
  if (a.from === 'guard') {
    const { why } = await tell('POST', `/advertising/ai-decisions/${encodeURIComponent(a.id)}/${yes ? 'approve' : 'dismiss'}`)
    return why ? { said: 'bad', words: wordsOf(why) } : { said: yes ? 'yes' : 'no', words: yes ? (test ? 'Saved' : 'On its way') : 'No' }
  }
  const { why, body } = await tell('POST', `/advertising/suggestions/${encodeURIComponent(a.id)}/${yes ? 'apply' : 'dismiss'}`, yes ? {} : undefined)
  if (why) return { said: 'bad', words: wordsOf(why) }
  if (!yes) return { said: 'no', words: 'No', back: () => only(tell('POST', `/advertising/suggestions/${encodeURIComponent(a.id)}/restore`)) }
  const queue = (body.result as { output?: { outboundQueueId?: string } } | undefined)?.output?.outboundQueueId
  return { said: 'yes', words: test ? 'Saved' : 'On its way', ...(queue && !test ? { back: () => only(tell('DELETE', `/advertising/mutations/${encodeURIComponent(queue)}`)) } : {}) }
}

export function Waiting({ asks, all, of, test, held, more, under, onChanged }: { asks: Ask_[]; /** Under the list: the way to the others. */ under?: React.ReactNode; /** How many there are in all. */ all: number; /** "this campaign" */ of: string; test: boolean; held: string | null; more?: React.ReactNode; onChanged: () => void }) {
  const [said, setSaid] = useState<Record<string, Answered | undefined>>({}), [note, setNote] = useState<string | null>(null)
  const go = async (a: Ask_, yes: boolean) => { setSaid((s) => ({ ...s, [a.id]: { said: 'wait' } })); const got = await answer(a, yes, test); setSaid((s) => ({ ...s, [a.id]: got })); if (got.said !== 'bad') onChanged() }
  const undo = async (a: Ask_, back: () => Promise<string | null>) => { setSaid((s) => ({ ...s, [a.id]: { said: 'wait' } })); const why = await back(); setNote(why); setSaid((s) => ({ ...s, [a.id]: undefined })); onChanged() }
  // One press for all that stand here and have no answer yet; each one keeps its own way back.
  const open = asks.filter((a) => !said[a.id] || said[a.id]!.said === 'bad'), [allBusy, setAllBusy] = useState(false)
  const yesToAll = async () => { setAllBusy(true); for (const a of open) await go(a, true); setAllBusy(false) }
  const where = asks.some((a) => a.where) && of !== 'this campaign'
  return (
    <Card title="Waiting for you" sub={asks.length ? `${all === 1 ? 'One change' : `${all} changes`} for ${of}.${asks[0]!.from === 'rule' && !test ? ` After a yes: ${stopSays(1, RULE_WAIT_SECONDS).replace(/^You/, 'you')}` : ''}` : undefined} right={<span className="am-row am-tight">{asks.length > 1 && <Go size="sm" variant="tonal" busy={allBusy} heldReason={held ?? (open.length ? null : 'All have an answer')} onClick={() => void yesToAll()}>Yes to {open.length === all ? 'all ' : 'these '}{open.length || ''}</Go>}{more}</span>}>
      {note && <Banner tone="danger" title="It could not go back">{note}</Banner>}
      {!asks.length ? <p className="am-sub">Nothing waits: no rule asks you something about {of} now.</p> : (
        <SummaryTable label="Waiting for you" density="roomy" stackOnPhone columns={['What', 'Why', 'Now', 'New', '']} widths={['26%', '32%', '11%', '12%', '19%']} align={[undefined, 'left', 'right', 'right', 'right']}
          rows={asks.map((a) => { const at = said[a.id]; return { id: a.id, cells: [
            <span key="w" className="am-two"><b>{a.what}</b>{where && a.where && <em>{a.where}</em>}</span>,
            <span key="y" className="am-col"><span className="am-sub">{a.why}</span>{a.warn && <span className="am-small am-warnword">{a.warn}</span>}{at?.said === 'bad' && <span className="am-small am-warnword">Not done: {at.words}</span>}</span>,
            a.now, <b key="n">{a.next}</b>,
            at && (at.said === 'yes' || at.said === 'no') ? <span key="a" className="am-ends"><Tag tone={at.said === 'yes' ? 'positive' : 'neutral'}>{at.words}</Tag>{at.back && <Button size="xs" onClick={() => void undo(a, at.back!)}>{at.said === 'no' ? 'Undo' : a.from === 'ebay' ? 'Take back' : 'Stop'}</Button>}</span>
              : <span key="a" className="am-ends"><Go size="sm" busy={at?.said === 'wait'} heldReason={held} onClick={() => void go(a, false)} aria-label={`No: ${a.what}`}>No</Go><Go size="sm" variant="tonal" busy={at?.said === 'wait'} heldReason={held} onClick={() => void go(a, true)} aria-label={`Yes: ${a.what}`}>Yes</Go></span>,
          ] } })} />
      )}
      {under && <div className="am-row">{under}</div>}
    </Card>
  )
}
