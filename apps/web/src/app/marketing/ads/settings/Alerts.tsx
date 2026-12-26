'use client'

/** Ads settings › Alerts and messages: when Nexus warns, what it always tells, the Monday letter, and the other mails. */
import { useState } from 'react'
import { Bell, Eye, Hourglass, Info, KeyRound, Mail, Moon, OctagonX, Send, Smartphone } from 'lucide-react'
import type { AdsTodayAlerts, AdsTodayLimit } from '@nexus/shared/ads-today'
import { FEATURES } from '@nexus/shared/permissions'
import { Banner, Listbox } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../_frame'
import { SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Planned } from '../_parts/Planned'
import { plural } from '../_today/values'
import { count } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { LetterWindow, SendWindow, type Gates } from '../changelog/windows'
import { useWarn, WarnLines } from '../health/WarnLines'
import { Swap } from '../_parts/Swap'

const HEALTH = '/marketing/ads/health'
const LETTER: Readonly<Record<Gates['state'], string>> = { off: 'It is switched off on the server. An admin turns it on there.', 'dry-run': 'The letter is made each Monday, but mails of Nexus are off on the server: nothing is sent.', live: 'It goes out each Monday morning.' }

export function Alerts() {
  const limits = useRead<{ limits: AdsTodayLimit[] }>('/advertising/today/limits'), now = useRead<AdsTodayAlerts>('/advertising/today/alerts?days=7'), letter = useRead<{ gates: Gates }>('/advertising/digest/weekly'), may = usePermission(FEATURES.adsAutomationManage), held = may ? null : 'Needs the permission to change the automation', [said, setSaid] = useState<{ words: string; good: boolean } | null>(null), w = useWarn(limits.data?.limits ?? null, () => { limits.again(); now.again(); setSaid({ words: 'Saved. The alerts count with the new limits.', good: true }) })
  const [shop, setShop] = useState(''), [win, setWin] = useState<'letter' | 'send' | null>(null), open = now.data?.alerts.filter((a) => !a.mark || a.mark.state === 'seen').length ?? null, quiet = now.data?.alerts.filter((a) => a.mark?.state === 'quiet').length ?? 0, g = letter.data?.gates ?? null
  return (
    <>
      {said && <Banner tone={said.good ? 'success' : 'warning'} title={said.words} onDismiss={() => setSaid(null)} />}
      <Card title="When to warn me" sub="Your own limits. This is the same list as on Alerts & health: change it here or there." right={<div className="ads-row tight"><Listbox size="sm" width={150} ariaLabel="Shop" value={shop} onChange={setShop} options={[{ value: '', label: 'Both shops' }, { value: 'amazon', label: 'Amazon' }, { value: 'ebay', label: 'eBay' }]} /><Button size="sm" asChild><AdsLink href={HEALTH}>{open === null ? 'Open the alerts' : `Alerts now: ${count(open)}`}</AdsLink></Button></div>}>
        <WarnLines w={w} limits={limits.data?.limits ?? null} error={limits.error} held={held} shop={(shop || null) as 'amazon' | 'ebay' | null} onRetry={() => limits.again()} />
        <p className="ads-i-note"><Info size={13} aria-hidden /><span>They look at 7 full days, today is not counted. The alerts stand on Alerts & health. The bell rings today only when Nexus stops or a helper fails. <Planned>Bell and mail for each of these: </Planned></span></p>
        {w.changed.length > 0 && <EditModeBar message={<><b>{plural(w.changed.length, 'limit')}</b> changed, not saved</>} count={w.changed.length} applyLabel={<Swap now={w.busy ? 'Saving…' : 'Save'} all={['Saving…', 'Save']} />} onApply={() => { if (!held && !w.held && !w.busy) void w.save() }} onDiscard={w.reset} />}
      </Card>
      <Card title="Always told" sub="About Nexus itself. These cannot be switched off."><div>
        <SetRow icon={<OctagonX size={16} />} tone="danger" title="The emergency brake stopped Nexus, or a helper fails again and again" sub="In the bell, at once. How you hear it, you choose in Commerce"><Tag tone="positive">Always</Tag></SetRow>
        <SetRow icon={<KeyRound size={16} />} tone="neutral" title="A login of a shop ends, or a shop refuses it" sub="The page Connections says it 60 days before"><Button size="sm" asChild><AdsLink href="/marketing/ads/settings?tab=connections">Connections</AdsLink></Button></SetRow>
        <SetRow icon={<Hourglass size={16} />} tone="neutral" title="A question waits long for your answer" sub="The number stands in the menu. After 3 days most questions go away"><Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions">Suggestions</AdsLink></Button></SetRow>
      </div></Card>
      <div className="ads-i-split">
        <Card title="The Monday letter" sub="One page: what Nexus did, what it cost, what waits for you" right={g ? <Tag tone={g.state === 'live' ? 'positive' : 'warning'}>{g.state === 'live' ? 'On' : 'Not sent now'}</Tag> : undefined}>
          {letter.error && !g ? <NotRead what="The Monday letter" onRetry={() => letter.again()}>{letter.error}</NotRead> : !g ? <Skeleton height={90} /> : <><p>{LETTER[g.state]} {g.recipientCount ? `It goes to ${plural(g.recipientCount, 'address', 'addresses')}, written down on the server.` : 'No address is written down on the server yet.'}</p>
            <div className="ads-row"><Button size="sm" onClick={() => setWin('letter')}><Eye size={13} aria-hidden /> Look at it</Button><Button size="sm" heldReason={held} onClick={() => setWin('send')}><Send size={13} aria-hidden /> Send it now…</Button><span className="ads-grow" /><Button size="sm" variant="link" asChild><AdsLink href="/marketing/ads/changelog?view=weeks">Read the weeks here</AdsLink></Button></div>
            <p className="ads-sub"><Planned>Choose the people, the day and the hour here: </Planned></p></>}
        </Card>
        <Card title="Quiet, and other mails"><div>
          <SetRow icon={<Mail size={16} />} tone="neutral" title="Reports by mail" sub="Each report has its own people and days"><Button size="sm" asChild><AdsLink href="/marketing/ads/reporting?tab=reports">Open reports</AdsLink></Button></SetRow>
          <SetRow icon={<Bell size={16} />} tone="neutral" title="Alerts you put away" sub={now.data ? (quiet ? `${plural(quiet, 'alert')} on quiet now` : 'None now') : now.error ? 'Not read' : 'Reading…'}><Button size="sm" asChild><AdsLink href={`${HEALTH}?view=quiet`}>Look</AdsLink></Button></SetRow>
          <SetRow icon={<Bell size={16} />} tone="neutral" title="How the bell and mails of Commerce reach you" sub="Orders, stock and all of Nexus"><Button size="sm" asChild><AdsLink href="/settings/notifications">In Commerce</AdsLink></Button></SetRow>
          <SetRow icon={<Moon size={16} />} tone="neutral" title="Quiet at night" sub="No mail between two hours that you choose"><Tag>Planned</Tag></SetRow>
          <SetRow icon={<Smartphone size={16} />} tone="neutral" title="On your phone" sub="A message on your phone without a mail"><Tag>Planned</Tag></SetRow></div></Card>
      </div>
      {win === 'letter' && <LetterWindow onClose={() => setWin(null)} />}
      {win === 'send' && <SendWindow gates={g} week="the last full week" onClose={() => setWin(null)} onSent={(words, good) => { setWin(null); setSaid({ words, good }) }} />}
    </>
  )
}
