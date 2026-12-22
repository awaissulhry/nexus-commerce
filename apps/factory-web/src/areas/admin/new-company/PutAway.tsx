'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { problemKey } from '../shared/model'
import { openCompanyAgain, putCompanyAway, readCompanyStart, type AwayAnswer, type CompanyStart } from './api'
import { NS } from './model'
import { PutAwayView } from './view/PutAwayView'

/**
 * "Put it away…" and "Open it again" of a company. The window reads what still stands there first; after the press the message at the
 * foot has the Undo. A person who works in the company is taken to another of theirs (its pages answer nobody any more).
 */
interface Company {
  readonly id: string
  readonly name: string
}
export function PutAway(props: { readonly company: Company; readonly onClose: () => void; readonly onChanged: () => void }) {
  return (
    <WithMessages namespaces={[NS]}>
      <Window {...props} />
    </WithMessages>
  )
}

function Window({ company, onClose, onChanged }: { readonly company: Company; readonly onClose: () => void; readonly onChanged: () => void }) {
  const t = useT(NS)
  const api = useOfficeApi()
  const router = useRouter()
  const session = useOfficeSession()
  const { doneWithUndo } = useUndo()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const [start, setStart] = useState<CompanyStart | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef<string | null>(null)
  const read = useCallback(() => readCompanyStart(api, company.id).then(setStart, () => setFailed(true)), [api, company.id])
  useEffect(() => void read(), [read])
  const other = session.company?.id === company.id ? (session.companies.find((row) => row.id !== company.id) ?? null) : null

  const go = async () => {
    if (!start || busy) return
    setBusy(true)
    setProblem(null)
    try {
      key.current ??= newIdempotencyKey()
      const answer: AwayAnswer = await putCompanyAway(api, start.company, key.current)
      onClose()
      if (other) return router.push(`${companyPrefix(other.code)}/admin/companies`)
      onChanged()
      router.refresh()
      doneWithUndo({
        message: t('away.said', { name: company.name }),
        undo: async (undoKey) => void (await openCompanyAgain(api, answer.company, undoKey)),
        undone: t('away.openedPlain', { name: company.name }),
        onAnswer: () => {
          onChanged()
          router.refresh()
        },
      })
    } catch (error) {
      key.current = null
      // Something came to stand there since the window opened, or somebody else changed the company: it is read again.
      setProblem(isApiError(error) && error.kind === 'conflict' ? 'away.refused' : 'wrong.other')
      void read()
    } finally {
      setBusy(false)
    }
  }

  return <PutAwayView model={{ name: company.name, start, failed, busy, problem, leaveTo: other?.name ?? null, may: (right) => held.has(right) }} onClose={onClose} onGo={() => void go()} />
}

/** "Open it again": the company and the sites put away with it are back; answers the words of what went wrong (catalogue `admin`), or null. */
export function useOpenAgain(onChanged: () => void) {
  const api = useOfficeApi()
  const router = useRouter()
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  return useCallback(
    async (company: Company & { readonly version: number }): Promise<string | null> => {
      const t = createTranslator(locale, CATALOGUE[locale][NS] ?? {})
      const again = () => {
        onChanged()
        router.refresh()
      }
      try {
        const answer = await openCompanyAgain(api, company, newIdempotencyKey())
        again()
        doneWithUndo({ message: t('away.back', { name: company.name }), undo: async (undoKey) => void (await putCompanyAway(api, answer.company, undoKey)), undone: t('away.backUndone', { name: company.name }), onAnswer: again })
        return null
      } catch (error) {
        return problemKey(error)
      }
    },
    [api, router, locale, doneWithUndo, onChanged],
  )
}
