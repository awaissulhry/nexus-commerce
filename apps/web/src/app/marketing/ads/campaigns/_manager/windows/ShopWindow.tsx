'use client'

/** "At the shop": one window for two questions. Does the shop show the ads, and why not? Did my last change arrive? */
import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock3, X } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, Disclosure, KeyValue, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { isEbay } from '../changes'
import { money, whenWords } from '../format'
import { SHOP_SAYS, SHOP_WORDS, isGoingBack, shopTone } from '../levels'
import { getJson } from '../read'
import type { WindowProps } from './Windows'
import { codesWords, serverWords } from '../../../_shared/serverWords'

interface DeliveryState { campaigns: Record<string, { pending: number; orphanedAdGroups: number; liveWritesToday: number; lastSyncStatus: string | null; lastSyncError: string | null; verifiedAt: string | null } | undefined> }
/** The shop's own codes as words: CAMPAIGN_OUT_OF_BUDGET → "Campaign out of budget". */

export function ShopWindow({ line, onClose, onOpen }: WindowProps & { line: AdsManagerCampaignLine }) {
  const router = useRouter()
  const eb = isEbay(line), shop = eb ? 'eBay' : 'Amazon', channel = eb ? 'EBAY' as const : 'AMAZON' as const
  const [l, setL] = useState(line)
  const [state, setState] = useState<DeliveryState['campaigns'][string] | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    // The list may stand on other columns: these two parts are asked here.
    void getJson<{ lines: AdsManagerCampaignLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', campaign: line.id, size: '25', sets: 'settings,delivery', fresh: '1', status: 'on,sleeping,paused,archived,ended,draft' })}`, stop.signal).then((a) => { const x = a.lines.find((y) => y.key === line.key); if (x) setL(x) }).catch(() => {})
    if (!eb) void getJson<DeliveryState>('/advertising/delivery-state', stop.signal).then((d) => setState(d.campaigns[line.id] ?? null)).catch(() => {})
    return () => stop.abort()
  }, [line, eb])
  // On its own page there is nothing to open.
  const page = eb ? `/marketing/ads/ebay/campaigns/${l.id}` : `/marketing/ads/campaigns/${l.id}`, here = usePathname() === page
  const d = l.delivery, word = d?.shop ?? 'unknown', ok = word === 'shows', last = d?.lastChange
  const change = (what: string, start?: 'archive') => onOpen({ kind: 'change', ids: [l.id], what, ...(start ? { start } : {}) })
  const portfolio = l.portfolio
  const fix: Partial<Record<typeof word, [string, () => void]>> = { budget_used_up: ['Raise the budget…', () => change('budget')], paused: ['Start it…', () => change('onoff')], ...(portfolio ? { portfolio_cap: ['Open the portfolio', () => router.push(`/marketing/ads/portfolios/${portfolio.id}`)] } : {}), no_stock: ['Open the campaign', () => router.push(eb ? `/marketing/ads/ebay/campaigns/${l.id}` : `/marketing/ads/campaigns/${l.id}`)], not_complete: ['Open the campaign', () => router.push(`/marketing/ads/campaigns/${l.id}`)] }
  const words = (Object.keys(SHOP_SAYS) as Array<keyof typeof SHOP_SAYS>).filter((k) => !SHOP_SAYS[k].only || SHOP_SAYS[k].only === channel)
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={l.name} subtitle={`What ${shop} does with it now`}
      footer={<>{!here && <Button onClick={() => { onClose(); router.push(page) }}>Open the campaign</Button>}<span className="am-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="am-col am-gap">
        <Banner tone={ok ? 'success' : shopTone(word) === 'danger' ? 'danger' : shopTone(word) === 'neutral' ? 'info' : 'warning'} title={ok ? `${shop} shows the ads` : `Not shown: ${SHOP_WORDS[word].charAt(0).toLowerCase()}${SHOP_WORDS[word].slice(1)}`} action={fix[word] && <Button size="sm" onClick={fix[word]![1]}>{fix[word]![0]}</Button>}>
          {SHOP_SAYS[word].says}{l.low && ok ? isGoingBack(l.low) ? ' The old bids are coming back now.' : ' But the bids are very low now, so almost nobody sees them.' : ''}{d?.reasons.length && codesWords(d.reasons) ? ` ${shop} says: ${codesWords(d.reasons)}.` : ''}
        </Banner>
        <div>
          <h4 className="am-h">Did my last change arrive?</h4>
          <KeyValue columns={2} phoneColumns={1} labelCase="sentence" items={[
            { label: 'Last change', value: <span className="am-lv">{last?.state === 'arrived' ? <><CheckCircle2 size={14} aria-hidden className="am-good" /> Arrived{last.at ? `, ${whenWords(last.at)}` : ''}</> : last?.state === 'on_its_way' ? <><Clock3 size={14} aria-hidden /> On its way{last.at ? ` since ${whenWords(last.at)}` : ''}</> : last?.state === 'refused' ? <span className="am-warnword"><X size={14} aria-hidden /> Refused{last.at ? `, ${whenWords(last.at)}` : ''}</span> : last?.state === 'test_mode' ? 'Test mode: nothing is sent' : 'Nothing was sent'}</span> },
            { label: 'Why', value: last?.why ?? state?.lastSyncError ? serverWords(last?.why ?? state?.lastSyncError, { currency: l.currency, shop: shop === 'eBay' ? 'eBay' : 'Amazon' }) : 'Nothing to say' },
            ...(eb ? [] : [{ label: 'Waiting to go', value: state ? (state.pending ? `${state.pending} ${state.pending === 1 ? 'change' : 'changes'}` : 'None') : '…' }, { label: 'Sent today', value: state ? `${state.liveWritesToday} ${state.liveWritesToday === 1 ? 'change' : 'changes'}` : '…' }, { label: `Nexus last looked at ${shop}`, value: state ? whenWords(state.verifiedAt) : '…' }]),
            { label: 'Bids', value: isGoingBack(l.low) ? 'The old bids are coming back' : l.low ? `Very low since ${whenWords(l.low.since)}${l.low.floorCents != null ? ` (${money(l.low.floorCents, l.currency)})` : ''}. The normal bids come back` : 'As they are set' },
          ]} />
          {!!state?.orphanedAdGroups && <p className="am-check warn"><AlertTriangle size={14} aria-hidden /><span>{state.orphanedAdGroups} {state.orphanedAdGroups === 1 ? 'ad group is' : 'ad groups are'} gone at Amazon. {state.orphanedAdGroups === 1 ? 'It costs' : 'They cost'} nothing. Open the campaign to look.</span></p>}
        </div>
        <Disclosure summary={`All words of this list (${words.length})`}><SummaryTable label="Words" density="roomy" stackOnPhone columns={['Word', 'What it means']} widths={['28%', '72%']} align={[undefined, 'left']} rows={words.map((w) => ({ id: w, cells: [<Tag key="t" tone={shopTone(w)}>{SHOP_WORDS[w]}</Tag>, SHOP_SAYS[w].says] }))} /></Disclosure>
      </div>
    </Modal>
  )
}
