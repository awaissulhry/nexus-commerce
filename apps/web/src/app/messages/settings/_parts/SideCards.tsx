'use client'

/** The four cards beside the accounts: reply time, who answers, signature, privacy. Every change saves itself. */
import { useEffect, useState, type ReactNode } from 'react'
import { Lock, Plus } from 'lucide-react'
import { channelName, type MessageSettingsView, type PersonView } from '@nexus/shared/messages'
import { Listbox, Menu } from '@/design-system/components'
import { Input, Toggle } from '@/design-system/primitives'
import { ChannelMark } from '../../_parts/ChannelMark'
import { GOAL_ROWS, goalChoices, goalOf, keepChoices, OWNER_GROUPS, ownerOf, shownGroups, withOwner } from './settingsModel'
import s from './settings.module.css'

export function SideCard({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.card} aria-label={title}>
      <header className={s.cardHead}><h2>{title}</h2>{aside}</header>
      {children}
    </section>
  )
}
const Fixed = ({ children }: { children: ReactNode }) => <span className={s.locked}><Lock size={12} aria-hidden />{children}</span>

export interface SideCardsProps {
  settings: MessageSettingsView
  people: PersonView[]
  me: string | null
  held: string | null
  onSave: (change: Partial<MessageSettingsView>) => void
}

export function SideCards({ settings, people, me, held, onSave }: SideCardsProps) {
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  const groups = shownGroups(settings.owners, added)
  const left = OWNER_GROUPS.filter((group) => !groups.includes(group))
  /** You first, then the team; somebody who left still shows until another one is picked. */
  const choices = (current: string | null) => [
    ...(me ? [{ value: me, label: 'You' }] : []), ...people.filter((person) => person.id !== me).map((person) => ({ value: person.id, label: person.name })),
    ...(current && current !== me && !people.some((person) => person.id === current) ? [{ value: current, label: 'Not in the team' }] : []), { value: '', label: 'Nobody' },
  ]
  return (
    <div className={s.side}>
      <SideCard title="Reply time" aside={<span>Red {settings.redBeforeHours} h before the end</span>}>
        <div className={s.rows}>{GOAL_ROWS.map((row) => {
          const goal = goalOf(settings, row.channel)
          return (
            <div key={row.channel}>
              <span className={s.markCol}><ChannelMark channel={row.channel} /></span><span className={s.rule}>{row.rule}</span>
              <Listbox size="xs" width={84} disabled={!!held} ariaLabel={`Our reply time for ${channelName(row.channel)}`} value={String(goal)} options={goalChoices(row, goal)} onChange={(value) => onSave({ goals: { ...settings.goals, [row.channel]: Number(value) } })} />
            </div>
          )
        })}</div>
      </SideCard>

      <SideCard title="Who answers" aside={left.length > 0 && <Menu align="right" label={<><Plus size={12} aria-hidden />Add</>} triggerProps={{ className: 'nds-btn xs', 'aria-label': 'Add a topic', disabled: !!held, title: held ?? undefined }} items={left.map((group) => ({ id: group.id, label: group.words, onSelect: () => setAdded(new Set(added).add(group.id)) }))} />}>
        <div className={s.rows}>{groups.map((group) => {
          const owner = ownerOf(settings.owners, group)
          return (
            <div key={group.id}>
              <span className={s.rule}>{group.words}</span>
              <Listbox size="xs" width={104} disabled={!!held} ariaLabel={`Who answers: ${group.words}`} value={owner ?? ''} options={choices(owner)} onChange={(value) => { setAdded(new Set(added).add(group.id)); onSave({ owners: withOwner(settings.owners, group, value || null) }) }} />
            </div>
          )
        })}</div>
      </SideCard>

      <Signature settings={settings} held={held} onSave={onSave} />

      <SideCard title="Privacy">
        <div className={s.rows}>
          <div><span className={s.rule}>Amazon: name and address go <b>30 days after delivery</b></span><Fixed>Amazon’s rule</Fixed></div>
          <div><span className={s.rule}>Amazon’s own answer address (no name in it) goes <b>30 days after the buyer’s last message</b></span><Fixed>Always</Fixed></div>
          <div><span className={s.rule}>Other channels: name and address go after</span><Listbox size="xs" width={104} disabled={!!held} ariaLabel="Take the person out of a chat after" value={String(settings.keepMonths)} options={keepChoices(settings.keepMonths)} onChange={(value) => onSave({ keepMonths: Number(value) })} /></div>
          <div><span className={s.rule}>Copy for AI and Claude: name, address, phone, e-mail are left out</span><Fixed>Always</Fixed></div>
        </div>
      </SideCard>
    </div>
  )
}

/** Typed text saves when the person leaves the field or presses Enter. */
function Signature({ settings, held, onSave }: Pick<SideCardsProps, 'settings' | 'held' | 'onSave'>) {
  const saved = settings.signature ?? ''
  const [text, setText] = useState(saved)
  useEffect(() => { setText(saved) }, [saved])
  const store = () => { if (text.trim() !== saved) onSave({ signature: text.trim() || null }) }
  return (
    <SideCard title="Signature" aside={<Toggle size="sm" checked={settings.signatureOn} disabled={!!held} aria-label="Put the signature under every e-mail" onChange={(signatureOn) => onSave({ signatureOn })} />}>
      <div className={s.pad}>
        <Input size="sm" value={text} maxLength={300} readOnly={!!held} aria-label="Signature" placeholder="Your shop, service team" onChange={(event) => setText(event.target.value)} onBlur={store} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setText(saved) }} />
        <p>It stands under your own e-mails. Amazon and eBay answers never carry it: they refuse links and phone numbers.</p>
      </div>
    </SideCard>
  )
}
