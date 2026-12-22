'use client'

import { useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { askRequest, fetchImpact, type ChangeRequest, type ChangeRules, type OrderLine } from './api'
import { impactHeld, impactShown, impactViewOf, productionAskRefusal, type AskChoice } from './ask-model'
import { usePageWords } from './page-words'
import { useLiveImpact } from './use-live-impact'
import { daysMoved, EMPTY_WHOLE, nothingNew, ownAddressLines, leftAlready, wholeAskOf, type WholeAskId, type WholeDraft } from './whole-ask'
import { WholeAskWindow } from './view/WholeAskWindow'
import { useOrderWords } from './words'

interface Open {
  readonly id: WholeAskId
  readonly draft: WholeDraft
  readonly busy: boolean
  readonly problem: string | null
}

/**
 * "Another day" and "Another address" of one order: what it means is read while it is filled in and stands under it, so the first press
 * sends. One key for the same ask, so a lost answer never asks twice.
 */
export function useWholeAsk(input: {
  readonly api: ApiClient
  readonly orderId: string
  readonly number: string
  readonly rules: { readonly state: 'loading' | 'ready' | 'error'; readonly read: ChangeRules | null }
  readonly choices: readonly AskChoice[]
  readonly lines: readonly OrderLine[]
  readonly promise: string | null
  readonly today: string
  readonly seesPrices: boolean
  readonly currency: string | null
  readonly onSent: (request: ChangeRequest) => void
  /** Back to "Ask the factory". */
  readonly onBack: () => void
  readonly onReread: () => void
}): { readonly open: (id: WholeAskId) => void; readonly window: ReactNode } {
  const t = usePageWords()
  const words = useOrderWords()
  const [state, setState] = useState<Open | null>(null)
  const slot = useRef<{ readonly body: string; readonly key: string } | null>(null)
  const facts = { today: input.today, promise: input.promise, choices: input.choices, lines: input.lines }
  const ask = state ? wholeAskOf(state.id, state.draft, facts) : null
  // A value the server names is said in its own words; everything else as the other asks say it.
  const wordsOf = (error: unknown): string => {
    const refusal = productionAskRefusal(error)
    if (refusal.reread) input.onReread()
    return (isApiError(error) && error.kind === 'invalid' ? (error.issues[0]?.message ?? null) : null) ?? words.t(refusal.key)
  }
  const { impact, again } = useLiveImpact({
    body: ask && !('missing' in ask) ? ask.body : null,
    read: (body, signal) =>
      fetchImpact(input.api, input.orderId, body, signal).then((read) => impactViewOf(body.kind, read.impact, { seesPrices: input.seesPrices, fee: null, money: (minor) => words.money(minor, input.currency), sizesAsked: false })),
    refused: (error) => (isApiError(error) && (error.kind === 'conflict' || error.kind === 'invalid') ? wordsOf(error) : null),
  })
  const held = impact?.problem ?? (impact ? impactHeld(impact) : null)
  const send = async () => {
    if (!state || state.busy || !ask || 'missing' in ask || held) return
    setState({ ...state, busy: true, problem: null })
    try {
      const body = JSON.stringify(ask.body)
      if (slot.current?.body !== body) slot.current = { body, key: newIdempotencyKey() }
      const { request } = await askRequest(input.api, input.orderId, ask.body, slot.current.key)
      slot.current = null
      setState(null)
      input.onSent(request)
    } catch (error) {
      const problem = wordsOf(error)
      setState((now) => (now ? { ...now, busy: false, problem } : now))
    }
  }
  const own = ownAddressLines(input.lines)
  return {
    open: (id) => {
      slot.current = null
      setState({ id, draft: EMPTY_WHOLE, busy: false, problem: null })
    },
    window: state ? (
      <WholeAskWindow
        model={{
          id: state.id,
          number: input.number,
          state: input.rules.read ? 'ready' : input.rules.state === 'error' ? 'error' : 'loading',
          draft: state.draft,
          impact: impactShown(impact, (view) => nothingNew(state.id, view)),
          busy: state.busy,
          held: state.busy ? words.t('held.busy') : !input.rules.read ? words.t('held.busy') : ask && 'missing' in ask ? t(ask.missing) : impact?.problem ? impact.problem : held ? words.t(held) : null,
          problem: state.problem ?? impact?.problem ?? null,
          today: input.today,
          promise: input.promise,
          moved: state.id === 'DAY' ? daysMoved(state.draft.day, input.promise) : null,
          addresses: input.rules.read?.addresses ?? [],
          ownLines: own.length > 0 ? own.map((line) => line.seq).join(', ') : null,
          left: state.id === 'ADDRESS' ? leftAlready(input.lines) : 0,
        }}
        actions={{
          onDraft: (draft) => setState((now) => (now && !now.busy ? { ...now, draft, problem: null } : now)),
          onSend: () => void send(),
          onBack: () => {
            setState(null)
            input.onBack()
          },
          onClose: () => setState((now) => (now?.busy ? now : null)),
          onRetry: input.onReread,
          onRetryImpact: again,
        }}
      />
    ) : null,
  }
}
