'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import type { PaperAct } from '@nexus/factory-domain/compliance/missing/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { addCoverage, createCertificate, getStyleFacts, moveCertificate, pickedFile, updateCertificate, uploadPdf } from '../certificates/api'
import { setNotifiedBody } from '../certificates/depth/api'
import { createDraft } from '../declarations/api'
import { paperTabsFor } from '../_tabs/PaperTabs'
import { certificateFacts } from './certificate-facts'
import { addSigned, askForPaper, readMissing, takeBackAsk, type Missing, type Paper, type Product } from './api'
import { freshProgress, openWindow, register, windowHeld, type CertificateWindow, type Progress } from './certificate'
import { MissingView } from './MissingView'
import { EVENTS, keyOf, languagesOf, NS, problemOf, type MissingAction, type MissingModel, type SignedDialog } from './model'

/**
 * `/w/<company>/compliance/status/missing`: the papers the goods of the orders still need, said before the day. "Make it" fills the
 * declaration (or the leaflet) in one press and opens it to print and sign; the signed paper is put on file here; who may add nothing asks
 * the person who may. No press opens a gate: the goods go when the paper itself is on file. `?certificate=<product>` opens the window of its
 * certificate at once, also for a product that no order asks for yet (the product's own page leads here).
 */
export function MissingPage() {
  return (
    <WithMessages namespaces={[NS, 'certificates', 'ds-words']}>
      <Container />
    </WithMessages>
  )
}

const LIVE_WAIT_MS = 1500
/** A product that no order asks for: its window needs only the product. */
const UNASKED: Omit<Product, 'style'> = { revision: null, day: null, orders: [], ordersCount: 0, workOrdersCount: 0, papers: [] }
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

  const [certificate, setCertificate] = useState<CertificateWindow | null>(null)
  /** The product whose certificate window could not be filled in: said on top until it opens. */
  const [unread, setUnread] = useState<Pick<Product, 'style'> | null>(null)
  /** How far the certificate of the open window came: pressed again, it goes on there. */
  const progress = useRef<Progress>(freshProgress())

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
      void toast(t('said.made'), 'success')
    } catch (error) {
      opened?.close()
      throw error
    }
  }

  const ask = async (product: Product, paper: Paper) => {
    const answer = await askForPaper(api, { styleId: product.style.id, paper: paper.paper, ...(product.day ? { day: product.day } : {}) }, newIdempotencyKey())
    if (answer.already) return void toast(t('said.already', { who: answer.who }), 'success')
    doneWithUndo({ message: t('said.asked', { who: answer.who }), undo: (key) => takeBackAsk(api, answer.taskId, key), undone: t('said.back'), refusal: (error) => t(problemOf(error)), onAnswer: () => void load() })
  }

  // What the window fills in by itself. What this person may not see is left for them to fill in; what could not be read opens nothing.
  const addCertificate = async (of: Pick<Product, 'style'>) => {
    progress.current = freshProgress()
    const facts = await certificateFacts(api, of.style.id)
    setUnread(facts === 'UNREAD' ? of : null)
    if (facts === 'UNREAD') return
    setCertificate(openWindow({ ...UNASKED, ...of }, session.company?.id ?? null, facts))
  }
  // The address names a product: its window opens once, and a reload does not open it again.
  const router = useRouter()
  const path = usePathname()
  const named = useSearchParams().get('certificate')
  const mayAdd = session.permissions.includes(CERTIFICATES_MANAGE)
  /** The product whose own page (or the guide to the first basket) led here: closed or done, the person stands on that product again. */
  const cameFor = useRef<string | null>(null)
  const backToProduct = () => {
    const product = cameFor.current
    cameFor.current = null
    if (product && session.permissions.includes('product.styles.view')) router.push(`${prefix}/products/styles/${encodeURIComponent(product)}`)
  }
  const add = useRef(addCertificate)
  add.current = addCertificate
  useEffect(() => {
    if (!named) return
    cameFor.current = named
    router.replace(path, { scroll: false })
    if (mayAdd) void getStyleFacts(api, named).then((style) => add.current({ style: { id: style.id, code: style.code, name: style.name, companyId: style.companyId } }), () => setProblem('problem.read'))
  }, [api, mayAdd, named, path, router])

  const act = async (product: Product, paper: Paper, which: PaperAct) => {
    if (which === 'ADD_SIGNED') {
      setDialogProblem(null)
      setDialog({ product, paper, language: paper.made?.language ?? languagesOf(paper, HOME_LANGUAGE)[0]!, file: null })
      return
    }
    if (which === 'ADD') {
      setDialogProblem(null)
      setBusy(keyOf(product, paper))
      await addCertificate(product)
      setBusy(null)
      return
    }
    setBusy(keyOf(product, paper))
    try {
      await (which === 'ASK' ? ask(product, paper) : make(product, paper))
    } catch (error) {
      void toast(t(which === 'ASK' && isApiError(error) && error.kind === 'conflict' ? 'problem.nobody' : problemOf(error)), 'danger')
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
      void toast(t('said.added'), 'success')
      await load()
    } catch (error) {
      setDialogProblem(problemOf(error))
    } finally {
      setDialogBusy(false)
    }
  }

  const putInRegister = async () => {
    if (!certificate || windowHeld(certificate) !== null) return
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      await register(
        {
          create: (input) => createCertificate(api, input),
          update: (at, input) => updateCertificate(api, at, input),
          body: async (at, bodyId) => (await setNotifiedBody(api, at, bodyId)).certificate.version,
          pdf: (id, file) => uploadPdf(api, id, file),
          cover: (at, input) => addCoverage(api, at, input),
          move: (at, move, reason) => moveCertificate(api, at, move, reason),
        },
        certificate,
        progress.current,
        pickedFile,
      )
      setCertificate(null)
      void toast(t('said.certificate', { style: certificate.product.style.name }), 'success')
      backToProduct()
    } catch (error) {
      setDialogProblem(isApiError(error) && error.kind === 'conflict' && progress.current.certificate === null ? 'certificate.duplicate' : progress.current.certificate ? 'certificate.stopped' : problemOf(error))
    } finally {
      setDialogBusy(false)
      await load()
    }
  }

  const onAction = (action: MissingAction) => {
    if (action.type === 'certificate') setCertificate(action.window)
    if (action.type === 'register') void putInRegister()
    if (action.type === 'close') {
      setCertificate(null)
      backToProduct()
    }
    if (action.type === 'act') cameFor.current = null
    if (action.type === 'act') void act(action.product, action.paper, action.act)
    if (action.type === 'dialog') setDialog(action.dialog)
    if (action.type === 'close') setDialog(null)
    if (action.type === 'send') void send()
    if (action.type === 'retry') void load()
    if (action.type === 'certificateAgain' && unread) void addCertificate(unread)
  }
  const tabs = useMemo(() => paperTabsFor(session.permissions), [session.permissions])
  const model: MissingModel = { all, problem, prefix, tabs, busy, dialog, certificate, certificateUnread: unread !== null, dialogBusy, dialogProblem }
  return <MissingView model={model} onAction={onAction} />
}
