'use client'

/** Messages › Automatic — the cells: two lines of words, the channels of a rule, where a text comes from. */
import type { ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Ban, Check } from 'lucide-react'
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { TEXT_STATE_WORDS, type RuleView, type TextState } from '@nexus/shared/messages'
import { Tooltip } from '@/design-system/primitives'
import { ruleCells, type ChannelState } from './automaticModel'
import s from './auto.module.css'

export function TwoLines({ a, b, strong }: { a: ReactNode; b?: ReactNode; strong?: boolean }) {
  return <span className={s.two}><span className={strong ? s.strong : undefined}>{a}</span>{b != null && <span className={s.sub}>{b}</span>}</span>
}

const STATE = { yes: 'yes', off: 'off', no: 'not possible' }
/** Each channel with its honest mark: a tick, "off", or a no-entry sign with the reason. */
export function ChannelMarks({ channels }: { channels: readonly ChannelState[] }) {
  return (
    <span className={s.marks}>
      {channels.map((c) => {
        const mark = (
          <span key={c.channel} className={s.mark} data-state={c.state} tabIndex={c.why ? 0 : undefined}>
            {c.state === 'yes' ? <Check size={12} strokeWidth={2.5} aria-label={STATE.yes} /> : c.state === 'no' ? <Ban size={12} aria-label={STATE.no} /> : null}{c.name}{c.state === 'off' && ' off'}
          </span>
        )
        return c.why ? <Tooltip key={c.channel} label={c.why} portal>{mark}</Tooltip> : mark
      })}
    </span>
  )
}
/** `short`: a narrow grid says it in words; every reason stands in the hint. */
export function ChannelsCell({ rule, short }: { rule: RuleView; short?: boolean }) {
  const cells = ruleCells(rule)
  if (short) {
    const named = (state: ChannelState['state']) => cells.channels.filter((c) => c.state === state).map((c) => c.name).join(', ')
    const not = [named('no') && `not ${named('no')}`, named('off') && `off: ${named('off')}`].filter(Boolean).join(' · ')
    const why = [cells.channelNote, ...cells.channels.flatMap((c) => (c.why ? [`${c.name}: ${c.why}`] : []))].join('. ').replace(/\.\. /g, '. ')
    return <Tooltip label={why} portal><span className={s.two} tabIndex={0}><span>{named('yes') || 'No channel'}</span><span className={s.sub}>{not || cells.channelNote}</span></span></Tooltip>
  }
  return <span className={s.two}><ChannelMarks channels={cells.channels} /><span className={s.sub}>{cells.channelNote}</span></span>
}

export function ResultCell({ rule }: { rule: RuleView }) {
  const { result, returns } = ruleCells(rule)
  if (!result) return <span className={s.none}>{rule.isOn ? 'Nothing sent yet' : '–'}</span>
  return <TwoLines a={result.a} b={returns ? <span className={s.returns}>Returns {returns.before}<ArrowRight size={12} aria-label="to" /><b>{returns.after}</b></span> : result.b} />
}

export function SourceMark({ state, language }: { state: TextState; language: MessageLanguage }) {
  const { words, help } = TEXT_STATE_WORDS[state]
  return (
    <span className={s.source} data-source={state} title={help} aria-label={`${languageName(language)}: ${words}. ${help}`}>
      {(state === 'MISSING' || state === 'OLD') && <AlertTriangle size={12} aria-hidden />}{words}
    </span>
  )
}
