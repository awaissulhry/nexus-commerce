'use client'

/**
 * Messages › Settings: "Does each channel read and send?" Left: every account in one row, with the steps still to do in
 * plain words. Right: reply time, who answers, signature, privacy. Nothing here can send a message to a buyer.
 */
import { useState, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type { SourceView } from '@nexus/shared/messages'
import { Banner, EmptyState, useToast } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { useConnectPopup } from '../../../settings/channels/useConnectPopup'
import { useNow } from '../../_lib/useNow'
import { clockAt } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { MessagesPage } from '../../_shell/MessagesShell'
import { AccountRow, StateMark } from './AccountRow'
import { SendingAddress } from './SendingAddress'
import { SideCards } from './SideCards'
import { summaryOf, testable } from './settingsModel'
import { useSettings } from './useSettings'
import { useSources } from './useSources'
import s from './settings.module.css'

const NO_RIGHT = 'You can look. Ask an owner for the right to manage messages.'

export function SettingsClient() {
  const { user, has } = useAuth()
  const { toast } = useToast()
  const held = has('messages.manage') ? null : NO_RIGHT
  const sources = useSources()
  const { settings, people, error: settingsError, reload, save } = useSettings()
  const now = useNow(60_000)
  const [asking, setAsking] = useState(false)
  const [sending, setSending] = useState<SourceView | null>(null)
  const popup = useConnectPopup(
    () => { toast('eBay is connected again. The next read starts within 5 minutes.', 'success', { duration: 6_000 }); void sources.refresh() },
    () => void sources.refresh(),
  )
  const count = testable(sources.rows).length
  const testAll = async () => { setAsking(true); await sources.testAll(); setAsking(false) }
  const meta = sources.rows.some((row) => row.kind === 'META_API')

  return (
    <MessagesPage title="Settings" kind="page" actions={<Button size="sm" heldReason={held ?? (asking ? 'The test runs.' : count === 0 ? 'No account can be tested now.' : null)} onClick={() => void testAll()}><RefreshCw size={14} aria-hidden />Test all</Button>}>
      <div className={s.page} data-messages-area="">
        <section className={s.card} aria-label="Channels">
          <header className={s.cardHead}><h2>Channels</h2>{sources.rows.length > 0 && <span role="status">{summaryOf(sources.rows)}</span>}</header>
          {sources.error && <div className={s.banner}><Banner tone="danger" title="The accounts could not be read." action={<Button size="sm" onClick={() => void sources.refresh()}>Try again</Button>}>{sources.readAt ? `${sources.error} Last read ${clockAt(sources.readAt)}.` : sources.error}</Banner></div>}
          {popup.error && <div className={s.banner}><Banner tone="danger" title="The sign-in did not start.">{popup.error}</Banner></div>}
          {sources.loading ? <Waiting /> : (
            <>
              <div className={s.cols} aria-hidden><span>Account</span><span>We read</span><span>We send</span><span>State</span><span /></div>
              {!sources.error && sources.rows.length === 0 && <EmptyState title="No shop account is connected yet" description="Connect Amazon, eBay, Shopify or Etsy first. Then its messages can come in here." action={<Button asChild variant="primary"><Link href="/settings/channels">Open Channels</Link></Button>} />}
              {sources.rows.map((source) => (
                <AccountRow key={source.id} source={source} now={now} busy={sources.busy.has(source.id)} held={held} connecting={!!popup.connecting} actions={sources}
                  onConnect={() => void popup.start('EBAY', { intent: 'reconnect', targetConnectionId: source.connectionId ?? undefined })} onSendingAddress={() => setSending(source)} />
              ))}
              {!meta && <Later mark={<ChannelMark channel="INSTAGRAM" />} name="Instagram, Facebook" sub="1 page" reads="Not connected" readsSub="Comes in a later step" sends="Until 24 h after their words" sendsSub="Then only a person, with Meta’s yes" />}
              <Later mark={<Tag tone="neutral">Later</Tag>} name="WhatsApp" sub="Only your own shop" reads="Not connected" readsSub="Never for Amazon buyers" sends="Buyer must say yes first" sendsSub="Meta checks every text" />
            </>
          )}
        </section>
        {settings ? <SideCards settings={settings} people={people} me={user?.id ?? null} held={held} onSave={save} />
          : settingsError ? <div className={s.side}><Banner tone="danger" title="The settings could not be read." action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{settingsError}</Banner></div>
            : <div className={s.side} aria-busy="true"><Skeleton height={214} radius={12} /><Skeleton height={148} radius={12} /><Skeleton height={122} radius={12} /></div>}
      </div>
      {sending && <SendingAddress source={sending} onClose={() => setSending(null)} onSave={(sendingAddress) => sources.change(sending, { sendingAddress })} />}
    </MessagesPage>
  )
}

const Waiting = () => <div className={s.waiting} aria-busy="true" aria-label="The accounts are being read">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={42} radius={8} />)}</div>

/** A channel that is not there yet: it says so, and nothing can be pressed. */
function Later({ mark, name, sub, reads, readsSub, sends, sendsSub }: { mark: ReactNode; name: string; sub: string; reads: string; readsSub: string; sends: string; sendsSub: string }) {
  return (
    <article className={s.account} aria-label={`${name}: comes later`}>
      <div className={s.line}>
        <div className={s.who}>{mark}<span className={s.two}><b>{name}</b><span>{sub}</span></span></div>
        <span className={s.two}><span className={s.label}>We read</span><span className={s.main}>{reads}</span><span>{readsSub}</span></span>
        <span className={s.two}><span className={s.label}>We send</span><span className={s.main}><span>{sends}</span></span><span title={sendsSub}>{sendsSub}</span></span>
        <StateMark words="Later" tone="neutral" /><span />
      </div>
    </article>
  )
}
