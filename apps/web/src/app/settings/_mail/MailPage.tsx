'use client'

/**
 * Settings › Mail: a person who knows no terminal lets Nexus send mails. One step at a time, one button. The server says which step it is
 * (GET /api/settings/mail) and every press answers the whole page again. The key goes in and is never shown again.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, Send } from 'lucide-react'
import { Banner, Disclosure, Field, Stepper, useToast } from '@/design-system/components'
import { Button, FilterChip, Input, Skeleton, Toggle } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, send, useRead } from '../../channels/_lib/api'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { AskWindow, type Ask } from '../_parts/windows'
import { SetCard, SettingsPage } from '../_shell/SettingsShell'
import { Lines } from './Lines'
import { Mailbox } from './Mailbox'
import { keyFault, STEPS, stepIndex, topWords, waitsForLines, type MailView } from './mailModel'
import s from './mail.module.css'

type Method = 'POST' | 'PUT' | 'DELETE'
const NO_RIGHT = 'You may look at this, not change it. Ask an owner.'

export function MailPage() {
  const { has, isOwner } = useAuth()
  const { toast } = useToast()
  const [every, setEvery] = useState(0)
  const { data, error, reload, set } = useRead<{ mail: MailView }>('/settings/mail', every)
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<{ at: string; words: string } | null>(null), [ask, setAsk] = useState<Ask | null>(null)
  const mail = data?.mail, wait = mail ? waitsForLines(mail) : false
  useEffect(() => { setEvery(wait ? 20_000 : 0) }, [wait])
  const held = has('settings.workspace.edit') ? null : NO_RIGHT

  /** One press. Null = done, else why not. */
  const press = async (at: string, method: Method, path: string, body?: object, done?: string): Promise<string | null> => {
    setBusy(at); setProblem(null)
    const answer = await send<{ mail: MailView }>(method, `/settings/mail${path}`, body)
    setBusy(null)
    if (!answer.data) { setProblem({ at, words: answer.error }); return answer.error }
    const now = answer.data.mail
    set(() => ({ mail: now }))
    if (done) toast(done, 'success', { duration: 8_000 })
    return null
  }
  // A new step takes the eye and the keyboard with it, but only after a press: never when the page opens.
  const head = useRef<HTMLHeadingElement>(null), was = useRef<string | null>(null)
  useEffect(() => { if (mail && was.current && was.current !== mail.step) head.current?.focus({ preventScroll: true }); if (mail) was.current = mail.step }, [mail])

  const page = (children: ReactNode) => <SettingsPage title="Mail" subtitle="How the mails of your business leave, and how the words of your buyers come in">{children}</SettingsPage>
  if (error && !mail) return page(<Banner tone="danger" title="The page could not be read" action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{error}</Banner>)
  if (!mail) return page(<div className={s.page}><Skeleton height={72} /><Skeleton height={300} /></div>)
  const top = topWords(mail), 
    // Its place is kept free under the button, so nothing moves when the answer is a no.
    trouble = (...at: string[]) => <div className={s.say} role="status">{problem && at.includes(problem.at) && <Banner tone="danger" title="It did not work">{problem.words}</Banner>}</div>
  const look = () => void press('look', 'POST', '/look', {})

  return page(
    <div className={s.page}>
      <Banner tone={top.tone} title={top.title}>{top.words}</Banner>
      {held && <Banner tone="info" title="You can look, not change">{NO_RIGHT}</Banner>}

      <SetCard id="mail" title="Your mails" used="Resend is the company that carries the mails. Nexus sets everything up there for you">
        {mail.step !== 'ON' && <Stepper steps={STEPS.map(({ key, label }) => ({ key, label }))} current={stepIndex(mail.step)} />}
        <div className={s.step}>
          {mail.step === 'KEY' && <KeyStep head={head} busy={busy === 'key'} held={held} onSave={(key) => press('key', 'PUT', '/key', { key })} />}
          {mail.step === 'DOMAIN' && <DomainStep head={head} suggestion={mail.suggestion} busy={busy === 'domain'} held={held} onSave={(name) => void press('domain', 'PUT', '/domain', { name })} />}
          {mail.step === 'LINES' && <><h4 ref={head} tabIndex={-1}>Say to the internet that Nexus may send for {mail.domain}</h4><Lines lines={mail.lines} domain={mail.domain ?? ''} failed={mail.failed} connect={mail.connect} lookedAt={mail.lookedAt} error={mail.lookError} busy={busy === 'look'} held={held} onLook={look} /></>}
          {mail.step === 'TEST' && (
            <>
              <h4 ref={head} tabIndex={-1}>Everything is right. Try it</h4>
              <p>One mail goes to you, to <b>{mail.testTo ?? 'your address'}</b>. When Resend takes it, your mails work from then on:</p>
              <ul className={s.todo}><li>orders to suppliers, product sheets and tax papers, when somebody presses “Send”</li><li>alerts, notices and invitations to your team</li><li>nothing to your buyers by itself: that is a switch of its own, below</li></ul>
              <div className={s.main}><Button variant="primary" heldReason={held ?? (busy === 'test' ? 'It is on its way…' : mail.testTo ? null : 'Your account has no e-mail address.')} onClick={() => void press('test', 'POST', '/test', {}, `The test is on its way to ${mail.testTo}. Your mails work now.`)}><Send size={13} aria-hidden /> <SteadyWords now={busy === 'test' ? 'Sending…' : 'Send a test to me'} all={['Send a test to me', 'Sending…']} /></Button></div>
            </>
          )}
          {mail.step === 'ON' && (
            <>
              <h4 ref={head} tabIndex={-1}>Mails come from {mail.address}</h4>
              <p>A buyer or a supplier sees the name of your company in front of it. Their answers go to the e-mail in Settings, Company.</p>
              {(mail.failed || mail.lookError) && <Banner tone="warning" title="Something is not right any more" action={<Button size="sm" heldReason={held ?? (busy === 'look' ? 'Looking…' : null)} onClick={look}>Look now</Button>}>{mail.lookError ?? 'Resend does not find the lines of your domain any more. Did somebody change them? Mails may come back soon.'}</Banner>}
              <div className={s.main}><Button heldReason={held ?? (busy === 'test' ? 'It is on its way…' : null)} onClick={() => void press('test', 'POST', '/test', {}, `The test is on its way to ${mail.testTo}.`)}><Send size={13} aria-hidden /> <SteadyWords now={busy === 'test' ? 'Sending…' : 'Send a test to me'} all={['Send a test to me', 'Sending…']} /></Button></div>
            </>
          )}
          {mail.key.set && <More mail={mail} busy={busy !== null} held={held} onAsk={setAsk} press={press} />}
          {trouble('key', 'domain', 'look', 'test', 'more')}
        </div>
      </SetCard>

      <SetCard id="buyer-mails" title="Mails to buyers by themselves" used="Only for orders of your own shop. Amazon and eBay write their own mails">
        <div className={s.switch}>
          <p>“Your parcel is on its way”, “It has arrived”, and the request for a review. Off: a mail goes to a buyer only when somebody presses.{mail.buyers.byLine && ' It is on because of a line on the server.'}</p>
          <Toggle checked={mail.buyers.on} disabled={!!(held ?? (busy ? 'One moment…' : mail.buyers.on ? null : mail.buyers.held ?? (isOwner ? null : 'Only an owner can switch this on.')))} aria-label="Mails to buyers by themselves" onChange={(on) => (on ? setAsk(BUYERS(() => press('buyers', 'PUT', '/buyers', { on: true }, 'Nexus writes to buyers by itself from now on.'))) : void press('buyers', 'PUT', '/buyers', { on: false }, 'Off. A mail goes to a buyer only when somebody presses.'))} />
        </div>
        {!mail.buyers.on && (mail.buyers.held ?? (isOwner ? null : 'Only an owner can switch this on.')) && <p className={s.note}>{mail.buyers.held ?? 'Only an owner can switch this on.'}</p>}
        {problem?.at === 'buyers' && trouble('buyers')}
      </SetCard>

      <Mailbox mail={mail} busy={busy === 'box' || busy === 'look'} held={held} trouble={mail.box.step === 'START' ? trouble('box') : null} onMake={() => void press('box', 'POST', '/box', {})} onLook={look} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
    </div>,
  )
}

const BUYERS = (run: () => Promise<string | null>): Ask => ({
  title: 'Let Nexus write to buyers by itself?', verb: 'Yes, from now on', calm: true, run,
  words: <div className={s.words}><p>From now on, for each order of your own shop, a buyer gets without a press of yours:</p><ul className={s.todo}><li>a mail when the parcel leaves, and one when it is there</li><li>a request for a review, on the day that Reviews says</li></ul><p>Only parcels that arrive from now on get the request. What waited from before is not sent. You can switch it off here at any time.</p></div>,
})

interface StepProps { head: React.RefObject<HTMLHeadingElement | null>; busy: boolean; held: string | null }
function KeyStep({ head, busy, held, onSave }: StepProps & { onSave: (key: string) => Promise<string | null> }) {
  const [key, setKey] = useState('')
  const fault = keyFault(key)
  // A key that is saved leaves the page at once; a wrong one stays in the closed box, so the person can put it right.
  const save = async () => { if (fault || busy || held) return; const typed = key; if ((await onSave(typed)) === null) setKey('') }
  return (
    <form className={s.step} onSubmit={(e) => { e.preventDefault(); void save() }}>
      <h4 ref={head} tabIndex={-1}>Get a key from Resend</h4>
      <ol className={s.todo}>
        <li>Open Resend and sign in. A new account is free.</li>
        <li>Press “API Keys”, then “Create API key”. Call it Nexus.</li>
        <li>At “Permission” choose <b>Full access</b>.</li>
        <li>Copy the key. It starts with re_. Paste it here.</li>
      </ol>
      <div className={s.main}><Button asChild><a href="https://resend.com/api-keys" target="_blank" rel="noopener noreferrer">Open Resend <ExternalLink size={13} aria-hidden /></a></Button></div>
      <Field label="The key" hint="It is a secret. Nexus keeps it locked away and never shows it again." error={key && fault ? `${fault}.` : undefined}>
        <Input type="password" value={key} autoComplete="off" spellCheck={false} name="mail-service-key" fieldClassName={s.wide} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <div className={s.main}><Button type="submit" variant="primary" heldReason={held ?? (busy ? 'Nexus asks Resend…' : fault && `${fault}.`)}><SteadyWords now={busy ? 'Checking…' : 'Check and save'} all={['Check and save', 'Checking…']} /></Button></div>
    </form>
  )
}

function DomainStep({ head, suggestion, busy, held, onSave }: StepProps & { suggestion: string | null; onSave: (name: string) => void }) {
  const [there, setThere] = useState<Array<{ name: string; ready: boolean }>>([]), [typed, setTyped] = useState<string | null>(null)
  useEffect(() => { let on = true; void get<{ domains: typeof there }>('/settings/mail/domains').then(({ data }) => { if (on && data) setThere(data.domains) }); return () => { on = false } }, [])
  const name = typed ?? there.find((domain) => domain.ready)?.name ?? suggestion ?? '', good = /^[^\s@]+\.[^\s@]{2,}$/.test(name.trim())
  return (
    <form className={s.step} onSubmit={(e) => { e.preventDefault(); if (good && !busy && !held) onSave(name.trim()) }}>
      <h4 ref={head} tabIndex={-1}>Where do your mails come from?</h4>
      <p>From a part of your own domain. The mailboxes that you have stay as they are.{suggestion && !there.length && ' Nexus made one from the address of your company: you can keep it.'}</p>
      <Field label="Domain of your mails" hint={name ? `Your mails then come from mail@${name.trim().replace(/^.*@/, '')}` : 'For example post.your-shop.com'}><Input value={name} autoComplete="off" spellCheck={false} inputMode="url" fieldClassName={s.wide} onChange={(e) => setTyped(e.target.value)} /></Field>
      {there.length > 0 && <div className={s.chips} role="group" aria-label="Domains that Resend knows">{there.slice(0, 6).map((domain) => <FilterChip key={domain.name} pressed={name === domain.name} onClick={() => setTyped(domain.name)}>{domain.name}{domain.ready ? ' · ready' : ''}</FilterChip>)}</div>}
      <div className={s.main}><Button type="submit" variant="primary" heldReason={held ?? (busy ? 'Nexus sets it up at Resend…' : good ? null : 'Type a domain first.')}><SteadyWords now={busy ? 'Setting it up…' : 'Go on'} all={['Go on', 'Setting it up…']} /></Button></div>
    </form>
  )
}

/** The rare things, out of the way. */
function More({ mail, busy, held, onAsk, press }: { mail: MailView; busy: boolean; held: string | null; onAsk: (ask: Ask) => void; press: (at: string, method: Method, path: string, body?: object, done?: string) => Promise<string | null> }) {
  const [domain, setDomain] = useState(''), [front, setFront] = useState<string | null>(null), why = held ?? (busy ? 'One moment…' : null)
  const before = mail.address?.split('@')[0] ?? 'mail'
  return (
    <Disclosure summary="Change something">
      <div className={s.more}>
        {mail.domain && <Field label="What stands before the @"><Input value={front ?? before} suffix={`@${mail.domain}`} fieldClassName={s.wide} autoComplete="off" onChange={(e) => setFront(e.target.value)} /></Field>}
        {mail.domain && <div className={s.main}><Button size="sm" heldReason={why ?? (!front || front.trim() === before ? 'Type another name first.' : null)} onClick={() => void press('more', 'PUT', '/sender', { name: front }, 'Saved.').then((no) => { if (!no) setFront(null) })}>Save the name</Button></div>}
        {mail.domain && <Field label="Take another domain" hint="Your mails stop until the new one is ready"><Input value={domain} placeholder="post.your-shop.com" fieldClassName={s.wide} autoComplete="off" onChange={(e) => setDomain(e.target.value)} /></Field>}
        {mail.domain && <div className={s.main}><Button size="sm" heldReason={why ?? (domain.trim() ? null : 'Type a domain first.')} onClick={() => onAsk({ title: 'Take another domain?', verb: 'Take it', words: 'Your own mails stop until the lines of the new domain are seen and you sent a test again.', run: async () => { const no = await press('more', 'PUT', '/domain', { name: domain }); if (!no) setDomain(''); return no } })}>Take this domain</Button></div>}
        <div className={s.main}>
          {mail.step === 'ON' && <Button size="sm" heldReason={why} onClick={() => onAsk({ title: 'Stop your own mails?', verb: 'Stop them', words: mail.server.sends ? 'Mails then leave by the server again. Everything that you set up stays.' : 'No mail leaves then: not to suppliers, not to your team. Everything that you set up stays, and one test starts it again.', run: () => press('more', 'POST', '/stop', {}) })}>Stop my mails</Button>}
          <Button size="sm" variant="danger-outline" heldReason={why} onClick={() => onAsk({ title: 'Take the key away?', verb: 'Take it away', words: 'Nexus forgets the key, the domain and the mailbox for the chats. No mail of your own leaves or comes in after that. At Resend everything stays: delete the key there too.', run: () => press('more', 'DELETE', '/key') })}>Take the key away</Button>
        </div>
      </div>
    </Disclosure>
  )
}
