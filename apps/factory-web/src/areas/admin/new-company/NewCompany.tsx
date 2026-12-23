'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { LOCALES } from '../../../lib/i18n/locales'
import { bringWordLists } from '../../../lib/i18n/bring'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useToast } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { makeCompany, putCompanyAway, readCompanyStart, readNewCompanyFacts, type CompanyStart, type MadeCompany, type NewCompanyFacts } from './api'
import { createTask, listTasks, setTaskStatus } from '../../../record-panels/tasks/api'
import type { TaskItem } from '../../../record-panels/tasks/model'
import { BankWindow } from './BankWindow'
import { askedOf, blankDraft, bodyOf, draftProblems, NS, pressProblem, startRows, type NewCompanyDraft, type StartRow } from './model'
import { CompanyReadyView } from './view/CompanyReadyView'
import { NewCompanyView } from './view/NewCompanyView'

/**
 * The container of "New company": reads what the app works out by itself, makes the company in ONE press, then shows what was made and
 * what is still missing (read again when the person comes back to the tab or saves the bank account). Undo puts it away again. One
 * Idempotency-Key for one body: a press again after a lost answer never makes a second company.
 */
export interface NewCompanyProps {
  readonly open: boolean
  readonly onClose: () => void
  /** Something was made or put away: the page reads again. */
  readonly onChanged?: () => void
}

/** The words of a task in every language of the office: whoever put it there may read another one. */
async function titlesOf() {
  await Promise.all(LOCALES.map((locale) => bringWordLists(locale, [NS])))
  return LOCALES.map((locale) => createTranslator(locale, CATALOGUE[locale][NS] ?? {}))
}

export function NewCompany(props: NewCompanyProps) {
  return <WithMessages namespaces={[NS, 'parties', 'settings-page']}>{props.open && <Window {...props} />}</WithMessages>
}

function Window({ onClose, onChanged }: NewCompanyProps) {
  const t = useT(NS)
  const api = useOfficeApi()
  const router = useRouter()
  const session = useOfficeSession()
  const { toast } = useToast()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const [draft, setDraft] = useState<NewCompanyDraft>(blankDraft)
  const [facts, setFacts] = useState<NewCompanyFacts | null>(null)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<ReturnType<typeof pressProblem> | null>(null)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<MadeCompany | null>(null)
  const [start, setStart] = useState<CompanyStart | null>(null)
  const [failed, setFailed] = useState(false)
  const [undoProblem, setUndoProblem] = useState<string | null>(null)
  const [bank, setBank] = useState(false)
  // What was put on somebody's Today from here, with its task: taken back in the same place.
  const [asked, setAsked] = useState<ReadonlyMap<StartRow['id'], TaskItem>>(new Map())
  const [asking, setAsking] = useState(false)
  const key = useRef<string | null>(null)
  const undoKey = useRef<string | null>(null)

  useEffect(() => {
    // Without these facts the window still works: the server works out the same.
    readNewCompanyFacts(api).then(setFacts, () => undefined)
  }, [api])

  const madeId = made?.company.id ?? null
  const name = made?.company.name ?? null
  const readStart = useCallback(async () => {
    if (madeId === null) return
    try {
      setStart(await readCompanyStart(api, madeId))
      setFailed(false)
      if (name) {
        // What already stands on somebody's Today: this window, or an earlier one, put it there.
        const { items } = await listTasks(api, { scope: 'RECORD', record: { type: 'Company', id: madeId } }).catch(() => ({ items: [] }))
        const titles = await titlesOf()
        setAsked(askedOf(items, name, titles))
      }
    } catch {
      setFailed(true)
    }
  }, [api, madeId, name])
  useEffect(() => {
    void readStart()
    const onVisible = () => (document.visibilityState === 'visible' ? void readStart() : undefined)
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [readStart])

  const problems = useMemo(() => draftProblems(draft, facts), [draft, facts])
  const change = (next: NewCompanyDraft) => {
    setDraft(next)
    setRefused(null)
    key.current = null
  }

  const submit = async () => {
    setTried(true)
    setRefused(null)
    if (busy || Object.keys(problems).length > 0) return
    setBusy(true)
    try {
      key.current ??= newIdempotencyKey()
      setMade(await makeCompany(api, bodyOf(draft, facts), key.current))
      onChanged?.()
      // The company is in the switcher at once.
      router.refresh()
    } catch (error) {
      setRefused(pressProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    if (!made || busy) return
    setBusy(true)
    setUndoProblem(null)
    try {
      undoKey.current ??= newIdempotencyKey()
      // The bank account or an address may have been written since: the company's own version now.
      const { company } = await readCompanyStart(api, made.company.id)
      await putCompanyAway(api, company, undoKey.current)
      // Nobody has to finish a company that is not there any more.
      await Promise.all([...asked.values()].filter((task) => task.canChange).map((task) => setTaskStatus(api, task, 'CANCELLED').catch(() => undefined)))
      onClose()
      onChanged?.()
      router.refresh()
      toast(t('ready.undone', { name: made.company.name }), 'success')
    } catch {
      undoKey.current = null
      setUndoProblem('away.refused')
    } finally {
      setBusy(false)
    }
  }

  const ask = async (row: StartRow, back: boolean) => {
    const person = row.who?.[0]
    if (!made || !person || asking) return
    setAsking(true)
    setUndoProblem(null)
    try {
      const given = asked.get(row.id)
      const next = new Map(asked)
      if (back && given) {
        await setTaskStatus(api, given, 'CANCELLED')
        next.delete(row.id)
      } else next.set(row.id, await createTask(api, { title: t(`task.${row.id}`, { company: made.company.name }), record: { type: 'Company', id: made.company.id }, assigneeId: person.id }))
      setAsked(next)
    } catch {
      setUndoProblem('wrong.ask')
    } finally {
      setAsking(false)
    }
  }

  if (!made) return <NewCompanyView model={{ open: true, draft, facts, problems, tried, refused, busy }} actions={{ onDraft: change, onSubmit: () => void submit(), onClose }} />
  return (
    <>
      <CompanyReadyView
        model={{ open: true, made, start, rows: start ? startRows(start, (right) => held.has(right), made) : [], failed, undoing: busy, problem: undoProblem, mayAsk: held.has('tasks.manage'), notMine: new Set([...asked].filter(([, task]) => !task.canChange).map(([row]) => row)), asked: new Set(asked.keys()), asking }}
        actions={{ onClose, onGo: () => router.push(`${companyPrefix(made.company.code)}/home`), onUndo: () => void undo(), onBank: () => setBank(true), onAsk: (row) => void ask(row, false), onTakeBack: (row) => void ask(row, true) }}
      />
      {bank && <BankWindow company={made.company} onClose={() => setBank(false)} onSaved={() => void readStart()} />}
    </>
  )
}
