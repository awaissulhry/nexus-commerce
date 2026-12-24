'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { LooksPage, LookView } from '@nexus/factory-domain/documents/look/contracts'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { getBankDetails, saveBankDetails } from '../../../finance/_shared/api'
import { editCompany } from '../../shared/api'
import { adminHref, problemKey, type Loaded } from '../../shared/model'
import { isStepUpCancelled, useStepUp } from '../../shared/step-up'
import { getBranding, pickedLogo, saveBranding, uploadLogo } from '../branding/api'
import { companyFor, type CompanyChoice } from '../branding/model'
import type { CompanyOption } from '../model'
import type { PageView } from '../view/DocumentsTabs'
import { applyAgain, applyReady, deleteDraft, draftLook, getInvoicePaper, getLook, getLooksPage, listCustomers, listPapers, listVersions, resumeLooks, saveDesign, stopLooks, takeBack } from './api'
import { bankBodyOf, draftsOf, type BankRead, type LooksDialog, type LooksRead, type ShownWith } from './model'
import { dataUrlOf, PictureError, pictureFor } from './pictures'
import { LooksView } from './view/LooksView'
import { SERVER_DAY_ZONE } from '../../../../lib/i18n/clock'

const MADE_UP: ShownWith = { document: null, language: 'it', name: null }
const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE }).format(new Date())
/** Why papers may ask a fresh code: they name another bank account than the company's own. */
export const ACCOUNT_CODE = 'stepUp.sentence.paperAccount'

export const designerHref = (prefix: string, lookId: string, query = ''): string => `${adminHref(prefix, `/documents/looks/${encodeURIComponent(lookId)}`)}${query}`

/**
 * `/w/<company>/admin/documents` (its first tab; `?company=<id>`): the looks of a company's papers (`GET /documents/looks`), shown
 * with its newest invoice when the person may see invoices and their prices, else with a made-up one. Every act here is one press and
 * says its way back at the foot of the page. The logo and the colour are the company's branding, the bank account and the foot words
 * its own data: their own commands, each with its own right. Reads again on `document_look.changed` and when the tab comes back.
 */
export function LooksSection(props: { companies: Loaded<CompanyOption>; askedCompany: string | null; onView: (view: PageView) => void; onCompany: (companyId: string) => void }) {
  return (
    <WithMessages namespaces={['admin', 'admin-looks']}>
      <Section {...props} />
    </WithMessages>
  )
}

function Section({ companies, askedCompany, onView, onCompany }: { companies: Loaded<CompanyOption>; askedCompany: string | null; onView: (view: PageView) => void; onCompany: (companyId: string) => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const t = useT('admin-looks')
  const { doneWithUndo } = useUndo()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const choices: CompanyChoice[] = useMemo(
    () =>
      companies.items
        ? companies.items.map((company) => ({ id: company.id, name: company.legalName, status: company.status, legalReady: company.legalReady }))
        : companies.problem
          ? session.companies.map((company) => ({ id: company.id, name: company.name, status: 'ACTIVE', legalReady: null }))
          : [],
    [companies.items, companies.problem, session.companies],
  )
  const companyId = companyFor(choices, askedCompany, session.company?.id ?? null)
  const prefix = companyPrefix(session.company?.code ?? '')
  const [read, setRead] = useState<LooksRead>({ status: 'loading' })
  const [shown, setShown] = useState<ShownWith>(MADE_UP)
  const [bank, setBank] = useState<BankRead>({ status: 'hidden' })
  const [fresh, setFresh] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [logoProblem, setLogoProblem] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState<LooksDialog | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const asked = useRef<string | null>(null)
  asked.current = companyId

  const load = useCallback(async () => {
    if (!companyId) return
    try {
      const page = await getLooksPage(api, companyId)
      if (asked.current === companyId) setRead({ status: 'ready', page })
    } catch (error) {
      if (asked.current === companyId) setRead((current) => (current.status === 'ready' ? current : { status: 'failed', problem: problemKey(error) }))
    }
  }, [api, companyId])

  // A new company: everything of it is read; the paper and the account come when they come.
  const seesInvoices = held.has('invoices.view') && held.has('money.price')
  const seesBank = held.has('companies.bank.view')
  useEffect(() => {
    if (!companyId) {
      if (companies.problem && choices.length === 0) setRead({ status: 'failed', problem: companies.problem })
      return
    }
    let live = true
    setRead({ status: 'loading' })
    setShown(MADE_UP)
    setDialog(null)
    setProblem(null)
    void load()
    if (seesInvoices) {
      listPapers(api, { companyId, paper: 'INVOICE' })
        .then((papers) => papers.find((paper) => !paper.draft) ?? papers[0] ?? null)
        .then(async (paper) => {
          if (!paper) return
          const said = await getInvoicePaper(api, paper.id)
          if (live && said.document) setShown({ document: said.document, language: said.language, name: { number: said.number, party: said.party.name } })
        })
        // The looks are then shown with a made-up paper, and the page says so.
        .catch(() => undefined)
    }
    setBank(seesBank ? { status: 'loading' } : { status: 'hidden' })
    if (seesBank) {
      getBankDetails(api, companyId).then(
        (details) => live && setBank({ status: 'ready', details }),
        () => live && setBank({ status: 'failed' }),
      )
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [api, choices.length, companies.problem, companyId, load, seesBank, seesInvoices])

  useLiveBus({
    onChange: (change) => {
      if (change.type === 'document_look.changed' || change.type === 'company_branding.changed') void load()
    },
    onReconnect: () => void load(),
  })

  /** One act: the page is busy, a refusal is said in words, the page reads again. */
  const act = useCallback(
    async (name: string, work: () => Promise<void>, onProblem?: (key: string) => void) => {
      setBusy(name)
      setProblem(null)
      try {
        await work()
      } catch (error) {
        if (!isStepUpCancelled(error)) (onProblem ?? setProblem)(problemKey(error))
      } finally {
        setBusy(null)
      }
    },
    [],
  )

  /** The branding saved with a change, and the way back to what it was. */
  const brand = useCallback(
    async (name: 'logo' | 'colour', change: { logoFileId?: string; accentColour?: string }, said: string) => {
      if (!companyId) return
      const before = await getBranding(api, companyId)
      const bodyOf = (from: typeof before, over: typeof change) => ({
        ...(from.version !== null ? { version: from.version } : {}),
        logoFileId: from.logo?.fileId ?? null,
        logoDarkFileId: from.logoDark?.fileId ?? null,
        accentColour: from.accentColour,
        senderDisplayName: from.senderDisplayName,
        portalLabel: from.portalLabel,
        ...over,
      })
      const key = newIdempotencyKey()
      await guard('stepUp.sentence.default', () => saveBranding(api, companyId, bodyOf(before, change), key))
      await load()
      doneWithUndo({
        message: said,
        undo: async (undoKey) => {
          const now = await getBranding(api, companyId)
          const back = name === 'logo' ? { logoFileId: before.logo?.fileId ?? null, logoDarkFileId: before.logoDark?.fileId ?? null } : { accentColour: before.accentColour }
          await saveBranding(api, companyId, { ...bodyOf(now, {}), ...back }, undoKey)
        },
        onAnswer: () => void load(),
      })
    },
    [api, companyId, doneWithUndo, guard, load],
  )

  const onLogo = (file: File) =>
    void act(
      'logo',
      async () => {
        if (!companyId) return
        setLogoProblem(null)
        try {
          const picture = await pictureFor(file)
          const [src, uploaded] = await Promise.all([dataUrlOf(picture), pickedLogo(picture).then((picked) => uploadLogo(api, companyId, picked))])
          setFresh((current) => ({ ...current, [uploaded.fileId]: src }))
          await brand('logo', { logoFileId: uploaded.fileId }, t('done.logo'))
        } catch (error) {
          if (!(error instanceof PictureError)) throw error
          setLogoProblem(`picture.${error.refusal}`)
        }
      },
      (key) => setLogoProblem(key === 'problem.invalid' ? 'picture.refused' : 'picture.upload'),
    )

  const used = (look: LookView, said: string) => {
    doneWithUndo({ message: said, undo: (key) => takeBack(api, look.id, true, key), onAnswer: () => void load() })
  }

  const open = (ask: Parameters<typeof draftLook>[1]) =>
    act('open', async () => {
      const draft = await draftLook(api, ask)
      // What was pressed opens. Another version begun for the same people stays, and the designer says so.
      const other = read.status === 'ready' ? draftsOf(read.page, ask.partyId ?? null).find((begun) => begun.id !== draft.id) : undefined
      router.push(designerHref(prefix, draft.id, other ? `?other=${encodeURIComponent(other.id)}` : ''))
    })

  const page: LooksPage | null = read.status === 'ready' ? read.page : null
  /** Where the company's colour stands now: only on papers whose look has none of its own. */
  const colourSaid = (now: LooksPage | null): string => {
    const everybody = now?.inUse.filter((look) => look.party === null) ?? []
    return everybody.length === 0 ? 'done.colourPortal' : everybody.every((look) => look.design.colour !== null) ? 'done.colourOwn' : 'done.colour'
  }
  return (
    <LooksView
      model={{ prefix, companies: choices, companyId, read, shown, bank, mayBank: held.has('companies.bank.manage'), fresh, busy, logoProblem, problem, dialog, stepUp, today: today() }}
      actions={{
        onView,
        onCompany,
        onRetry: () => {
          setRead({ status: 'loading' })
          void load()
        },
        onDismissProblem: () => setProblem(null),
        onUse: (ready) =>
          void act(`use:${ready}`, async () => {
            const key = newIdempotencyKey()
            const look = await guard(ACCOUNT_CODE, () => applyReady(api, companyId!, ready, key))
            await load()
            used(look, t('done.used', { look: t(`look.${ready}`) }))
          }),
        onChange: (ask) => void open({ companyId: companyId!, ...ask }),
        onOpenDraft: (draft) => router.push(designerHref(prefix, draft.id)),
        onAskCustomer: () => {
          setDialog({ kind: 'customer', customers: null, problem: null })
          listCustomers(api, companyId!).then(
            (customers) => setDialog((current) => (current?.kind === 'customer' ? { ...current, customers } : current)),
            (error: unknown) => setDialog((current) => (current?.kind === 'customer' ? { ...current, problem: problemKey(error) } : current)),
          )
        },
        onVersions: (party) => {
          setDialog({ kind: 'versions', partyId: party?.id ?? null, party: party?.name ?? null, looks: null, problem: null })
          listVersions(api, companyId!, party?.id ?? null).then(
            (looks) => setDialog((current) => (current?.kind === 'versions' ? { ...current, looks } : current)),
            (error: unknown) => setDialog((current) => (current?.kind === 'versions' ? { ...current, problem: problemKey(error) } : current)),
          )
        },
        onUseAgain: (look) =>
          void act('again', async () => {
            const key = newIdempotencyKey()
            const next = await guard(ACCOUNT_CODE, () => applyAgain(api, look.id, key))
            // The message stands on the page: the window goes first.
            setDialog(null)
            await load()
            used(next, t('done.again', { revision: look.revision }))
          }),
        onStop: (party) =>
          void act('stop', async () => {
            const lookIds = await stopLooks(api, companyId!, party?.id ?? null, newIdempotencyKey())
            await load()
            doneWithUndo({ message: party ? t('done.stoppedOne', { name: party.name }) : t('done.stoppedAll'), undo: (key) => guard(ACCOUNT_CODE, () => resumeLooks(api, companyId!, lookIds, key)), onAnswer: () => void load() })
          }),
        onDelete: (draft) =>
          void act('delete', async () => {
            const { look } = await getLook(api, draft.id)
            await deleteDraft(api, look)
            await load()
            doneWithUndo({
              message: t('done.deleted', { revision: draft.revision }),
              undo: async () => {
                const again = await draftLook(api, { companyId: companyId!, ...(draft.party ? { partyId: draft.party.id } : {}), fresh: true })
                await saveDesign(api, again.id, again.version, look.design)
              },
              onAnswer: () => void load(),
            })
          }),
        onLogo,
        onColour: (colour) => void act('colour', () => brand('colour', { accentColour: colour }, t(colourSaid(page)))),
        onAskBank: () => setDialog({ kind: 'bank', problem: null }),
        onBank: (draft) =>
          void act(
            'bank',
            async () => {
              if (bank.status !== 'ready') return
              const before = bank.details
              const key = newIdempotencyKey()
              const details = await guard('stepUp.sentence.default', () => saveBankDetails(api, companyId!, { version: before.version, ...bankBodyOf(draft) }, key))
              setBank({ status: 'ready', details })
              setDialog(null)
              doneWithUndo({
                message: t(details.bank ? 'done.bank' : 'done.bankOff'),
                undo: async (undoKey) => {
                  const was = before.bank ?? { accountHolder: null, iban: null, bic: null, bankName: null }
                  setBank({ status: 'ready', details: await saveBankDetails(api, companyId!, { version: details.version, ...was }, undoKey) })
                },
                onAnswer: () => void load(),
              })
            },
            (key) => setDialog({ kind: 'bank', problem: key }),
          ),
        onFoot: (words) =>
          void act('foot', async () => {
            if (!page) return
            const before = page.basics.footWords
            const { version } = await editCompany(api, companyId!, { version: page.basics.companyVersion, documentFooter: words || null })
            await load()
            doneWithUndo({ message: t('done.foot'), undo: () => editCompany(api, companyId!, { version, documentFooter: before }).then(() => undefined), onAnswer: () => void load() })
          }),
        onClose: () => setDialog(null),
        onSubmitStepUp: (code) => void submitStepUp(code),
        onCancelStepUp: cancelStepUp,
      }}
    />
  )
}
