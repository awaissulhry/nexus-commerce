'use client'

/**
 * Messages › Automatic — reading the page and changing it. The switch of a rule and the big switch answer with the page as
 * it is now; the log reads itself again every 30 seconds and when a chat changes.
 */
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import type { AutomationMode, AutomationView, RuleInput, RuleView, RunView, SendAsk } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { commandKeyFor } from '@/lib/command-key'
import { UndoToast, type UndoEntry } from '../../_parts/UndoToast'
import { get, messagesPath, send, type Answer } from '../../_lib/api'
import { useMessagesArea } from '../../_shell/MessagesShell'

const id = encodeURIComponent
export const auto = {
  page: messagesPath('/automation'), all: messagesPath('/automation', { all: '1' }), mode: messagesPath('/automation/mode'), sendAsk: messagesPath('/automation/send-ask'), pause: messagesPath('/automation/pause'), resume: messagesPath('/automation/resume'), rules: messagesPath('/automation/rules'),
  translate: messagesPath('/automation/translate'), preview: messagesPath('/automation/preview'), testMail: messagesPath('/automation/test-mail'),
  rule: (ruleId: string) => messagesPath(`/automation/rules/${id(ruleId)}`), test: (ruleId: string) => messagesPath(`/automation/rules/${id(ruleId)}/test`), back: (ruleId: string) => messagesPath(`/automation/rules/${id(ruleId)}/back`), write: (ruleId: string) => messagesPath(`/automation/rules/${id(ruleId)}/write`),
  texts: (ruleId: string, at?: { level: string; targetId: string }) => messagesPath(`/automation/rules/${id(ruleId)}/texts`, at ?? {}),
  run: (runId: string, what: 'send' | 'stop') => messagesPath(`/automation/runs/${id(runId)}/${what}`),
}
const EVERY = 30_000
const LONG = { duration: 7_000 }

/** "Done. Undo": the same small message as in the chats. `undo` answers with a problem in words, or null. */
export function useOffer() {
  const { toast } = useToast()
  return useCallback((words: string, undo: () => Promise<string | null>) => {
    const entry: UndoEntry = {
      state: { step: 'ready', problem: null }, listeners: new Set(),
      run: async () => {
        if (entry.state.step !== 'ready') return null
        const tell = (state: UndoEntry['state']) => { entry.state = state; entry.listeners.forEach((listen) => listen()) }
        tell({ step: 'busy', problem: null })
        const problem = await undo()
        tell(problem ? { step: 'ready', problem } : { step: 'done', problem: null })
        return problem
      },
    }
    toast(createElement(UndoToast, { words, entry }), 'success', { duration: 10_000 })
  }, [toast])
}

export interface Automatic {
  view: AutomationView | null
  error: string | null
  /** Why a person may not change the rules; null = they may. */
  held: string | null
  heldSend: string | null
  /** What is being changed now: "mode", "pause" or the id of a rule or a line. */
  busy: string | null
  refresh: () => Promise<void>
  setMode: (mode: Exclude<AutomationMode, 'SEND'>) => Promise<void>
  /** What an owner reads before "Sends by itself". */
  readAsk: () => Promise<Answer<SendAsk>>
  /** The owner's yes for the messages that are ticked, as they were read. Answers why it did not work; null = it did. */
  letGo: (yes: { kinds: { id: string; stamp: string }[]; most: number; readAt: string }) => Promise<{ error: string; old: boolean } | null>
  pause: () => Promise<void>
  resume: () => Promise<void>
  switchRule: (rule: RuleView, on: boolean) => Promise<void>
  saveRule: (rule: Pick<RuleView, 'id' | 'version'>, change: RuleInput) => Promise<Answer<{ id: string }>>
  press: (run: RunView, what: 'send' | 'stop') => Promise<void>
}

export function useAutomatic(): Automatic {
  const { status, has } = useAuth()
  const { toast } = useToast()
  const { onLive } = useMessagesArea()
  const offer = useOffer()
  const [view, setView] = useState<AutomationView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const turn = useRef(0)
  const authed = status === 'authed'

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    const answer = await get<AutomationView>(auto.page)
    if (mine !== turn.current) return
    if (answer.data) { setView(answer.data); setError(null) } else setError(answer.error)
  }, [])
  /** A write answered with the whole page: an older read that is still on its way must not win. */
  const take = useCallback((next: AutomationView) => { turn.current++; setView(next); setError(null) }, [])

  useEffect(() => {
    if (!authed) return
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, EVERY)
    let soon: number | null = null
    const off = onLive((event) => { if (event.type !== 'message.writing' && soon === null) soon = window.setTimeout(() => { soon = null; void refresh() }, 1_500) })
    return () => { window.clearInterval(timer); if (soon !== null) window.clearTimeout(soon); off() }
  }, [authed, refresh, onLive])

  const setMode = useCallback<Automatic['setMode']>(async (mode) => {
    setBusy('mode')
    const answer = await send<AutomationView>('POST', auto.mode, { mode })
    setBusy(null)
    if (answer.data) { take(answer.data); toast(mode === 'OFF' ? 'Off. Nothing goes to buyers, and no parcel waits.' : 'On. Nexus writes drafts, you send them.', 'success') } else toast(answer.error, 'danger', LONG)
  }, [take, toast])
  const readAsk = useCallback<Automatic['readAsk']>(() => get<SendAsk>(auto.sendAsk), [])
  const letGo = useCallback<Automatic['letGo']>(async (yes) => {
    setBusy('mode')
    const answer = await send<AutomationView>('POST', auto.mode, { mode: 'SEND', yes: true, ...yes })
    setBusy(null)
    if (!answer.data) return { error: answer.error, old: answer.code === 'VERSION' }
    take(answer.data)
    toast(`On. ${yes.kinds.length === 1 ? '1 message goes' : `${yes.kinds.length} messages go`} to buyers by ${yes.kinds.length === 1 ? 'itself' : 'themselves'}, for orders that come in from now on.`, 'success', LONG)
    return null
  }, [take, toast])

  const pause = useCallback(async () => {
    setBusy('pause')
    const answer = await send<AutomationView & { stopped: number }>('POST', auto.pause)
    setBusy(null)
    if (!answer.data) { toast(`Not paused. ${answer.error}`, 'danger', LONG); return }
    take(answer.data)
    toast(`Paused. Nothing goes out${answer.data.stopped ? `, ${answer.data.stopped} planned ${answer.data.stopped === 1 ? 'message was' : 'messages were'} stopped` : ''}. The parcels ship as ordered.`, 'warning', LONG)
  }, [take, toast])
  const resume = useCallback(async () => {
    setBusy('pause')
    const answer = await send<AutomationView>('POST', auto.resume)
    setBusy(null)
    if (answer.data) { take(answer.data); toast('On again, with drafts first. It works from the next order on.', 'success') } else toast(answer.error, 'danger', LONG)
  }, [take, toast])

  const saveRule = useCallback<Automatic['saveRule']>((rule, change) => send<{ id: string }>('PATCH', auto.rule(rule.id), { version: rule.version, ...change }), [])
  const switchRule = useCallback(async (rule: RuleView, on: boolean) => {
    setBusy(rule.id)
    const answer = await saveRule(rule, { isOn: on })
    await refresh()
    setBusy(null)
    if (!answer.data) { toast(`${rule.name}: not changed. ${answer.error}`, 'danger', LONG); return }
    const { id: saved } = answer.data
    offer(on ? `${rule.name}: on. It works from the next order on.` : `${rule.name}: off. Its planned messages are stopped.`, async () => {
      const back = await saveRule({ id: saved, version: rule.version + 1 }, { isOn: !on })
      await refresh()
      return back.error
    })
  }, [saveRule, refresh, toast, offer])

  const press = useCallback(async (run: RunView, what: 'send' | 'stop') => {
    setBusy(run.id)
    const answer = what === 'send' ? await send<{ status: string; messageId: string }>('POST', auto.run(run.id, 'send'), {}, { key: commandKeyFor(`message-run:${run.id}`) }) : await send('POST', auto.run(run.id, 'stop'))
    setBusy(null)
    if (answer.error) toast(`${run.buyer}: ${answer.error}`, 'danger', LONG)
    else if (what === 'stop') toast(`Stopped. ${run.buyer} gets no message, and the parcel ships as ordered.`, 'success')
    else {
      const { status: state, messageId } = answer.data as { status: string; messageId: string }
      if (state === 'QUEUED') offer(`Goes to ${run.buyer} in 10 seconds.`, async () => { const back = await send('POST', messagesPath(`/messages/${id(messageId)}/undo`)); void refresh(); return back.error })
      else toast(`Not sent to ${run.buyer}: answers from Nexus are off for this channel (Messages › Settings). The words stay in the chat.`, 'warning', LONG)
    }
    await refresh()
  }, [offer, refresh, toast])

  return {
    view, error, busy, refresh, setMode, readAsk, letGo, pause, resume, switchRule, saveRule, press,
    held: has('messages.manage') ? null : 'You can look. Ask an owner for the right to manage messages.', heldSend: has('messages.send') ? null : 'You can look. Ask an owner for the right to send.',
  }
}
