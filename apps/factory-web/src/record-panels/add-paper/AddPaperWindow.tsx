'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { useUndo } from '../../lib/undo/use-undo'
import { WithMessages } from '../i18n'
import { addPaper, readPapersToAdd, takeBackPaper, type AddedPaper, type PapersToAdd } from './api'
import { ADD_PAPER_NS, draftHref, fileProblem, mayAddPaper, otherOf, refusalWords, slotsOf, uploadHeld, wentOutWords, type Refusal, type Slot } from './model'
import { AddPaperView, type AddPaperModel } from './view/AddPaperView'

/**
 * The window that adds a product's signed papers where the work stopped for them. With a work order it asks exactly what the release of its
 * pieces waits for (its revision, the languages of its label); one press sends every PDF chosen. A refused one says why at its line and can
 * be sent again; the others are in. `onAdded` runs after each press that put one in: the page reads again and its wait is gone.
 */
export interface AddPaperProps {
  readonly styleId: string
  readonly workOrderId?: string | null
  /** `all`: no paper of the product is missing any more. */
  readonly onAdded: (all: boolean) => void
  readonly onClose: () => void
}

export function AddPaperWindow(props: AddPaperProps) {
  return (
    <WithMessages namespaces={[ADD_PAPER_NS]}>
      <Window {...props} />
    </WithMessages>
  )
}

function Window({ styleId, workOrderId = null, onAdded, onClose }: AddPaperProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(ADD_PAPER_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [asked, setAsked] = useState<PapersToAdd | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({})
  const [files, setFiles] = useState<Readonly<Record<string, File>>>({})
  const [signed, setSigned] = useState<Readonly<Record<string, boolean>>>({})
  /** Somebody said that the PDF of this line holds both papers. */
  const [both, setBoth] = useState<Readonly<Record<string, boolean>>>({})
  /** What is in, by its line: until the window closes each has its own way back beside it. */
  const [done, setDone] = useState<Readonly<Record<string, AddedPaper>>>({})
  const [problems, setProblems] = useState<AddPaperModel['problems']>({})
  const [busy, setBusy] = useState(false)
  /** The shipments that left with a paper taken back here. */
  const [went, setWent] = useState<string | null>(null)
  /** One key for each PDF: a press repeated after a lost answer adds nothing twice; another file or language is another key. */
  const keys = useRef(new Map<string, string>())

  useEffect(() => {
    const controller = new AbortController()
    setFailed(null)
    readPapersToAdd(api, styleId, workOrderId, controller.signal).then(setAsked, (error: unknown) => (controller.signal.aborted ? undefined : setFailed(refusalWords(error).key)))
    return () => controller.abort()
  }, [api, styleId, workOrderId, round])

  const slots = asked ? slotsOf(asked.papers, picked) : null
  const forget = useCallback((key: string) => {
    keys.current.delete(key)
    setProblems((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)))
    // Another file, or another language: it is ticked anew.
    setSigned((current) => ({ ...current, [key]: false }))
    setBoth((current) => ({ ...current, [key]: false }))
  }, [])

  /** `anyway`: the line whose PDF is here already as the other paper; the person says that it holds both. */
  const upload = async (anyway: string | null = null) => {
    const revisionId = asked?.revision?.id
    if (!slots || busy || !revisionId) return
    setBusy(true)
    const added: Record<string, AddedPaper> = {}
    const refused: Record<string, Refusal> = {}
    for (const slot of slots) {
      const file = files[slot.key]
      if (!file || done[slot.key]) continue
      const key = keys.current.get(slot.key) ?? newIdempotencyKey()
      keys.current.set(slot.key, key)
      try {
        added[slot.key] = await addPaper(api, styleId, { revisionId, kind: slot.kind, language: slot.language, ...(both[slot.key] || anyway === slot.key ? { holdsBoth: true } : {}) }, file, key)
      } catch (error) {
        keys.current.delete(slot.key)
        refused[slot.key] = refusalWords(error)
      }
    }
    setBusy(false)
    setProblems(refused)
    const all = { ...done, ...added }
    setDone(all)
    const whole = slots.every((slot) => all[slot.key])
    const count = Object.keys(added).length
    if (count > 0) onAdded(whole)
    if (!whole) {
      if (count > 0) toast(t('added', { count }), 'success')
      return
    }
    // The window goes: the way back stands at the foot of the page.
    onClose()
    const papers = Object.values(all)
    doneWithUndo({
      message: t('added', { count: papers.length }),
      undo: async (key) => {
        for (const paper of papers) sayWentOut(await takeBackPaper(api, styleId, paper, `${key}.${paper.fileId}`))
      },
      onAnswer: () => onAdded(false),
    })
  }

  /** Pieces that left with the wrong paper: somebody tells the customer. */
  const sayWentOut = (went: Parameters<typeof wentOutWords>[0]) => {
    const words = wentOutWords(went, t)
    if (words) toast(t('wentOut.said', { shipments: words }), 'danger')
  }

  /** One PDF for both papers of a language: the other line takes the same file, ticked with it; taken off again it is empty. */
  const holdBoth = (slot: Slot, yes: boolean) => {
    const other = slots ? otherOf(slot, slots, done) : null
    const file = files[slot.key]
    if (!other || !file) return
    forget(other.key)
    if (yes && other.language !== slot.language) setPicked((current) => ({ ...current, [other.kind]: slot.language }))
    setFiles((current) => (yes ? { ...current, [other.key]: file } : Object.fromEntries(Object.entries(current).filter(([key]) => key !== other.key))))
    setSigned((current) => ({ ...current, [slot.key]: yes || current[slot.key] === true, [other.key]: yes }))
    setBoth((current) => ({ ...current, [slot.key]: yes, [other.key]: yes }))
  }

  const takeBack = async (key: string) => {
    const paper = done[key]
    if (!paper || busy) return
    setBusy(true)
    try {
      setWent(wentOutWords(await takeBackPaper(api, styleId, paper, newIdempotencyKey()), t))
      setDone((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)))
      setFiles((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)))
      forget(key)
      onAdded(false)
    } catch (error) {
      setProblems((current) => ({ ...current, [key]: refusalWords(error) }))
    }
    setBusy(false)
  }

  const prefix = companyPrefix(session.company?.code ?? '')
  return (
    <AddPaperView
      model={{
        product: asked ? `${asked.style.code} ${asked.style.name}` : null,
        revision: asked?.revision?.revision ?? null,
        noRevision: asked !== null && asked.revision === null,
        slots: asked && !asked.revision ? [] : slots,
        files: Object.fromEntries(Object.entries(files).map(([key, file]) => [key, file.name])),
        signed,
        both,
        /** The lines whose PDF may be the other paper too. */
        mayBoth: (slots ?? []).filter((slot) => files[slot.key] && !done[slot.key] && slots!.some((other) => other === otherOf(slot, slots!, done) && (!files[other.key] || files[other.key] === files[slot.key]))).map((slot) => slot.key),
        done: Object.keys(done),
        problems,
        failed,
        went,
        may: asked?.mayAdd ?? mayAddPaper(session.permissions),
        busy,
        held: slots ? uploadHeld(slots.filter((slot) => !done[slot.key]), files, signed, busy) : null,
        drafts: (asked?.papers ?? []).map((paper) => ({ kind: paper.kind, href: draftHref(prefix, styleId, paper.kind) })),
      }}
      actions={{
        onFile: (slot: Slot, file) => {
          forget(slot.key)
          const problem = fileProblem(file)
          if (problem) return setProblems((current) => ({ ...current, [slot.key]: { key: `file.${problem}`, words: null } }))
          setFiles((current) => ({ ...current, [slot.key]: file }))
        },
        onLanguage: (slot, language) => {
          forget(slot.key)
          setPicked((current) => ({ ...current, [slot.kind]: language }))
        },
        onSigned: (slot, yes) => setSigned((current) => ({ ...current, [slot.key]: yes })),
        onBoth: holdBoth,
        onTwin: (slot) => void upload(slot.key),
        onTakeBack: (slot) => void takeBack(slot.key),
        onUpload: () => void upload(),
        onClose,
        onRetry: () => setRound((count) => count + 1),
      }}
    />
  )
}
