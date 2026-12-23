'use client'

import { useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { MockupSheets } from '../../../lib/mockup-view/MockupView'
import { answerApproval, fetchApproval, type ApprovalPage, type OrderLine } from './api'
import { askRefusal, MAX_ANSWER } from './model'
import { designHeld, designWindowProblem, type DesignWindowActions, type DesignWindowModel } from './view/DesignWindow'

/**
 * owr-s1-r5-4 (no-stops row 5; plan-S1 § "Row 5" r5-4; P/sheet.js:280-284, core.js designApprove / designChange) — the design window on a Draft
 * / Sent order's page: the confirmed order's ONE window (view/DesignWindow) with the confirmed order page's own rules (owr-s1-p1): it reads
 * the approval page (its version, whether this person may answer), then answers it through the portal's
 * ONE answer route — "Yes, the design is right" = APPROVED; "Ask for a change" = the words first, then REFUSED with them; signed with the
 * typed name. Done: the page's receipt notice (`onDone`, the confirmed order's words) and the page reads again.
 * owr-s1-r5-4b: the confirmed order page (OrderPage.tsx) uses this hook too — ONE rule for both pages, no copy.
 */

type Dialog = { readonly state: 'loading' | 'error' | 'ready'; readonly requestId: string; readonly page: ApprovalPage | null; readonly step: 'look' | 'change'; readonly words: string; readonly name: string; readonly busy: boolean; readonly problem: string | null }

/** A file the window draws (a picture or a PDF), as the lines' pages (gh-s1-words E10). */
export const drawableAsked = (contentType: string): boolean => contentType.startsWith('image/') || contentType === 'application/pdf'

export function useDesignWindow(input: { readonly api: ApiClient; readonly requestId: string | null; readonly facts: { readonly preview: boolean; readonly mayApprove: boolean; readonly offline: boolean }; readonly onDone: (decision: 'APPROVED' | 'REFUSED') => void }): {
  readonly open: (() => void) | null
  /** The files the window draws (the request's own files), for the page's mockup read. */
  readonly askedFiles: readonly string[]
  readonly model: (frame: { readonly head: string; readonly lines: readonly OrderLine[]; readonly sheets: MockupSheets | null }) => DesignWindowModel | null
  readonly actions: DesignWindowActions
} {
  const { api, requestId, facts, onDone } = input
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const writeKey = useRef<{ body: string; key: string } | null>(null)
  const keyFor = (body: unknown) => {
    const text = JSON.stringify(body)
    if (writeKey.current?.body !== text) writeKey.current = { body: text, key: newIdempotencyKey() }
    return writeKey.current.key
  }
  const open = async (id: string) => {
    writeKey.current = null
    setDialog({ state: 'loading', requestId: id, page: null, step: 'look', words: '', name: '', busy: false, problem: null })
    try {
      const page = await fetchApproval(api, id)
      setDialog((current) => (current?.requestId === id ? { ...current, state: 'ready', page } : current))
    } catch {
      setDialog((current) => (current?.requestId === id ? { ...current, state: 'error' } : current))
    }
  }
  const answer = (decision: 'APPROVED' | 'REFUSED') => {
    if (!dialog?.page || dialog.busy) return
    if (designHeld(dialog.page, facts)) return
    if (decision === 'REFUSED' && dialog.step === 'look') return setDialog({ ...dialog, step: 'change', problem: null })
    const problem = designWindowProblem(dialog.step, decision, dialog.words, dialog.name, MAX_ANSWER)
    if (problem) return setDialog({ ...dialog, problem })
    const body = { decision, answer: dialog.words.trim() || null, typedName: dialog.name.trim(), version: dialog.page.request.version, files: dialog.page.files.map((file) => file.id) }
    setDialog({ ...dialog, busy: true, problem: null })
    answerApproval(api, dialog.page.request.id, body, keyFor(body))
      .then(() => {
        writeKey.current = null
        setDialog(null)
        onDone(decision)
      })
      .catch((error: unknown) => {
        const key = !isApiError(error)
          ? 'problem.internal'
          : error.kind === 'invalid' && error.issues.some((issue) => /typedName/.test(issuePath(issue)))
            ? 'reconfirm.problem.name'
            : error.kind === 'conflict'
              ? 'reconfirm.problem.changed'
              : error.kind === 'forbidden'
                ? 'problem.forbidden'
                : askRefusal(error).key
        setDialog((current) => (current ? { ...current, busy: false, problem: key } : current))
      })
  }
  return {
    open: requestId ? () => void open(requestId) : null,
    askedFiles: dialog?.page ? dialog.page.files.filter((file) => drawableAsked(file.contentType)).map((file) => file.id) : [],
    model: (frame) =>
      dialog
        ? {
            state: dialog.state,
            head: frame.head,
            lines: frame.lines,
            asked: dialog.page ? { question: dialog.page.request.question, files: dialog.page.files.filter((file) => drawableAsked(file.contentType)).map((file) => ({ id: file.id, name: file.originalName })) } : null,
            sheets: frame.sheets,
            step: dialog.step,
            words: dialog.words,
            name: dialog.name,
            held: designHeld(dialog.page, facts),
            problem: dialog.problem,
            busy: dialog.busy,
          }
        : null,
    actions: {
      onWords: (words) => setDialog((current) => (current ? { ...current, words, problem: current.problem === 'designWindow.problem.what' ? null : current.problem } : current)),
      onName: (name) => setDialog((current) => (current ? { ...current, name, problem: current.problem === 'designWindow.problem.name' || current.problem === 'reconfirm.problem.name' ? null : current.problem } : current)),
      onChange: () => answer('REFUSED'),
      onYes: () => answer('APPROVED'),
      onClose: () => setDialog((current) => (current?.busy ? current : null)),
      onRetry: () => {
        if (dialog) void open(dialog.requestId)
      },
    },
  }
}
