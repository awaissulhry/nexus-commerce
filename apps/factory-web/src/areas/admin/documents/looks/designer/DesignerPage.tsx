'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { designProblems, readyDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { PAPERS, takesOwnColumns, type Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { isApiError, issuePath } from '../../../../../lib/api/errors'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { companyPrefix } from '../../../../../lib/session/session'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../../record-panels/i18n'
import { adminHref, problemKey } from '../../../shared/model'
import { isStepUpCancelled, useStepUp } from '../../../shared/step-up'
import { pickedLogo, uploadLookPicture } from '../../branding/api'
import { applyInvoiceLook, applyLook, draftLook, dropInvoiceLook, getInvoicePaper, getLook, invoicePdfHref, listPapers, samplePdfHref, saveDesign, savePaperWords, takeBack, type BillPaper, type InvoicePaper, type ShownPaper } from '../api'
import { papersWords } from '../model'
import { dataUrlOf, PictureError, pictureFor } from '../pictures'
import { ACCOUNT_CODE, designerHref } from '../LooksSection'
import { addThing, historyOf, otherLanguage, problemWords, redone, refusedWords, settled, stepped, undone, usualPlace, type History, type Selected } from './model'
import type { DesignerModel, SaveState, UseDialog } from './state'
import { DesignerView } from './view/DesignerView'
import { customerOf, whomChoices } from './view/UseDialog'
import { SERVER_DAY_ZONE } from '../../../../../lib/i18n/clock'

const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE }).format(new Date())
/** A change is sent this long after the last one. */
const SAVE_AFTER = 700

/**
 * `/w/<company>/admin/documents/looks/<id>` (`?invoice=<id>`: the look of one draft invoice; `?other=<id>`: another version begun for
 * the same people): reads the version (`GET /documents/looks/:id`), keeps its steps for Undo and Redo, saves the draft by itself (one save at a time, each at the version the
 * last one gave), shows it with the newest invoice the person may see or the one they pick, and puts it into use. The words typed into
 * columns of one's own are the invoice's (`PUT …/paper-words`), saved apart.
 */
export function DesignerPage({ lookId }: { lookId: string }) {
  return (
    <WithMessages namespaces={['admin', 'admin-looks']}>
      <Page key={lookId} lookId={lookId} />
    </WithMessages>
  )
}

function Page({ lookId }: { lookId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const params = useSearchParams()
  const locale = useLocale()
  const t = useT('admin-looks')
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const invoiceId = params?.get('invoice') ?? null
  const asked = params?.get('paper') ?? null
  const other = params?.get('other') ?? null
  const seesPrices = held.has('invoices.view') && held.has('money.price')

  const [read, setRead] = useState<DesignerModel['read']>({ status: 'loading' })
  const [history, setHistory] = useState<History>(() => historyOf(readyDesign('CLEAR')))
  const [save, setSave] = useState<SaveState>({ state: 'saved', at: new Date().toISOString() })
  const [paper, setPaper] = useState<Paper>(PAPERS.find((name) => name === asked) ?? 'INVOICE')
  const [language, setLanguage] = useState<DocumentLanguage>(locale === 'it' ? 'it' : 'en')
  const [selected, setSelected] = useState<Selected>(null)
  const [papers, setPapers] = useState<readonly ShownPaper[] | null>(null)
  const [shown, setShown] = useState<InvoicePaper | null>(null)
  const [invoice, setInvoice] = useState<InvoicePaper | null>(null)
  const [words, setWords] = useState<InvoicePaper['paperWords']>({})
  const [fresh, setFresh] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [pictureProblem, setPictureProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState<UseDialog | null>(null)
  const [write, setWrite] = useState<DesignerModel['write']>(null)

  // ── the version, and its saves ─────────────────────────────────────────────────────────────────────────────────────

  const kept = useRef<{ version: number; design: PaperDesign } | null>(null)
  const wanted = useRef<PaperDesign | null>(null)
  const sending = useRef<Promise<boolean> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    try {
      const page = await getLook(api, lookId)
      kept.current = { version: page.look.version, design: page.look.design }
      wanted.current = null
      setHistory(historyOf(page.look.design))
      setSave({ state: 'saved', at: page.look.updatedAt })
      setRead({ status: 'ready', page })
      return page
    } catch (error) {
      setRead({ status: 'failed', problem: problemKey(error) })
      return null
    }
  }, [api, lookId])

  /** Sends what is not saved yet; true: the server has everything. */
  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (sending.current) return sending.current.then((done) => (done && wanted.current ? flush() : done))
    const design = wanted.current
    const base = kept.current
    if (!design || !base) return Promise.resolve(true)
    const problem = designProblems(design)[0]
    if (problem) {
      setSave({ state: 'waiting', why: problemWords(problem.path) })
      return Promise.resolve(false)
    }
    setSave({ state: 'saving' })
    sending.current = saveDesign(api, lookId, base.version, design)
      .then((look) => {
        kept.current = { version: look.version, design }
        if (wanted.current === design) wanted.current = null
        setSave({ state: 'saved', at: look.updatedAt })
        return true
      })
      .catch((error: unknown) => {
        setSave({ state: 'failed', why: isApiError(error) && error.kind === 'conflict' ? 'kept.stale' : isApiError(error) && error.kind === 'invalid' ? refusedWords(issuePath(error.issues[0] ?? {})) : 'kept.failed' })
        return false
      })
      .finally(() => {
        sending.current = null
      })
    return sending.current.then((done) => (done && wanted.current ? flush() : done))
  }, [api, lookId])

  const later = useCallback(
    (design: PaperDesign) => {
      wanted.current = design
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), SAVE_AFTER)
    },
    [flush],
  )

  const change = useCallback(
    (work: (history: History) => History) => {
      setHistory((current) => {
        const next = work(current)
        if (next.now !== current.now) later(next.now)
        return next
      })
    },
    [later],
  )

  // Left with something unsent: it is sent on the way out; a closed window is asked about.
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (wanted.current || sending.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => {
      window.removeEventListener('beforeunload', ask)
      if (wanted.current) void flush()
    }
  }, [flush])

  // ── the paper it is shown with ─────────────────────────────────────────────────────────────────────────────────────

  const show = useCallback(
    async (id: string | null, inLanguage?: DocumentLanguage) => {
      if (!id) {
        setShown(null)
        setWords({})
        return null
      }
      try {
        const said = await getInvoicePaper(api, id, inLanguage)
        setShown(said)
        setWords(said.paperWords)
        return said
      } catch {
        // A made-up paper then; the list says so.
        setShown(null)
        setWords({})
        return null
      }
    },
    [api],
  )

  useEffect(() => {
    let live = true
    void load().then(async (page) => {
      if (!live || !page) return
      if (invoiceId) {
        const said = await show(invoiceId)
        if (!live || !said) return
        setInvoice(said)
        setPaper(said.paper)
        setLanguage(said.language)
        setPapers([{ id: said.invoiceId, number: said.number, draft: said.draft, party: said.party }])
      }
    })
    return () => {
      live = false
    }
    // The page is one version's: read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookId, invoiceId])

  const companyId = read.status === 'ready' ? read.page.basics.companyId : null
  const partyId = read.status === 'ready' ? (read.page.look.party?.id ?? null) : null
  const bill: BillPaper | null = takesOwnColumns(paper) ? (paper as BillPaper) : null
  useEffect(() => {
    if (!companyId || invoiceId) return
    if (!bill || !seesPrices) {
      setPapers([])
      void show(null)
      return
    }
    let live = true
    setPapers(null)
    listPapers(api, { companyId, paper: bill, ...(partyId ? { partyId } : {}) }).then(
      (rows) => {
        if (!live) return
        setPapers(rows)
        const first = rows.find((row) => !row.draft) ?? rows[0]
        void show(first?.id ?? null).then((said) => live && said && setLanguage(said.language))
      },
      () => {
        if (!live) return
        setPapers([])
        void show(null)
      },
    )
    return () => {
      live = false
    }
  }, [api, bill, companyId, invoiceId, partyId, seesPrices, show])

  // ── words of one's own on the invoice shown ────────────────────────────────────────────────────────────────────────

  const wordsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onWords = (column: string, line: string, said: string) => {
    const next = { ...words, [column]: { ...words[column], [line]: said } }
    setWords(next)
    if (!shown) return
    if (wordsTimer.current) clearTimeout(wordsTimer.current)
    const id = shown.invoiceId
    wordsTimer.current = setTimeout(() => {
      setSave({ state: 'saving' })
      savePaperWords(api, id, next).then(
        () => setSave({ state: 'saved', at: new Date().toISOString() }),
        (error: unknown) => setSave({ state: 'failed', why: isApiError(error) && error.kind === 'invalid' ? refusedWords(issuePath(error.issues[0] ?? {})) : 'kept.words' }),
      )
    }, SAVE_AFTER)
  }

  // ── acts ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  const model: DesignerModel = {
    prefix,
    read,
    design: history.now,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    save,
    paper,
    language,
    selected,
    shown,
    papers,
    seesPrices,
    invoice,
    words,
    fresh,
    busy,
    pictureProblem,
    mayPictures: held.has('files.upload'),
    otherHref: other && read.status === 'ready' && read.page.may.change && history.past.length === 0 ? designerHref(prefix, other) : null,
    write,
    dialog,
    today: today(),
  }

  const onPdf = () => {
    // Opened by the press itself (a browser stops a window opened later), filled once the last change is saved.
    const tab = window.open('about:blank', '_blank')
    void flush().then((done) => {
      const href = shown && shown.paper === paper && shown.document ? invoicePdfHref(shown.invoiceId, lookId, language) : samplePdfHref(lookId, paper, language)
      if (!done || !tab) tab?.close()
      else tab.location.href = href
    })
  }

  const onUse = async () => {
    if (!dialog || read.status !== 'ready') return
    const customer = customerOf(model)
    setBusy('use')
    setDialog({ ...dialog, problem: null })
    try {
      if (!(await flush())) {
        setDialog(null)
        return
      }
      const key = newIdempotencyKey()
      if (dialog.whom === 'INVOICE' && invoice) {
        await applyInvoiceLook(api, invoice.invoiceId, lookId, key)
        router.push(`${prefix}/finance/invoices/${encodeURIComponent(invoice.invoiceId)}`)
        doneWithUndo({ message: t('done.usedOne', { name: invoice.party.name }), undo: (undoKey) => dropInvoiceLook(api, invoice.invoiceId, invoice.lookId, undoKey).then(() => undefined) })
        return
      }
      const on = PAPERS.filter((name) => name === paper || dialog.papers.includes(name))
      const look = await guard(ACCOUNT_CODE, () => applyLook(api, lookId, { version: kept.current!.version, papers: on, ...(dialog.whom === 'CUSTOMER' && customer ? { partyId: customer.id } : {}) }, key))
      setDialog(null)
      router.push(`${adminHref(prefix, '/documents')}?company=${encodeURIComponent(look.companyId)}`)
      doneWithUndo({
        message: look.party ? t('done.usedFor', { name: look.party.name, papers: papersWords(on, t) }) : t('done.usedAll', { count: on.length }),
        undo: (undoKey) => takeBack(api, lookId, false, undoKey),
      })
    } catch (error) {
      if (isStepUpCancelled(error)) return // the window with the choice is still there
      setDialog((current) => (current ? { ...current, problem: problemKey(error) } : current))
    } finally {
      setBusy(null)
    }
  }

  const onPicture = async (file: File) => {
    if (read.status !== 'ready') return
    setBusy('picture')
    setPictureProblem(null)
    try {
      const picture = await pictureFor(file)
      const [src, uploaded] = await Promise.all([dataUrlOf(picture), pickedLogo(picture).then((picked) => uploadLookPicture(api, lookId, picked))])
      setFresh((current) => ({ ...current, [uploaded.fileId]: src }))
      const added = addThing(history.now, paper, 'picture', usualPlace(history.now, paper, 'picture'), uploaded.fileId)
      if (added) {
        change((current) => stepped(current, added.design))
        setSelected({ kind: 'thing', id: added.id })
      }
    } catch (error) {
      setPictureProblem(error instanceof PictureError ? `picture.${error.refusal}` : isApiError(error) && error.kind === 'invalid' ? 'picture.refused' : 'picture.upload')
    } finally {
      setBusy(null)
    }
  }

  return (
    <DesignerView
      model={{ ...model, stepUp }}
      actions={{
        onSubmitStepUp: (code) => void submitStepUp(code),
        onCancelStepUp: cancelStepUp,
        onRetry: () => {
          setRead({ status: 'loading' })
          void load()
        },
        onDesign: (next, step) => change((current) => stepped(current, next, step ?? null)),
        onSettle: () => setHistory(settled),
        onSelect: setSelected,
        onUndo: () => change(undone),
        onRedo: () => change(redone),
        onSave: () => {
          // Changed in another window meanwhile, and this person keeps their own: it goes on top of what is saved.
          if (save.state === 'failed' && save.why === 'kept.stale') {
            void getLook(api, lookId).then(
              (page) => {
                kept.current = { version: page.look.version, design: page.look.design }
                wanted.current = history.now
                void flush()
              },
              () => undefined,
            )
            return
          }
          if (save.state === 'failed' && save.why === 'kept.words' && shown) {
            setSave({ state: 'saving' })
            savePaperWords(api, shown.invoiceId, words).then(
              () => setSave({ state: 'saved', at: new Date().toISOString() }),
              () => setSave({ state: 'failed', why: 'kept.words' }),
            )
            return
          }
          wanted.current = history.now
          void flush()
        },
        // The other one: Undo brings this person's own back.
        onTheirs: () => {
          setSave({ state: 'saving' })
          void getLook(api, lookId).then(
            (page) => {
              kept.current = { version: page.look.version, design: page.look.design }
              wanted.current = null
              setRead({ status: 'ready', page })
              setHistory((current) => stepped(current, page.look.design))
              setSave({ state: 'saved', at: page.look.updatedAt })
            },
            () => setSave({ state: 'failed', why: 'kept.stale' }),
          )
        },
        onPaper: (next) => {
          setPaper(next)
          setSelected(null)
        },
        onLanguage: (next) => {
          setLanguage(next)
          if (shown) void show(shown.invoiceId, next)
        },
        onShown: (id) => void show(id).then((said) => said && setLanguage(said.language)),
        onTool: (tool, target) => {
          const added = addThing(history.now, paper, tool, target)
          if (!added) return
          change((current) => stepped(current, added.design))
          setSelected({ kind: 'thing', id: added.id })
        },
        onPicture: (file) => void onPicture(file),
        onWords,
        onPdf,
        onAskUse: () => {
          const choices = whomChoices(model)
          setWrite(null)
          const look = read.status === 'ready' ? read.page.look : null
          setDialog({ whom: look?.scope === 'PAPER' && choices.includes('INVOICE') ? 'INVOICE' : look?.party && choices.includes('CUSTOMER') ? 'CUSTOMER' : choices[0]!, papers: [...PAPERS], problem: null })
        },
        onDialog: (next) => setDialog((current) => (current ? { ...current, ...next } : current)),
        onUse: () => void onUse(),
        onClose: () => setDialog(null),
        // The paper stays in the language that has the words; the other one is written beside it.
        onWriteOther: ({ id, paper: on, language: missing }) => {
          setDialog(null)
          setPaper(on)
          setLanguage(otherLanguage(missing))
          if (shown) void show(shown.invoiceId, otherLanguage(missing))
          setSelected({ kind: 'thing', id })
          setWrite({ id, language: missing })
        },
        onNewVersion: () => {
          if (read.status !== 'ready') return
          const { look } = read.page
          setBusy('open')
          draftLook(api, { companyId: look.companyId, from: look.id, ...(look.party ? { partyId: look.party.id } : {}) }).then(
            (draft) => router.push(designerHref(prefix, draft.id)),
            () => setBusy(null),
          )
        },
      }}
    />
  )
}
