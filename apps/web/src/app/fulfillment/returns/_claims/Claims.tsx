'use client'

/**
 * Returns › Claims: money that Amazon, eBay and the carriers owe us, the last day first. No channel lets a tool send a claim: Nexus finds
 * it, collects the proof and writes the text; a person sends it there and says so. J and K walk the list.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckCircle2, Circle, Clock, Copy, ExternalLink, FileText, RotateCw, Search } from 'lucide-react'
import { CLAIM_KINDS, CLAIM_STATES, type ClaimDetail, type ClaimRow, type ClaimState, type ClaimsView } from '@nexus/shared/returns'
import { Banner, EmptyState, Field, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button, FilterChip, Input, Skeleton, Tag } from '@/design-system/primitives'
import { amountError, typedCents } from '@/lib/typed-money'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AreaPage } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { clock } from '../../../channels/_lib/words'
import { copyWords } from '../../../messages/_lib/clipboard'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { openOrder } from '../../../orders/_window/orderDoor'
import { useAddress } from '../_lib/address'
import { DESK, press } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { cash, eur, moment, moneySign, plural } from '../_lib/words'
import { Photos } from '../_parts/parts'
import { usePress, WAIT } from '../_asks/ask'
import { useReturns } from '../_shell/ReturnsShell'
import { openReturn } from '../_window/returnDoor'
import { changedReturn } from '../_window/useReturn'
import { printClaim } from './claimPaper'
import s from './claims.module.css'

const KEYS = ['state', 'id', 'for'] as const
const path = (id: string, what = '') => `${DESK}/claims/${encodeURIComponent(id)}${what}`
const productWords = (row: ClaimRow) => (row.product ? [row.product.name.split(',')[0], row.product.size].filter(Boolean).join(' ') : 'No product')

/** The sum of a claim. A claim against Amazon for our own goods is worth what they cost us: not for everybody. */
const Sum = ({ row }: { row: ClaimRow }) => (row.amountHidden ? <Hidden /> : <b>{cash(row.amount)}</b>)

export function Claims() {
  const { authed, live, tick, refresh, has, now } = useReturns()
  const narrow = useNarrow()
  const told = useTold()
  const { busy, run } = usePress()
  const [at, go] = useAddress(KEYS)
  const state: ClaimState = at.state in CLAIM_STATES ? at.state as ClaimState : 'send'
  const read = useAnswer<ClaimsView>(authed ? `${DESK}/claims?state=${state}` : null, tick)
  const view = read.data
  const rows = useMemo(() => (view && view.state === state ? view.rows : read.old ? view?.rows ?? [] : view?.rows ?? []), [view, state, read.old])
  /** A sum in the head. Zero, because every claim in it has a sum that this person may not see, is not €0.00. */
  const total = (cents: number, claims: number) => (cents === 0 && claims > 0 && view?.sumsHidden ? <Hidden /> : <b>{eur(cents)}</b>)
  // A link names one claim: it opens also when it stands in another list. On a phone nothing opens by itself.
  const wanted = at.for ? rows.find((row) => row.returnId === at.for) ?? null : null
  const id = at.id || wanted?.id || (narrow ? null : rows[0]?.id ?? null)
  const detail = useAnswer<ClaimDetail>(authed && id ? path(id) : null, tick)
  const open = useRef<HTMLDivElement>(null)
  const pick = (next: string) => { go({ id: next }); if (narrow) window.setTimeout(() => open.current?.scrollIntoView({ behavior: 'smooth' }), 60) }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest('input, textarea') || document.querySelector('[role="dialog"][aria-modal="true"]') || event.metaKey || event.ctrlKey || event.altKey) return
      const by = event.key === 'j' ? 1 : event.key === 'k' ? -1 : 0
      const next = by ? rows[rows.findIndex((row) => row.id === id) + by] : undefined
      if (next) { event.preventDefault(); go({ id: next.id }) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [rows, id, go])
  const look = () => run(async () => { const answer = await press<{ found?: number; made?: number }>(`${DESK}/claims/look`); if (answer.error) { told.fail(answer.error); return } changedReturn(null); told.done('Nexus looked in your returns, the money lists and the tracking.') })

  const lookButton = <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={busy ? 'Looking…' : has('returns.process') ? null : 'You do not have the right for this. Ask the owner.'} onClick={() => void look()}><Search size={13} aria-hidden /> <SteadyWords now={busy ? 'Looking…' : 'Look for claims'} all={['Look for claims', 'Looking…']} /></Button>
  return (
    <AreaPage title="Claims" actions={<>{lookButton}<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} /></>}>
      <div className={s.page} data-returns-grow="">
        <div className={s.top}>
          <div className={s.chips} role="group" aria-label="Views">{(Object.keys(CLAIM_STATES) as ClaimState[]).map((one) => <FilterChip key={one} pressed={state === one} count={view ? view.counts[one] : '…'} onClick={() => go({ state: one === 'send' ? null : one, id: null })}>{CLAIM_STATES[one]}</FilterChip>)}</div>
          {view && <span className={s.sums}><span data-tone={view.sums.endsIn7Days > 0 ? 'danger' : undefined}><b>{eur(view.sums.endsIn7Days)}</b> ends in 7 days</span><span>{total(view.sums.toAsk, view.counts.send)} to ask for</span><span>{total(view.sums.sent, view.counts.sent)} sent</span><span>{total(view.sums.came90Days, view.counts.paid)} came in 90 days</span>{view.sumsHidden && <span>and claims with a sum that is <Hidden /></span>}</span>}
        </div>
        {read.error && view && <Banner tone="warning" title={`Could not refresh. Last read ${read.at ? clock(new Date(read.at)) : 'at the start'}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
        {view && at.for && !at.id && !wanted && <Banner tone="info" title="No claim is ready for this return" action={<Button size="sm" onClick={() => openReturn(at.for)}>Open the return</Button>}>Nexus looks every night. In the return you can press “Make a claim” now.</Banner>}
        {!view && read.error ? <EmptyState title={read.noRight ? 'You cannot see claims' : 'The claims could not be read'} description={read.noRight ? 'Ask an owner for the right to see returns.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} />
          : view && rows.length === 0 && !at.id ? (
            <div className={s.empty}><EmptyState title={state === 'send' ? 'No claim waits' : 'Nothing here'} description={state === 'send' ? 'Nexus looks every night in your returns, your money lists and the tracking. Something was lost and is not here? Open the return and press “Make a claim”.' : undefined} action={state === 'send' ? lookButton : <Button onClick={() => go({ state: null, id: null })}>See what can be sent</Button>} /></div>
          ) : (
            <div className={s.two}>
              <ul className={s.list} aria-label="Claims" data-old={read.old || undefined}>
                {!view ? Array.from({ length: 6 }, (_, i) => <li key={i} className={s.wait}><Skeleton height={52} radius={10} /></li>) : rows.map((row) => (
                  <li key={row.id}>
                    <Button variant="quiet" className={s.row} aria-current={row.id === id ? 'true' : undefined} onClick={() => pick(row.id)}>
                      <Thumbnail src={row.product?.image ?? null} alt="" size="lg" hoverPreview={false} />
                      <span className={s.words}><span className={s.cut}>{row.title}</span><span className={s.sub}>{row.kind === 'CARRIER' ? <Tag tone="neutral">{row.who}</Tag> : <ChannelMark channel={row.channel} market={row.market} />}<span className={s.cut}>{CLAIM_KINDS[row.kind].short} · {productWords(row)}</span></span></span>
                      <span className={s.end}><Sum row={row} /><Due row={row} /></span>
                    </Button>
                  </li>
                ))}
                <li className={s.foot}>{state === 'send' ? 'Nexus found them in your returns, your money lists and the tracking. Few and strong claims work best.' : plural(rows.length, 'claim')}</li>
              </ul>
              <div ref={open} className={s.right}>{id ? detail.data && detail.data.row.id === id ? <One key={id} claim={detail.data} touch={narrow} now={now} canWork={has('returns.process')} onGone={() => go({ id: null })} /> : detail.error ? <EmptyState title="This claim could not be read" description={detail.error} action={<Button onClick={detail.again}>Try again</Button>} /> : <Skeleton height={520} radius={14} /> : null}</div>
            </div>
          )}
      </div>
    </AreaPage>
  )
}
const Due = ({ row, long }: { row: ClaimRow; long?: boolean }) => <span className={s.due} data-tone={row.tone} title={row.whenSub}>{row.tone !== 'neutral' && <Clock size={12} aria-hidden />}{long ? row.when : row.when.replace(/^Last day /, '')}</span>

interface Undo { undo: Record<string, unknown> }
function One({ claim, touch, now, canWork, onGone }: { claim: ClaimDetail; touch: boolean; now: Date; canWork: boolean; onGone: () => void }) {
  const told = useTold()
  const { busy, run } = usePress()
  const { row, acts, page } = claim
  const [number, setNumber] = useState(claim.sent?.caseNumber ?? '')
  const [part, setPart] = useState<string | null>(null)
  // What went wrong stands in the window that is open, not behind it.
  const [wrong, setWrong] = useState<string | null>(null)
  const closePart = () => { setPart(null); setWrong(null) }
  const size = touch ? 'md' as const : 'sm' as const
  const portal = page?.words.replace(/^Open (on |in )?/, '') ?? row.who
  const held = (why: string | null) => (busy ? WAIT : !canWork ? 'You do not have the right for this. Ask the owner.' : why)
  const say = (body: Record<string, unknown>, words: string) => run(async () => {
    const answer = await press<Undo>(path(row.id), body)
    if (!answer.data) { if (part !== null) setWrong(answer.error); else told.fail(answer.error); return }
    const before = answer.data.undo
    changedReturn(row.returnId)
    closePart()
    told.done(words, async () => (await press(path(row.id, '/undo'), { before })).error)
    onGone()
  })
  const copy = async () => { const ok = await copyWords(claim.text.own || claim.text.en); if (ok) told.done('The text is copied.'); else told.fail('Your browser did not copy it. Mark the text and copy it by hand.') }
  const complete = claim.proof.every((one) => one.ok)
  const sent = row.state === 'sent'
  const over = row.state === 'paid' || row.state === 'no'
  return (
    <section className={s.claim} aria-label={row.title}>
      <div className={s.head}>
        <Thumbnail src={row.product?.image ?? null} alt="" size="lg" />
        <div className={s.words}><h2>{row.title}</h2><span className={s.sub}><span className={s.cut}>{[CLAIM_KINDS[row.kind].name, [productWords(row), row.product?.colour].filter(Boolean).join(', '), row.order && `order ${row.order.number}`].filter(Boolean).join(' · ')}</span></span></div>
        <span className={s.end}><Sum row={row} /><Due row={row} long /></span>
      </div>
      <div className={s.body}>
        <div className={s.step}>
          <span className={s.num} data-ok={complete ? '' : undefined}>{complete ? <Check size={14} aria-hidden /> : 1}</span>
          <h3 className={s.h}>{complete ? 'The proof is ready' : 'A part of the proof is missing'}<Button size={size} touch={touch} onClick={() => printClaim(claim)}><FileText size={13} aria-hidden /> Save all as PDF</Button></h3>
          <div className={s.proof}>{claim.proof.map((one) => <div className={s.tile} key={one.words} data-ok={one.ok ? '' : undefined}>{one.photo ? <Photos urls={[one.photo]} label={one.words} /> : one.ok ? <CheckCircle2 size={18} role="img" aria-label="There" /> : <Circle size={18} role="img" aria-label="Missing" />}<span><b>{one.words}</b><small>{one.sub}</small></span></div>)}</div>
        </div>
        <div className={s.step}>
          <span className={s.num}>2</span>
          <h3 className={s.h}>Copy the text, send it {page ? `in ${portal}` : `to ${row.who}`}<span className={s.send}><Button size={size} touch={touch} onClick={() => void copy()}><Copy size={13} aria-hidden /> Copy the text</Button>{page && <Button size={size} touch={touch} variant={row.state === 'send' ? 'primary' : 'secondary'} asChild><a href={page.url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}><ExternalLink size={13} aria-hidden /> Copy and open {portal}</a></Button>}</span></h3>
          <div className={s.text}><p lang={claim.text.language.slice(0, 2).toLowerCase()}>{claim.text.own}</p>{claim.text.en && claim.text.en !== claim.text.own && <p lang="en">{claim.text.en}</p>}</div>
        </div>
        <div className={s.step}>
          <span className={s.num}>3</span>
          <h3 className={s.h}>{over ? claim.result?.words ?? 'It is over' : sent ? 'Did the money come?' : row.state === 'early' ? 'It is too early to send it' : 'Tell Nexus that you sent it'}</h3>
          <div className={s.send}>
            {over ? <>{claim.result && <span className={s.sub}>{moment(claim.result.at, now)}</span>}{acts.again === null && <Button size={size} touch={touch} heldReason={held(null)} onClick={() => void say({ act: 'again' }, 'It stands in “To send” again.')}>Ask once more</Button>}</>
              : sent ? <><Button size={size} touch={touch} variant="primary" heldReason={held(acts.result)} onClick={() => void say({ act: 'paid' }, `${row.amountHidden ? 'The whole sum' : cash(row.amount)} came.`)}>Yes, it came</Button><Button size={size} touch={touch} heldReason={held(acts.result)} onClick={() => setPart('')}>Only a part</Button><Button size={size} touch={touch} heldReason={held(acts.result)} onClick={() => void say({ act: 'no' }, 'Noted: they said no.')}>They said no</Button>{claim.sent && <span className={s.sub}>Sent {moment(claim.sent.at, now)}{claim.sent.by ? ` by ${claim.sent.by}` : ''}{claim.sent.caseNumber ? ` · case ${claim.sent.caseNumber}` : ''}</span>}</>
                : <><Button size={size} touch={touch} heldReason={held(acts.sent)} onClick={() => void say({ act: 'sent', caseNumber: number.trim() || null }, `${row.title}: noted as sent.`)}><Check size={13} aria-hidden /> I have sent it</Button><span className={s.case}><Input size={size} value={number} maxLength={80} onChange={(e) => setNumber(e.target.value)} placeholder="Case number, if you have one" aria-label="Case number" /></span><span className={s.sub}>{row.kind === 'CARRIER' || row.kind === 'EBAY_REPORT' ? 'Come back here when the money came' : 'We look in the money list of Amazon every day'}</span></>}
          </div>
        </div>
      </div>
      <div className={s.last}>
        <span>{[claim.rule, claim.most].filter(Boolean).join(' ')}</span>
        <span className={s.lastBtns}>
          {row.returnId && <Button size={size} touch={touch} variant="quiet" onClick={() => openReturn(row.returnId!)}>Open the return</Button>}
          {!row.returnId && row.order?.id && <Button size={size} touch={touch} variant="quiet" onClick={() => openOrder(row.order!.id!)}>Open the order</Button>}
          {!over && acts.leave === null && <Button size={size} touch={touch} variant="quiet" heldReason={held(null)} onClick={() => void say({ act: 'leave' }, 'Taken off the list.')}>Do not claim this</Button>}
        </span>
      </div>
      {part !== null && (
        <Modal open onClose={closePart} size="sm" sheet title="How much came?" subtitle={row.amountHidden ? 'The sum you asked for is hidden for you' : `You asked for ${cash(row.amount)}`} footer={<><Button onClick={closePart}>Not now</Button><Button variant="primary" heldReason={held(amountError(part) ?? (typedCents(part) ? null : 'Type the sum'))} onClick={() => void say({ act: 'part', cents: typedCents(part) }, `${moneySign(row.amount?.currency ?? 'EUR')}${part} came.`)}>Note it</Button></>}>
          <Field label="Sum" error={amountError(part) ?? wrong}><Input value={part} data-autofocus inputMode="decimal" prefix={moneySign(row.amount?.currency ?? 'EUR')} onChange={(e) => { setWrong(null); setPart(e.target.value) }} /></Field>
        </Modal>
      )}
    </section>
  )
}
