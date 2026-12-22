'use client'

import { useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { Translate } from '../../../../lib/i18n/messages'
import { askToPublish } from './api'
import type { Asked } from './model'

/**
 * "Ask <name>" of the missing portal rules, once for each company: a task for who may publish them (their Today and their list of tasks show
 * it). `t`: the words of `new-brand`; `ask` answers false when no task was made.
 */
export function useAskToPublish(api: ApiClient, t: Translate): { readonly askedOf: (companyId: string) => Asked; readonly ask: (companyId: string, assigneeId: string, brand: string) => Promise<boolean>; readonly forget: () => void } {
  const [asked, setAsked] = useState<Readonly<Record<string, Asked>>>({})
  const say = (companyId: string, state: Asked) => setAsked((now) => ({ ...now, [companyId]: state }))
  const askedOf = (companyId: string): Asked => asked[companyId] ?? 'no'
  const ask = async (companyId: string, assigneeId: string, brand: string) => {
    if (askedOf(companyId) !== 'no') return true
    say(companyId, 'going')
    try {
      await askToPublish(api, { title: t('rules.taskTitle'), description: brand ? t('rules.taskBody', { brand }) : t('rules.taskBodyAny'), assigneeId }, newIdempotencyKey())
      say(companyId, 'yes')
      return true
    } catch {
      say(companyId, 'no')
      return false
    }
  }
  return { askedOf, ask, forget: () => setAsked({}) }
}
