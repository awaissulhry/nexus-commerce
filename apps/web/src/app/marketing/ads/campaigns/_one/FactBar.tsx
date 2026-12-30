'use client'

/** One line of facts about a campaign: does it run, its money, its target, its places, who sets the bids. A press changes one. */
import { CheckCheck, Clock, LockKeyhole, Moon, Timer } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsOneCampaign } from '@nexus/shared/ads-one'
import type { ReactNode } from 'react'
import { Button, Tag, Toggle, Tooltip } from '@/design-system/primitives'
import { isBrand, isEbay, isTest, notForYouWhy, placesWords, shopHeldWhy, heldWhy } from '../_manager/changes'
import { setterWords } from '../_manager/columns'
import { DASH, money, percent, whenWords } from '../_manager/format'
import { SETTER_WORDS, SHOP_WORDS, STATUS_WORDS, isGoingBack, limitPauseWhy, limitPauseWords, lowShort, shopTone } from '../_manager/levels'
import { Name } from '../_manager/parts'
import { agoWords } from './numbers'

const Fact = ({ children, wide, last, tone }: { children: ReactNode; wide?: boolean; last?: boolean; tone?: string }) => <span className={`am-fact${wide ? ' am-wide' : ''}${last ? ' am-last' : ''}`} data-tone={tone}>{children}</span>
export const PressFact = ({ onClick, held, label, wide, children }: { onClick: () => void; held?: string | null; label: string; wide?: boolean; children: ReactNode }) => <Button variant="ghost" className={`am-fact${wide ? ' am-wide' : ''}`} onClick={onClick} heldReason={held ?? undefined} aria-haspopup="dialog" aria-label={label}>{children}</Button>
export { Fact }

export const WhoTag = ({ who }: { who: AdsManagerCampaignLine['setBy'] }) => <Tag tone={!who || who.kind === 'nobody' ? 'warning' : who.kind === 'person' ? 'neutral' : 'info'} title={who?.name ? `${SETTER_WORDS[who.kind]}: ${who.name}` : undefined} className="am-tag1"><Name>{setterWords(who)}</Name></Tag>
export const rateSpan = (r: { min: number; max: number } | null | undefined): string => (r === undefined ? DASH : !r ? 'By listing' : r.min === r.max ? percent(r.min, 1) : `${percent(r.min, 1)} to ${percent(r.max, 1)}`)

/** "Same as at Amazon, 12 min ago", or what is still on its way. */
export function SameFact({ line: l, readAt }: { line: AdsManagerCampaignLine; readAt: string | null }) {
  const shop = isEbay(l) ? 'eBay' : 'Amazon', c = l.delivery?.lastChange, ago = agoWords(readAt)
  if (isTest(l)) return <Fact last tone="wait"><Clock size={14} aria-hidden /> Test mode{ago ? `, read ${ago}` : ''}</Fact>
  if (c?.state === 'on_its_way') return <Fact last tone="wait"><Clock size={14} aria-hidden /> Your last change is on its way to {shop}</Fact>
  if (c?.state === 'refused') return <Fact last tone="wait"><Clock size={14} aria-hidden /> <span className="am-warnword">{shop} refused the last change{c.at ? `, ${whenWords(c.at)}` : ''}</span></Fact>
  return <Fact last><CheckCheck size={14} aria-hidden /> {ago ? `Same as at ${shop}, ${ago}` : `Not read from ${shop} yet`}</Fact>
}

export function FactBar({ head, onOpen }: { head: AdsOneCampaign; onOpen: (what: 'onoff' | 'shop' | 'budget' | 'acos' | 'places' | 'rate' | 'giveback') => void }) {
  const l = head.line, s = l.settings!, d = l.delivery, held = shopHeldWhy(l), shut = l.limitPause ? heldWhy(l) : held, over = l.status === 'archived' || l.status === 'ended', on = l.status === 'on' || l.status === 'sleeping'
  const plan = l.setBy?.kind === 'plan' || l.setBy?.kind === 'brain', locks = l.auto?.locks ?? [], general = l.kind === 'ebay_general', rule = s.rateBy === 'by_rule', shop = s.rateBy === 'shop'
  return (
    <div className="am-factbar">
      <Fact>
        {over || shut ? <Tooltip label={over ? `${STATUS_WORDS[l.status]} for ever` : shut} portal><span><Toggle checked={on} disabled aria-label="The campaign runs" /></span></Tooltip> : <Toggle checked={on} onChange={() => onOpen('onoff')} aria-label="The campaign runs" />}
        <b>{over ? STATUS_WORDS[l.status] : l.status === 'sleeping' ? 'Sleeps' : on ? 'On' : 'Off'}</b>
        {d && <Button variant="ghost" size="xs" className="am-tagbtn" onClick={() => onOpen('shop')} aria-haspopup="dialog" aria-label={`${SHOP_WORDS[d.shop]}. Why, and did my last change arrive?`}><Tag tone={shopTone(d.shop)}>{SHOP_WORDS[d.shop]}</Tag></Button>}
      </Fact>
      {l.low && <Fact><span className="am-low">{isGoingBack(l.low) ? <Clock size={11} aria-hidden /> : <Moon size={11} aria-hidden />} {lowShort(l.low)}</span>{isGoingBack(l.low) ? null : <Button size="xs" heldReason={held ?? undefined} onClick={() => onOpen('giveback')}>Give back…</Button>}</Fact>}
      {l.limitPause && <Fact><Tooltip label={limitPauseWhy(l.limitPause)} portal><span className="am-low">{l.limitPause.coming ? <Clock size={11} aria-hidden /> : <Moon size={11} aria-hidden />} {limitPauseWords(l.limitPause)}</span></Tooltip>{!l.limitPause.coming && <Button size="xs" heldReason={heldWhy(l) ?? undefined} onClick={() => onOpen('onoff')}>Turn on…</Button>}</Fact>}
      {locks.length > 0 && <Fact><LockKeyhole size={13} aria-hidden /><b>{locks.join(', ')}</b><em>only you</em></Fact>}
      {general ? <PressFact held={heldWhy(l) ?? notForYouWhy(l, 'rate')} onClick={() => onOpen('rate')} label="The rate. Change it"><em>Rate</em><b>{rule || shop ? `${shop ? 'to ' : ''}${percent(shop ? head.ebay?.rateCapPct ?? s.ratePct : s.ratePct, 1)}${rule ? ' for all' : ''}` : rateSpan(head.ebay ? head.ebay.rates : null)}</b><em>{shop ? 'eBay moves it each day' : rule ? 'only when it sells' : `${s.products} listings, each its own`}</em></PressFact>
        : s.budgetCents !== null && <PressFact held={held ?? notForYouWhy(l, 'budget')} onClick={() => onOpen('budget')} label="The budget a day. Change it"><em>Budget a day</em><b>{money(s.budgetCents, l.currency)}</b>{!isBrand(l) && <em>{d?.budgetUsed ? `${Math.round(d.budgetUsed.pct)}% used ${d.budgetUsed.day}` : 'use not reported yet'}</em>}</PressFact>}
      {l.kind === 'ebay_smart' && <Fact><em>Highest price of a click</em><b>{head.ebay && head.ebay.maxClickCents === undefined ? DASH : head.ebay?.maxClickCents != null ? money(head.ebay.maxClickCents, l.currency) : 'set at the start'}</b><em>fixed since the start</em></Fact>}
      {!isEbay(l) && <PressFact held={heldWhy(l) ?? notForYouWhy(l, 'acos')} onClick={() => onOpen('acos')} label="The target ACoS. Change it"><em>Target ACoS</em><b>{s.targetAcosPct === undefined ? DASH : s.targetAcosPct === null ? 'None' : percent(s.targetAcosPct, Number.isInteger(s.targetAcosPct) ? 0 : 1)}</b></PressFact>}
      {s.places && <PressFact held={held} onClick={() => onOpen('places')} label="Places: top of search, rest of search, product pages. Change them"><em>Places</em><b>{placesWords(s.places)}</b>{plan && <Tooltip label={`${l.setBy!.kind === 'brain' ? 'The Brain' : 'The hourly plan'} writes them again every hour`} portal><Timer size={13} aria-hidden /></Tooltip>}</PressFact>}
      <Fact><em>{general ? 'Rate set by' : 'Bids set by'}</em>{l.kind === 'ebay_smart' || l.kind === 'ebay_offsite' ? <Tag>eBay</Tag> : <WhoTag who={l.setBy} />}</Fact>
      <SameFact line={l} readAt={head.readAt} />
    </div>
  )
}
