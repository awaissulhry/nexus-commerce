'use client'

/**
 * Ads settings › Automation, "Take the tax out of what ads may cost": one switch for Amazon, one for eBay. A press opens a window that
 * says what changes first, for each market; the switch moves only for what stands there. Off lets ads cost more again: it asks for a tick
 * and the right to raise, and says who has that right.
 */
import { useRef, useState, type ReactNode } from 'react'
import { Percent } from 'lucide-react'
import { adsMarketName } from '@nexus/shared/ads-places'
import { taxLookHead, taxNeedsSays, type AdsTaxLookAnswer, type AdsTaxPressed, type AdsTaxShop, type AdsTaxSwitch, type AdsTaxSwitches } from '@nexus/shared/ads-tax-switch'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton, Tag } from '@/design-system/primitives'
import { IconTile, SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotDone } from '../_parts/NotDone'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { isLost, lostWords } from '../_shared/lostWords'
import { serverWords } from '../_shared/serverWords'
import { count, percent, whenCap } from '../campaigns/_manager/format'
import { noteChange, useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { FIRST_LINES, groupName, lineRow, losesNames, lossNote, lossTitle, loweredTitle, marketRows, mostTitle, moverRow, shopName, sinceWords } from './taxWords'

const PATH = '/advertising/automation/tax-out'
type To = 'on' | 'off'

export function TaxSwitchCard() {
  const read = useRead<AdsTaxSwitches>(PATH), [open, setOpen] = useState<{ shop: AdsTaxShop; to: To; more: boolean } | null>(null), [said, setSaid] = useState<{ title: string; says: string[] } | null>(null)
  // The look replaces the window that waited for it: both give the focus back to the button that was pressed.
  const pressed = useRef<HTMLElement | null>(null)
  return (
    <Card title="Take the tax out of what ads may cost" sub="The tax in a price is not your money. With this on, Nexus counts without it, so ads may cost less." right={<IconTile tone="info"><Percent size={16} aria-hidden /></IconTile>}>
      {said && <Banner tone="success" title={said.title} onDismiss={() => setSaid(null)}>{said.says.length > 0 && <Lines list={said.says} />}</Banner>}
      {read.error && !read.data ? <NotRead what="The two switches" onRetry={() => read.again()}>They stand as before. {read.error}</NotRead> : !read.data ? <Skeleton height={130} />
        : <div><RatesNote rates={read.data.rates} />{read.data.shops.map((s) => <SwitchRow key={s.shop} s={s} onPress={(to) => { pressed.current = document.activeElement as HTMLElement | null; setOpen({ shop: s.shop, to, more: s.on && to === 'on' }) }} />)}</div>}
      {open && <TaxWindow {...open} backTo={() => pressed.current} onClose={() => setOpen(null)} onDone={(p) => { setOpen(null); noteChange(); read.again(true); setSaid({ title: `${shopName(open.shop)}: ${p.switch.on ? 'counts without the tax now' : 'counts with the tax again'}`, says: p.says }) }} onUnsure={() => read.again(true)} />}
    </Card>
  )
}

/** A currency whose exchange rate is missing or old: what ads may cost there does not count with the right cost. */
export const RatesNote = ({ rates }: { rates?: readonly string[] }) => (rates?.length ? <Banner tone="warning" title={rates.length === 1 ? 'An exchange rate is missing or too old' : 'Exchange rates are missing or too old'}><Lines list={rates} /></Banner> : null)
const Lines = ({ list }: { list: readonly string[] }) => <ul className="ads-small ads-sub">{list.map((l) => <li key={l}>{l}</li>)}</ul>
export function SwitchRow({ s, onPress }: { s: AdsTaxSwitch; onPress: (to: To) => void }) {
  // On, and a market got ready after the press: it is asked for by itself.
  const waits = s.on ? s.markets.filter((m) => m.state === 'waits') : []
  return <SetRow title={shopName(s.shop)} sub={<>{sinceWords(s)}{s.says.map((w) => <span key={w}> {w}</span>)}</>}><Tag tone={s.on ? 'positive' : 'neutral'}>{s.on ? 'On' : 'Off'}</Tag>{waits.length > 0 && <Button size="sm" onClick={() => onPress('on')}>{waits.length === 1 ? `Take it out in ${adsMarketName(waits[0]!.market)} too…` : `Take it out in ${waits.length} more markets…`}</Button>}<Button size="sm" onClick={() => onPress(s.on ? 'off' : 'on')}>{s.on ? 'Switch off…' : 'Switch on…'}</Button></SetRow>
}

const titleOf = (shop: AdsTaxShop, to: To, more = false) => (to === 'on' ? `${shopName(shop)}: take the tax out${more ? ' in more markets' : ''}?` : `${shopName(shop)}: put the tax back in?`)
function TaxWindow({ shop, to, more, backTo, onClose, onDone, onUnsure }: { shop: AdsTaxShop; to: To; more: boolean; backTo: () => HTMLElement | null; onClose: () => void; onDone: (p: AdsTaxPressed) => void; onUnsure: () => void }) {
  const read = useRead<AdsTaxLookAnswer>(`${PATH}/${shop.toLowerCase()}/look?to=${to}`)
  if (read.data) return <TaxLook key={read.data.look.seen} answer={read.data} backTo={backTo} onAgain={() => read.again(true)} onClose={onClose} onDone={onDone} onUnsure={onUnsure} />
  return (
    <Modal open size="xl" initialFocus="dialog" returnFocusTo={backTo} onClose={onClose} title={titleOf(shop, to, more)} subtitle="First look at what it changes." footer={<><span className="ads-grow" /><Button onClick={onClose}>Not now</Button></>}>
      {read.error ? <NotRead what="What this changes" onRetry={() => read.again(true)}>The switch stands as before. {read.error}</NotRead> : <Skeleton height={320} />}
    </Modal>
  )
}

/** The window once Nexus knows what changes. What stands here is what the press sends back. */
export function TaxLook({ answer: first, backTo, onAgain, onClose, onDone, onUnsure }: { answer: AdsTaxLookAnswer; backTo?: () => HTMLElement | null; onAgain: () => void; onClose: () => void; onDone: (p: AdsTaxPressed) => void; onUnsure: () => void }) {
  const [look, setLook] = useState(first.look), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), [all, setAll] = useState(false)
  const to = look.to, closed = taxNeedsSays(first), ebay = look.shop === 'EBAY', most = look.most.map((x) => ({ x, r: lineRow(x, to) })).filter((m): m is typeof m & { r: NonNullable<typeof m.r> } => !!m.r), losses = (look.losses?.lines ?? []).map((x) => ({ x, r: lineRow(x, to)! })), moves = to === 'off' ? look.counts.up : look.counts.down
  const press = async () => {
    setBusy(true); setNo(null)
    try {
      const { status, body } = await post({ method: 'POST', path: `/api${PATH}/${look.shop.toLowerCase()}`, body: { on: to === 'on', seen: look.seen, ...(look.raises ? { understood: sure } : {}) } })
      if (status < 300) { onDone(body as unknown as AdsTaxPressed); return }
      // Something else stands there now: the window shows that, and the tick is asked again.
      const next = (body as { look?: AdsTaxLookAnswer['look'] }).look
      if (next) { setLook(next); setSure(false) }
      if (isLost({ status })) onUnsure()
      setNo(isLost({ status }) ? lostWords('switched') : serverWords(body.error, { status }))
    } catch { onUnsure(); setNo(lostWords('switched')) }
    setBusy(false)
  }
  return (
    <Modal open size="xl" initialFocus="dialog" returnFocusTo={backTo} onClose={() => { if (!busy) onClose() }} title={titleOf(look.shop, to, look.markets.some((m) => m.already))} subtitle={to === 'on' ? 'Look first, then say yes. You can switch it off again.' : 'Look first, then say yes. Ads may cost more after this.'}
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Not now</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : closed ?? (look.raises && !sure ? 'Tick the box first' : null)} onClick={() => void press()}>{busy ? 'Switching…' : to === 'on' ? 'Yes, take the tax out' : 'Yes, put the tax back in'}</Button></>}>
      <div className="ads-col ads-gap">
        {no && <NotDone title="Not switched" words={no} />}
        <Banner tone={to === 'off' ? 'warning' : 'info'} title={taxLookHead(look)} action={look.unread ? <Button size="sm" onClick={onAgain}>Try again</Button> : undefined}><Lines list={look.says} /></Banner>
        {closed && <Banner tone="info" title="You cannot press this">{closed}</Banner>}
        {look.markets.length > 0 && <Block title="Each market" note={ebay ? 'How many listings with an ad get another number.' : 'How many products with an ad get another number.'}><Table label="Each market" columns={['Market', 'Down', 'Up', 'The same']} widths={['61%', '13%', '13%', '13%']} align={[undefined, 'right', 'right', 'right']} rows={marketRows(look).map((m) => ({ id: m.id, cells: [<span key="m" className="ads-two-line ads-i-long"><b>{m.market}</b><em>{m.holds}</em></span>, count(m.down), count(m.up), count(m.same)] }))} /></Block>}
        {losses.length > 0 && <Block title={lossTitle(look, look.losses!)} note={lossNote(to)}>
          <Table label="Ad groups that a loss moves" columns={['Ad group', 'Market', 'Now', moves ? 'After' : 'Then']} widths={['50%', '22%', '14%', '14%']} align={[undefined, undefined, 'right', 'right']}
            rows={losses.map(({ x, r }) => ({ id: x.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{groupName(x)}</b><em>{losesNames(x)}</em></span>, x.market, r.now, <b key="a">{r.next}</b>] }))} /></Block>}
        {look.movers.length > 0 && <Block title="What takes this number"><Table label="What takes this number" columns={['Name', 'How']} widths={['60%', '40%']} rows={look.movers.map((m) => ({ m, r: moverRow(m) })).map(({ m, r }) => ({ id: `${m.kind}:${m.id}`, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{r.name}</b><em>{r.under}</em></span>, <Tag key="h" tone={r.tone}>{r.how}</Tag>] }))} /></Block>}
        {most.length > 0 && <Block title={mostTitle(look)} note="What a sale leaves for ads.">
          <Table label={mostTitle(look)} columns={[ebay ? 'Listing' : 'Product', 'Market', 'Now', moves ? 'After' : 'Then', ...(ebay ? ['Its rate'] : [])]} widths={ebay ? ['40%', '16%', '11%', '11%', '22%'] : ['50%', '22%', '14%', '14%']} align={[undefined, undefined, 'right', 'right', ...(ebay ? ['right' as const] : [])]}
            rows={most.map(({ x, r }) => ({ id: x.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{x.name}</b><em>{x.code}</em></span>, x.market, r.now, <b key="a">{r.next}</b>, ...(ebay ? [<span key="r" className="ads-two-line"><b>{percent(x.ratePct ?? null, 1)}</b>{x.firstRatePct != null && <em>first step {percent(x.firstRatePct, 1)}</em>}</span>] : [])] }))} /></Block>}
        {!!look.lowered?.lines.length && <Block title={loweredTitle(look.lowered)} note="They stay as they are now, unless a rule raises them."><Table label="Rates that rules lowered" columns={['Listing', 'Was', 'Now', 'When']} widths={['46%', '14%', '14%', '26%']} align={[undefined, 'right', 'right', undefined]} rows={(all ? look.lowered.lines : look.lowered.lines.slice(0, FIRST_LINES)).map((l) => ({ id: l.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{l.name}</b><em>{l.item}</em></span>, percent(l.fromPct ?? null, 1), <b key="t">{percent(l.toPct ?? null, 1)}</b>, whenCap(l.at)] }))} />{!all && look.lowered.lines.length > FIRST_LINES && <span><Button size="sm" variant="link" onClick={() => setAll(true)}>And {count(look.lowered.lines.length - FIRST_LINES)} more: show all</Button></span>}</Block>}
        {look.raises && <Checkbox checked={sure} disabled={busy || !!closed} onChange={(e) => setSure(e.target.checked)} label={look.unread ? 'I understand: ads may cost more after this, and Nexus could not read how much.' : 'I understand: ads may cost more after this.'} />}
      </div>
    </Modal>
  )
}
const Block = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <section className="ads-col"><h4 className="ads-h">{title}</h4>{note && <p className="ads-sub">{note}</p>}{children}</section>
