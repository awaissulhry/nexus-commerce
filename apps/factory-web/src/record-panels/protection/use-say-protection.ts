'use client'

import { useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../lib/api/client'
import { ApiError, issuePath } from '../../lib/api/errors'
import { useLocale, useT } from '../../lib/i18n/provider'
import { useOfficeApi } from '../../lib/session/context'
import { undoLost } from '../../lib/undo/model'
import { useUndo } from '../../lib/undo/use-undo'
import { withAnyway } from '../../lib/window-shell/ask-anyway'
import { sayProtection, sayProtectionBack } from './api'
import { SAY_PROTECTION_NS, saidWords, undoneWords } from './model'

/** The stop's own sentence, where the server says it in this language. */
function stopWords(error: unknown, locale: string): string | null {
  if (!(error instanceof ApiError)) return null
  const issue = error.issues.find((entry) => issuePath(entry).startsWith('check/'))
  return issue?.words?.[locale === 'it' ? 'it' : 'en'] ?? null
}

/** The press and its Undo. A piece of it out there: the shell's one window asks how the person knows it, and the press goes on. */
export function useSayProtection(onSaid: () => void) {
  const api = useOfficeApi()
  const t = useT(SAY_PROTECTION_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef<{ readonly of: string; readonly key: string } | null>(null)

  const say = async (styleIds: readonly string[], protects: boolean): Promise<boolean> => {
    if (busy || styleIds.length === 0) return false
    setBusy(true)
    setProblem(null)
    const press = `${protects}:${styleIds.join(',')}`
    if (key.current?.of !== press) key.current = { of: press, key: newIdempotencyKey() }
    const { key: once } = key.current
    try {
      // With the reason it is another request: its own key.
      const answer = await withAnyway((override) => sayProtection(api, { styleIds, protects, ...(override ? { override } : {}) }, override ? newIdempotencyKey() : once))
      key.current = null
      const words = saidWords(answer, protects, t)
      if (answer.said.length === 0) toast(words, 'info')
      else {
        let undone = t('undone', { count: answer.said.length })
        doneWithUndo({
          message: words,
          undo: async (undoKey) => {
            undone = undoneWords(await sayProtectionBack(api, answer.said.map(({ id, version }) => ({ id, version })), undoKey), t)
            toast(undone, 'success')
            return 'said'
          },
          refusal: (error) => (error instanceof ApiError && error.status === 409 ? t('problem.changed') : null),
          onAnswer: onSaid,
        })
      }
      onSaid()
      return true
    } catch (error) {
      if (!undoLost(error)) key.current = null
      setProblem(undoLost(error) ? t('problem.lost') : (stopWords(error, locale) ?? t(error instanceof ApiError && error.status === 403 ? 'who' : error instanceof ApiError && error.status === 409 ? 'problem.declarations' : 'problem.failed')))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { say, busy, problem }
}
