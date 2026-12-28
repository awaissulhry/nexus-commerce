'use client'

/**
 * "Send 36 units" (Easy Send slice 6): the one press that makes the draft from what Amazon needs now and opens it in the
 * send window. FBA › Today, FBA › SKUs and the Supply desk use this one button. It writes a draft only: no stock is held
 * and Amazon is not asked. Pressing again is safe (`fromNeed.ts`).
 */
import { useState } from 'react'

import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { useRouter } from '@/lib/workspaces/navigation'

import { planHref } from '../views/today/todayModel'
import { readNeedAnswer, rememberNeed, type NeedRead } from './fromNeed'

export interface NeedRequest {
  productIds: readonly string[]
  /** The Amazon market; left out = the business's own. */
  market?: string
  /** The number the button named (null = none): the window says why when it opens with another. */
  shown: number | null
}

/** POST drafts/from-need, once per question: the button's press and "New draft". */
export async function requestNeed(ask: { productIds: readonly string[]; from?: string; market?: string }): Promise<NeedRead> {
  try {
    const { response, body, conflict } = await sendCommand(commandKeyFor(`fba-need:${ask.from ?? ''}:${ask.market ?? ''}:${[...ask.productIds].sort().join(',')}`), `${getBackendUrl()}/api/fba/inbound/drafts/from-need`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask),
    })
    return conflict ? { ok: false, words: commandConflictMessage(conflict, 'request') } : readNeedAnswer(response.status, body)
  } catch {
    return readNeedAnswer(502, null)
  }
}

/** The press: `busy` while it runs; `onFailed` gets the words when no send opens. */
export function useSendNeed(onFailed: (words: string) => void): { busy: boolean; press: (need: NeedRequest) => Promise<void> } {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const press = async ({ productIds, market, shown }: NeedRequest) => {
    if (busy) return
    setBusy(true)
    try {
      const read = await requestNeed({ productIds, ...(market ? { market } : {}) })
      if (!read.ok) { onFailed(read.words); return }
      rememberNeed(read.answer, shown)
      router.push(planHref(read.answer.planId))
    } finally {
      setBusy(false)
    }
  }
  return { busy, press }
}

export interface SendNeedButtonProps extends NeedRequest {
  label: string
  heldReason: string | null
  phone?: boolean
  block?: boolean
  size?: 'sm' | 'md'
  className?: string
  onFailed: (words: string) => void
}

export function SendNeedButton({ label, heldReason, phone, block, size = 'sm', className, onFailed, ...need }: SendNeedButtonProps) {
  const { busy, press } = useSendNeed(onFailed)
  return (
    <Button
      size={size} variant="primary" touch={phone} block={block} className={className}
      title="Makes a draft you can change. Nothing goes to Amazon yet."
      heldReason={heldReason ?? (busy ? 'Opening the send…' : null)}
      onClick={(e) => { e.stopPropagation(); void press(need) }}
    >
      <SteadyWords now={busy ? 'Opening…' : label} all={[label, 'Opening…']} />
    </Button>
  )
}
