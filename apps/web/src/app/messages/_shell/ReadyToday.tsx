'use client'

/** What the server knows today of the three pages that are being built: the channels, the saved answers, the rules. Read only. */
import { useEffect, useState } from 'react'
import { channelName, RULE_KIND_WORDS, TOPIC_WORDS, type AutomationView, type TemplateView } from '@nexus/shared/messages'
import { SummaryTable } from '@/design-system/components'
import { Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, messagesPath } from '../_lib/api'
import { useMessagesArea } from './MessagesShell'
import s from './beingBuilt.module.css'

type Read<T> = { data: T | null; error: string | null }
function useRead<T>(path: string): Read<T> {
  const { status } = useAuth()
  const [read, setRead] = useState<Read<T>>({ data: null, error: null })
  useEffect(() => {
    if (status !== 'authed') return
    void get<T>(messagesPath(path)).then((answer) => setRead({ data: answer.data, error: answer.error }))
  }, [status, path])
  return read
}
const Waiting = ({ error }: { error: string | null }) => (error ? <p className={s.note} role="alert">{error}</p> : <Skeleton height={96} radius={8} />)

export function ChannelsToday() {
  const { sources } = useMessagesArea()
  if (sources.length === 0) return <p className={s.note}>No channel is set up for messages yet.</p>
  return (
    <SummaryTable
      label="Channels that Nexus reads" density="roomy" stackOnPhone align={['left', 'left', 'left']} columns={['Account', 'State', 'Our reading address']}
      rows={sources.map((source) => ({ id: source.id, cells: [<b key="name">{source.label}</b>, <Tag key="state" tone={source.health.tone === 'locked' ? 'neutral' : source.health.tone}>{source.health.words}</Tag>, source.address ?? 'Not needed'] }))}
    />
  )
}

export function TemplatesToday() {
  const { data, error } = useRead<{ templates: TemplateView[] }>('/templates')
  if (!data) return <Waiting error={error} />
  if (data.templates.length === 0) return <p className={s.note}>There is no saved answer yet.</p>
  return (
    <SummaryTable
      label="Saved answers" density="roomy" stackOnPhone align={['left', 'left', 'left', 'right']} columns={['Name', 'Type this in a chat', 'Languages', 'Used']}
      rows={data.templates.map((template) => ({
        id: template.id,
        cells: [<span key="name"><b>{template.name}</b>{template.topic && <span className="nds-summary-sub"> {TOPIC_WORDS[template.topic].words}</span>}</span>, template.shortcut ? `/${template.shortcut}` : 'No short word', Object.entries(template.texts).filter(([, text]) => text?.text).map(([language]) => language.toUpperCase()).join(' '), `${template.usedCount} ×`],
      }))}
    />
  )
}

export function RulesToday() {
  const { data, error } = useRead<AutomationView>('/automation')
  if (!data) return <Waiting error={error} />
  const { state, rules } = data
  return (
    <>
      <p className={s.note}>{state.pausedAt ? 'All automatic messages are paused.' : state.mode === 'OFF' ? 'Automatic messages are off. Nothing is written or sent by itself.' : state.mode === 'DRAFT' ? 'Drafts first: Nexus only writes, a person sends.' : 'Nexus sends by itself.'}</p>
      {rules.length > 0 && (
        <SummaryTable
          label="Rules" density="roomy" stackOnPhone align={['left', 'left', 'left', 'right']} columns={['Rule', 'State', 'Channels', 'Sent in 30 days']}
          rows={rules.map((rule) => ({ id: rule.id, cells: [<b key="name">{rule.name || RULE_KIND_WORDS[rule.kind]}</b>, <Tag key="state" tone={rule.isOn ? 'success' : 'neutral'}>{rule.isOn ? 'On' : 'Off'}</Tag>, rule.channels.map(channelName).join(', ') || 'All', rule.numbers.sent] }))}
        />
      )}
    </>
  )
}
