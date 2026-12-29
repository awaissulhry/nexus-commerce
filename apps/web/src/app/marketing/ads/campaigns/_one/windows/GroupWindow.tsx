'use client'

/** A new ad group: its name and the bid its keywords start with. */
import { useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { adsAdd } from '../../../_shared/adsWrite'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { isEbay, isTest } from '../../_manager/changes'
import { readNumber } from '../../_manager/format'
import { Go, GoesTo, KeepFocus } from '../../_manager/parts'
import { noteChange } from '../../_manager/read'
import { post, type Outcome } from '../../_manager/send'
import { bidWrong } from './words'
import { addedWords, plainWords, serverWords } from '../../../_shared/serverWords'
import { startsLow } from '../../../_shared/startsLow'

export function GroupWindow({ line, onClose, onChanged }: { line: AdsManagerCampaignLine; onClose: () => void; onChanged: (o: readonly Outcome[]) => void }) {
  const ebay = isEbay(line), shop = ebay ? 'eBay' : 'Amazon', test = isTest(line), [name, setName] = useState(''), [bid, setBid] = useState('0.50'), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const n = readNumber(bid), low = n == null ? 'Type a start bid first' : bidWrong(n, ebay, line.currency), auto = line.kind === 'sp_auto', starts = n == null || auto ? null : startsLow(line, Math.round(n * 100))
  const go = async () => {
    setBusy(true)
    let ok = false, words = ''
    if (ebay) {
      try { const { status, body } = await post({ method: 'POST', path: `/api/ebay-ads/campaigns/${encodeURIComponent(line.id)}/ad-groups`, body: { name: name.trim(), defaultBidCents: Math.round(n! * 100) } }); ok = status < 300 && body.ok !== false; words = ok ? '' : serverWords(body.error ?? body.message, { currency: line.currency, shop: 'eBay', status }) } catch { words = 'No answer from Nexus. Look at the list before you press again.' }
    } else { const r = await adsAdd('/api/advertising/adgroups/create', { campaignId: line.id, name: name.trim(), defaultBidEur: n! }); ok = r.added || r.savedOnly; words = r.savedOnly ? `Saved in Nexus only. ${plainWords(r.reason, { currency: line.currency })}` : r.added ? (r.kept ? `${addedWords(r, { currency: line.currency })}.` : '') : serverWords(r.reason, { currency: line.currency }) }
    noteChange(); setBusy(false); setSaid({ ok, words })
    if (ok) onChanged([{ step: { id: 'group', kind: 'name', line, now: '', next: '', to: 'shop', req: { method: 'POST', path: '', body: {} } }, state: 'saved' }])
  }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title="New ad group" subtitle={auto ? 'A group of products in this campaign. Amazon finds the searches.' : 'A group of keywords and products in this campaign.'}
      footer={said?.ok ? <><KeepFocus /><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><span><b>“{name.trim()}” is there.</b> {said.words || (test ? 'Test mode: nothing went to the shop.' : `Now give it ${auto ? 'products' : 'products and keywords'}.`)}</span></span><span className="am-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>
        : <><GoesTo to={test ? 'Nexus' : shop} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!name.trim() ? 'Give it a name first' : low} onClick={() => void go()}>Make the ad group</Go></>}>
      <div className="am-col am-gap">{said && !said.ok && <Banner tone="danger" title="It was not made">{said.words}</Banner>}
        <div className="am-two-cards"><Field label="Name"><Input data-autofocus value={name} disabled={said?.ok} maxLength={ebay ? 80 : 255} onChange={(e) => setName(e.target.value)} placeholder="For example: winter words" /></Field><Field label="Start bid" hint={starts ?? '0,50 and 0.50 both work'}><Input prefix={currencySymbol(line.currency)} inputMode="decimal" value={bid} disabled={said?.ok} onChange={(e) => setBid(e.target.value)} aria-label="Start bid" /></Field></div>
      </div>
    </Modal>
  )
}
