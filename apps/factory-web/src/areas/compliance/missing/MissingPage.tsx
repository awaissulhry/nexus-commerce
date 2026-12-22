'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import type { PaperAct } from '@nexus/factory-domain/compliance/missing/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { createDraft } from '../declarations/api'
import { paperTabsFor } from '../_tabs/PaperTabs'
import { addSigned, askForPaper, readMissing, takeBackAsk, type Missing, type Paper, type Product } from './api'
import { MissingView } from './MissingView'
import { EVENTS, keyOf, languagesOf, NS, problemOf, type MissingAction, type MissingModel, type SignedDialog } from './model'

/**
 * `/w/<company>/compliance/status/missing`: the papers the goods of the orders still need, said before the day. "Make it" fills the
 * declaration (or the leaflet) in one press and opens it to print and sign; the signed paper is put on file here; who may add nothing asks
 * the person who may. No press opens a gate: the goods go when the paper itself is on file.
 */
export function MissingPage() {
  return (
    <WithMessages namespaces={[NS, 'ds-words']}>
      <Container />
    </WithMessages>
  )
}

const LIVE_WAIT_MS = 1500
/** The language a paper is made in when no country asks one yet: the maker's own. */
const HOME_LANGUAGE = 'it'

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const prefix = companyPrefix(session.company?.code ?? '')
  const [all, setAll] = useState<Missing | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [dialog, setDialog] = useState<SignedDialog | null>(null)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setAll(await readMissing(api, signal))
        setProblem(null)
      } catch (error) {
        if (!signal?.aborted) setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.read')
      }
    },
    [api],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void load()
    }, LIVE_WAIT_MS)
  }, [load])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  useLiveBus({ onChange: (change) => ((EVENTS as readonly string[]).includes(change.type) ? soon() : undefined), onReconnect: soon })

  const make = async (product: Product, paper: Paper) => {
    // The window is opened by the press itself (a browser stops one opened later), and gets its address when the paper is there.
    const opened = window.open('', '_blank')
    try {
      const id = await createDraft(
        api,
        paper.paper === 'USER_INFORMATION' ? 'USER_INFORMATION' : 'DECLARATION_OF_CONFORMITY',
        { styleId: product.style.id, languages: languagesOf(paper, HOME_LANGUAGE), companyId: product.style.companyId ? null : (session.company?.id ?? null), marketCode: null, packs: [] },
        newIdempotencyKey(),
      )
      const address = `${prefix}/compliance/declarations/pdf?id=${encodeURIComponent(id)}`
      if (opened) opened.location.href = address
      void toast(t('said.made'), { tone: 'success' })
    } catch (error) {
      opened?.close()
      throw error
    }
  }

  const ask = async (product: Product, paper: Paper) => {
    const answer = await askForPaper(api, { styleId: product.style.id, paper: paper.paper, ...(product.day ? { day: product.day } : {}) }, newIdempotencyKey())
    if (answer.already) return void toast(t('said.already', { who: answer.who }), { tone: 'success' })
    doneWithUndo({ message: t('said.asked', { who: answer.who }), undo: (key) => takeBackAsk(api, answer.taskId, key), undone: t('said.back'), refusal: (error) => t(problemOf(error)), onAnswer: () => void load() })
  }

  const act = async (product: Product, paper: Paper, which: PaperAct) => {
    if (which === 'ADD_SIGNED') {
      setDialogProblem(null)
      setDialog({ product, paper, language: paper.made?.language ?? languagesOf(paper, HOME_LANGUAGE)[0]!, file: null })
      return
    }
    setBusy(keyOf(product, paper))
    try {
      await (which === 'ASK' ? ask(product, paper) : make(product, paper))
    } catch (error) {
      void toast(t(which === 'ASK' && isApiError(error) && error.kind === 'conflict' ? 'problem.nobody' : problemOf(error)), { tone: 'danger' })
    } finally {
      setBusy(null)
      await load()
    }
  }

  const send = async () => {
    if (!dialog?.file || !dialog.product.revision) return
    if (dialog.file.type !== 'application/pdf') return setDialogProblem('problem.file')
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      await addSigned(api, dialog.product.style.id, { revisionId: dialog.product.revision.id, kind: dialog.paper.paper === 'USER_INFORMATION' ? 'USER_INFORMATION' : 'DECLARATION_OF_CONFORMITY', language: dialog.language, file: dialog.file })
      setDialog(null)
      void toast(t('said.added'), { tone: 'success' })
      await load()
    } catch (error) {
      setDialogProblem(problemOf(error))
    } finally {
      setDialogBusy(false)
    }
  }

  const onAction = (action: MissingAction) => {
    if (action.type === 'act') void act(action.product, action.paper, action.act)
    if (action.type === 'dialog') setDialog(action.dialog)
    if (action.type === 'close') setDialog(null)
    if (action.type === 'send') void send()
    if (action.type === 'retry') void load()
  }
  const tabs = useMemo(() => paperTabsFor(session.permissions), [session.permissions])
  const model: MissingModel = { all, problem, prefix, tabs, busy, dialog, dialogBusy, dialogProblem }
  return <MissingView model={model} onAction={onAction} />
}
