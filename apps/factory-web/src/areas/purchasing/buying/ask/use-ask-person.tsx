'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useUndo } from '../../../../lib/undo/use-undo'
import { askWithTask, takeTaskBack, whoMay, type WhoAct } from '../api'
import { AskPersonWindow } from '../view/AskPersonWindow'
import { useBuyingWords } from '../words'

/**
 * "Tell the buyer…", "Ask Sales…": a person who may not do something asks a colleague who may. The window names the colleagues with the
 * right, holds the words ready to change, and the press puts the question on that person's Today as a task. The Undo takes the task back.
 */
export interface PersonAsk {
  readonly act: WhoAct
  readonly companyId: string
  readonly siteId?: string
  /** The record it is about, when it has one: the task opens it. */
  readonly record?: { readonly type: string; readonly id: string }
  /** What is asked, in one line, ready to send or to change. */
  readonly words: string
}
export interface AskPersonState extends PersonAsk {
  readonly people: readonly { readonly id: string; readonly name: string }[] | null
  readonly personId: string
  readonly busy: boolean
  readonly failed: boolean
}
/** A task's title holds this many characters; the rest goes into its text. */
const TITLE = 180

export function useAskPerson({ api }: { readonly api: ApiClient }) {
  const t = useBuyingWords()
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<AskPersonState | null>(null)
  const key = useRef(newIdempotencyKey())

  const open = useCallback(
    (ask: PersonAsk) => {
      key.current = newIdempotencyKey()
      setState({ ...ask, people: null, personId: '', busy: false, failed: false })
      whoMay(api, { act: ask.act, companyId: ask.companyId, siteId: ask.siteId })
        .then((people) => setState((current) => (current ? { ...current, people, personId: current.personId || (people[0]?.id ?? '') } : current)))
        .catch(() => setState((current) => (current ? { ...current, people: [], failed: true } : current)))
    },
    [api],
  )

  const send = useCallback(async () => {
    if (!state || state.busy || !state.personId || !state.words.trim()) return
    const words = state.words.trim()
    const person = state.people?.find((entry) => entry.id === state.personId)
    setState({ ...state, busy: true, failed: false })
    try {
      const task = await askWithTask(api, { title: words.slice(0, TITLE), description: words.length > TITLE ? words : null, assigneeId: state.personId, ...(state.record ? { record: state.record } : { companyId: state.companyId }) }, key.current)
      setState(null)
      doneWithUndo({ message: t('person.sent', { name: person?.name ?? '' }), undo: async (undoKey) => void (await takeTaskBack(api, task, undoKey)) })
    } catch {
      setState((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [api, doneWithUndo, state, t])

  const element: ReactNode = state ? <AskPersonWindow model={state} onPerson={(personId) => setState({ ...state, personId })} onWords={(words) => setState({ ...state, words, failed: false })} onSend={() => void send()} onClose={() => (state.busy ? undefined : setState(null))} /> : null
  return { open, element }
}
