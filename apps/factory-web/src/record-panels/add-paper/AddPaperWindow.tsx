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
import { ADD_PAPER_NS, draftHref, fileProblem, mayAddPaper, refusalWords, slotsOf, uploadHeld, type Slot } from './model'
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
  /** What is in, by its line: until the window closes each has its own way back beside it. */
  const [done, setDone] = useState<Readonly<Record<string, AddedPaper>>>({})
  const [problems, setProblems] = useState<AddPaperModel['problems']>({})
  const [busy, setBusy] = useState(false)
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
  }, [])

  const upload = async () => {
    const revisionId = asked?.revision?.id
    if (!slots || busy || !revisionId) return
    setBusy(true)
    const added: Record<string, AddedPaper> = {}
    const refused: Record<string, { key: string; words: string | null }> = {}
    for (const slot of slots) {
      const file = files[slot.key]
      if (!file || done[slot.key]) continue
      const key = keys.current.get(slot.key) ?? newIdempotencyKey()
      keys.current.set(slot.key, key)
      try {
        added[slot.key] = await addPaper(api, styleId, { revisionId, kind: slot.kind, language: slot.language }, file, key)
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
        for (const paper of papers) await takeBackPaper(api, styleId, paper, `${key}.${paper.fileId}`)
      },
      onAnswer: () => onAdded(false),
    })
  }

  const takeBack = async (key: string) => {
    const paper = done[key]
    if (!paper || busy) return
    setBusy(true)
    try {
      await takeBackPaper(api, styleId, paper, newIdempotencyKey())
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
        done: Object.keys(done),
        problems,
        failed,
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
        onTakeBack: (slot) => void takeBack(slot.key),
        onUpload: () => void upload(),
        onClose,
        onRetry: () => setRound((count) => count + 1),
      }}
    />
  )
}
