'use client'

import { useCallback, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useUndo } from '../../../lib/undo/use-undo'
import { nextDesignOf, type DesignShown } from '../../_shared/design-look/next-design'
import { designerContactApiOf } from '../../../lib/designer-contact/api'
import { officeOrderPictureUpload } from '../../../lib/record-picture/upload-ports'
import { askApproval, type AskBody } from '../../../record-panels/approvals/api'
import { postFloorNote } from '../../_shared/record-thread/api'
import { answerAsk } from './api'
import { designProblemOf, type DeskWork } from './work'

/** What stands on a card: the design dropped on it, the word to the office, and how its send goes. */
export interface CardDraft {
  readonly file: File | null
  readonly words: string
  readonly busy: boolean
  /** Why it did not go, or why the file is no design. */
  readonly problem: string | null
}
export const EMPTY_DRAFT: CardDraft = Object.freeze({ file: null, words: '', busy: false, problem: null })

/** The floor's ask being answered: the words, a file with them, a write running, a refusal. */
export interface FloorAnswer {
  readonly callId: string
  readonly words: string
  readonly file: File | null
  readonly busy: boolean
  readonly failed: string | null
}

/** The page's words the acts say. */
export interface DeskSendWords {
  readonly gone: (name: string) => string
  readonly takenBack: string
  readonly badFile: (why: 'type' | 'big' | 'empty') => string
  readonly floorFile: (name: string) => string
  readonly name: (card: DeskWork) => string
}

/**
 * The acts of a card. A design stands on the card until Send: nothing is on the server before. Send = the file onto the order (its files), then the ONE
 * ask of a design (POST /approvals-out), which for a designer gives it to the office; "Undo" takes it back there and puts file and words on the card again.
 * A reader whose design goes to the customer looks first (`onLook`): the same file, the office's window.
 * The floor's answer with a file: the file onto the order, a note for that basket with it, then the ask is answered; each step under its own key, so a
 * press after a lost answer does none twice.
 */
export function useDeskSend(input: {
  readonly api: ApiClient
  readonly words: DeskSendWords
  /** The ask's body of this card with this file (the order page's ONE rule, its question in the customer's language). */
  readonly bodyOf: (card: DeskWork, fileId: string) => Promise<AskBody>
  readonly onLook: (card: DeskWork, design: Pick<DesignShown, 'fileIds' | 'saidNoAt'>) => void
  /** Why nothing opens: the order has no design yet. */
  readonly noDesign: string
  readonly refused: (error: unknown) => { readonly words: string; readonly reread: boolean }
  readonly reload: () => void
}) {
  const { api, words, bodyOf, onLook, noDesign, refused, reload } = input
  const { doneWithUndo } = useUndo()
  const [drafts, setDrafts] = useState<Readonly<Record<string, CardDraft>>>({})
  // A design that is on the server already (its ask did not go): the same file is not sent up twice.
  const up = useRef(new Map<File, string>())
  const put = useCallback((key: string, next: Partial<CardDraft>) => setDrafts((now) => ({ ...now, [key]: { ...(now[key] ?? EMPTY_DRAFT), ...next } })), [])

  const drop = (key: string, file: File | null) => {
    const why = file ? designProblemOf(file) : null
    put(key, why ? { problem: words.badFile(why) } : { file, problem: null })
  }
  const say = (key: string, text: string) => put(key, { words: text })

  const uploaded = async (record: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string; readonly companyId: string | null }, file: File): Promise<string> => {
    const there = up.current.get(file)
    if (there) return there
    const { fileId } = await officeOrderPictureUpload(api, { record: record.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', orderId: record.id, companyId: record.companyId, partyId: null, share: false })(file)
    up.current.set(file, fileId)
    return fileId
  }

  const send = async (card: DeskWork) => {
    const draft = drafts[card.key] ?? EMPTY_DRAFT
    if (draft.busy) return
    // Without a new file the office looks at what the designer handed over last, else at the picture the order has (the order page's ONE rule).
    if (!draft.file) {
      if (card.toOffice) return
      put(card.key, { busy: true, problem: null })
      try {
        const { next } = await nextDesignOf(api, { type: card.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', id: card.id }, card.send ? { fileIds: [card.send.pictureFileId], language: card.language } : null)
        put(card.key, { busy: false, problem: next ? null : noDesign })
        if (next) onLook(card, next)
      } catch (error) {
        put(card.key, { busy: false, problem: refused(error).words })
      }
      return
    }
    const { file } = draft
    put(card.key, { busy: true, problem: null })
    try {
      const fileId = await uploaded(card, file)
      if (!card.toOffice) {
        put(card.key, { busy: false })
        return onLook(card, { fileIds: [fileId] })
      }
      const note = draft.words.trim()
      const answer = await askApproval(api, { ...(await bodyOf(card, fileId)), ...(note ? { officeNote: note } : {}) })
      const waits = answer.withOffice
      setDrafts(({ [card.key]: _gone, ...rest }) => rest)
      reload()
      if (waits?.passId)
        doneWithUndo({
          message: words.gone(words.name(card)),
          undone: words.takenBack,
          undo: async (key) => {
            await designerContactApiOf(api).takeBack({ id: waits.passId!, version: waits.version ?? 1 }, key)
            put(card.key, { file, words: draft.words, busy: false, problem: null })
          },
          onAnswer: reload,
        })
    } catch (error) {
      const said = refused(error)
      put(card.key, { busy: false, problem: said.words })
      if (said.reread) reload()
    }
  }

  // ---- the floor's ask, answered with words, a file, or both ----
  const [answer, setAnswer] = useState<FloorAnswer | null>(null)
  const keys = useRef<{ readonly note: string; readonly solve: string } | null>(null)
  const openAnswer = (callId: string) => {
    keys.current = { note: newIdempotencyKey(), solve: newIdempotencyKey() }
    setAnswer({ callId, words: '', file: null, busy: false, failed: null })
  }
  const sendAnswer = async (row: { readonly orderId: string | null; readonly companyId?: string | null | undefined; readonly workOrderId?: string | null | undefined; readonly basketId?: string | null | undefined }) => {
    if (!answer || answer.busy || !keys.current) return
    const { callId, file } = answer
    const text = answer.words.trim()
    setAnswer({ ...answer, busy: true, failed: null })
    try {
      const line = text || (file ? words.floorFile(file.name) : '')
      if (file && row.orderId) {
        const fileId = await uploaded({ kind: 'ORDER', id: row.orderId, companyId: row.companyId ?? null }, file)
        await postFloorNote(api, row.orderId, { body: line, ...(row.workOrderId ? { workOrderId: row.workOrderId } : {}), ...(row.workOrderId && row.basketId ? { basketId: row.basketId } : {}), attachments: [fileId] }, keys.current.note)
      }
      await answerAsk(api, callId, line, keys.current.solve)
      setAnswer(null)
      reload()
    } catch (error) {
      setAnswer((now) => (now ? { ...now, busy: false, failed: refused(error).words } : now))
    }
  }

  return {
    drafts,
    drop,
    say,
    send,
    answer,
    openAnswer,
    changeAnswer: (next: Partial<Pick<FloorAnswer, 'words' | 'file'>>) => setAnswer((now) => (now ? { ...now, ...next, failed: next.file && designProblemOf(next.file) ? words.badFile(designProblemOf(next.file)!) : null, ...(next.file && designProblemOf(next.file) ? { file: now.file } : {}) } : now)),
    closeAnswer: () => setAnswer((now) => (now?.busy ? now : null)),
    sendAnswer,
  }
}
