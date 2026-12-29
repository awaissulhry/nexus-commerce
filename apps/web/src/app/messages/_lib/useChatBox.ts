'use client'

/**
 * Messages — what stands in the write box of each chat. The words are kept by themselves: one second after the last key, on
 * the way to another chat, and when the page closes. Coming back shows them at once. Two people on one draft: the newer
 * words of the other person never replace words that are being typed here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComposerDraft, SendRequest, ThreadDetail } from '@nexus/shared/messages'
import { commandKeyFor } from '@/lib/command-key'
import { paths, send, upload, type Answer } from './api'
import { EMPTY_BOX, type Box } from './composerModel'
import type { SizeStepId } from '@nexus/shared/size-steps'
import { adoptDraft, fromDraft, TRY_AGAIN, unsaved, wordsOf, type BoxState } from './draftModel'

const SAVE_AFTER = 1_000
/** A try that can never work is not made again: this text or this chat is refused, or somebody else has the draft. */
const NO_USE = ['BAD_INPUT', 'NOT_FOUND', 'VERSION']
/** About a quarter of an hour; the next key or the way to another chat tries once more. */
const MOST_TRIES = 30

export interface Sent { messageId: string; undoUntil: string | null; status: 'QUEUED' | 'DRY_RUN' | 'DRAFT' }
export interface ChatBox {
  state: BoxState | null
  set: (box: Box, more?: Partial<Pick<BoxState, 'prepared' | 'templateId' | 'step'>>) => void
  /** Sends (or notes as copied) what stands in the box; the box is empty when the server took it. */
  submit: (extra: Pick<SendRequest, 'action' | 'change' | 'copied'>, seenMessageId: string | null, words?: Box) => Promise<Answer<Sent>>
  /** Ready words (a step of the size card) for a person to read: shown, not kept as a draft until somebody changes them. */
  suggest: (box: Box, prepared: string | null, step?: SizeStepId | null) => void
  /** Adds a file to the draft of this chat (the draft is made when there is none, with the step its words belong to), or takes one off. */
  attach: (file: File, step?: SizeStepId | null) => Promise<Answer<{ draftId: string }>>
  detach: (fileId: string) => Promise<Answer<{ draftId: string | null }>>
  /** Undo gave the message back: it is the draft again. */
  restore: (id: string, box: Box, messageId: string, step?: SizeStepId | null) => void
  busy: boolean
}

export function useChatBox(id: string | null, detail: ThreadDetail | null, canSend: boolean, onVersion: () => void): ChatBox {
  const [states, setStates] = useState<ReadonlyMap<string, BoxState>>(new Map())
  const [busy, setBusy] = useState(false)
  const live = useRef(new Map<string, BoxState>())
  const timers = useRef(new Map<string, number>())
  const saving = useRef(new Map<string, Promise<void>>())
  const tries = useRef(new Map<string, number>())
  const rights = useRef({ canSend, onVersion })
  useEffect(() => { rights.current = { canSend, onVersion } })

  const write = useCallback((which: string, state: BoxState) => { live.current.set(which, state); setStates(new Map(live.current)) }, [])

  /** The save itself, for its own next try. */
  const nextTry = useRef<(which: string) => Promise<void>>(async () => undefined)
  const save = useCallback(async (which: string, keepalive = false): Promise<void> => {
    window.clearTimeout(timers.current.get(which))
    timers.current.delete(which)
    await saving.current.get(which)
    const state = live.current.get(which)
    if (!state || !rights.current.canSend) return
    if (!unsaved(state)) { if (state.saveProblem) write(which, { ...state, saveProblem: null }); return }
    const words = wordsOf(state.box)
    const { step } = state
    const run = async () => {
      const answer = await send<{ messageId: string | null; updatedAt: string | null }>('PUT', paths.draft(which), { text: state.box.text, textEn: state.box.textEn || null, language: state.language, step, draftId: state.draftId ?? undefined, updatedAt: state.updatedAt ?? undefined }, { keepalive })
      const now = live.current.get(which)
      if (!now) return
      if (answer.data) { tries.current.delete(which); write(which, { ...now, draftId: answer.data.messageId, updatedAt: answer.data.updatedAt, saved: words, savedStep: step, action: null, savedAt: Date.now(), saveProblem: null }) }
      else if (answer.code === 'VERSION') {
        // Somebody sent, deleted or changed this draft: the words here stay and become a draft of their own.
        write(which, { ...now, draftId: null, updatedAt: null, saveProblem: 'Somebody else changed this draft. Your words stay here.' })
        rights.current.onVersion()
      } else {
        const done = tries.current.get(which) ?? 0
        const again = !NO_USE.includes(answer.code ?? '') && done < MOST_TRIES
        write(which, { ...now, saveProblem: `Not kept yet: ${answer.error}${again ? ' Nexus tries it again by itself. Keep this page open.' : ''}` })
        if (!again) return
        tries.current.set(which, done + 1)
        // A key pressed meanwhile has its own timer already.
        if (!timers.current.has(which)) timers.current.set(which, window.setTimeout(() => void nextTry.current(which), TRY_AGAIN[Math.min(done, TRY_AGAIN.length - 1)] * 1_000))
      }
    }
    const work = run().finally(() => { saving.current.delete(which) })
    saving.current.set(which, work)
    await work
  }, [write])

  useEffect(() => { nextTry.current = save }, [save])

  const draft: ComposerDraft | null = detail?.composer.draft ?? null
  const language = detail?.composer.language ?? 'und'
  const readId = detail?.thread.id ?? null
  useEffect(() => {
    if (!readId) return
    const before = live.current.get(readId)
    const next = adoptDraft(before, draft, language, Date.now())
    if (next !== before) write(readId, next)
  }, [readId, draft, language, write])

  // Another chat opens: the words of this one are kept at once.
  useEffect(() => () => { if (id) void save(id) }, [id, save])
  useEffect(() => {
    const onHide = () => { for (const which of live.current.keys()) void save(which, true) }
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [save])

  const set = useCallback((box: Box, more: Partial<Pick<BoxState, 'prepared' | 'templateId' | 'step'>> = {}) => {
    if (!id) return
    const state = live.current.get(id)
    if (!state) return
    write(id, { ...state, box, problem: null, ...more })
    window.clearTimeout(timers.current.get(id))
    timers.current.set(id, window.setTimeout(() => void save(id), SAVE_AFTER))
  }, [id, save, write])

  const submit = useCallback<ChatBox['submit']>(async (extra, seenMessageId, words) => {
    const which = id ?? ''
    window.clearTimeout(timers.current.get(which))
    timers.current.delete(which)
    setBusy(true)
    try {
      await saving.current.get(which)
      const state = live.current.get(which)
      const box = words ?? state?.box ?? EMPTY_BOX
      const answer = await send<Sent>('POST', paths.sendTo(which), {
        text: box.text, textEn: box.textEn.trim() || null, language: state?.language ?? 'und', seenMessageId, action: extra.action ?? null, change: extra.change ?? null, copied: extra.copied ?? false,
        // Words of another message (a refused one, copied again) are not this box's draft.
        ...(words ? {} : { draftId: state?.draftId ?? null, templateId: state?.templateId ?? null }),
      }, { key: commandKeyFor(`message-send:${which}`) })
      if (answer.data) { if (!words && state) write(which, { ...fromDraft(null, state.language), savedAt: Date.now() }) }
      else if (state) write(which, { ...(live.current.get(which) ?? state), problem: answer.error })
      return answer
    } finally { setBusy(false) }
  }, [id, write])

  const restore = useCallback((which: string, box: Box, messageId: string, step: SizeStepId | null = null) => {
    write(which, { ...(live.current.get(which) ?? fromDraft(null, 'und')), box, draftId: messageId, updatedAt: null, saved: wordsOf(box), step, savedStep: null, savedAt: Date.now(), problem: null })
    // The undone message is the draft again: its step is kept with it.
    if (step) { window.clearTimeout(timers.current.get(which)); timers.current.set(which, window.setTimeout(() => void save(which), SAVE_AFTER)) }
  }, [save, write])

  const suggest = useCallback((box: Box, prepared: string | null, step: SizeStepId | null = null) => {
    const state = id ? live.current.get(id) : null
    // A draft is kept already: it follows, else a reload would bring the words of the step before.
    if (state?.draftId) { set(box, { prepared, templateId: null, step }); return }
    // `saved` = these words: nothing is written to the server for a chat somebody only looks at.
    if (id && state) write(id, { ...state, box, saved: wordsOf(box), prepared, templateId: null, problem: null })
  }, [id, set, write])

  const onDraft = useCallback((which: string, draftId: string | null) => {
    const now = live.current.get(which)
    if (now && now.draftId !== draftId) write(which, { ...now, draftId, updatedAt: null, savedAt: Date.now() })
  }, [write])
  const attach = useCallback<ChatBox['attach']>(async (file, step) => {
    const which = id ?? ''
    // The words first: file and words must stand on one draft.
    const before = live.current.get(which)
    if (before && !before.draftId && wordsOf(before.box) === before.saved && before.box.text.trim()) write(which, { ...before, saved: '', step: step ?? before.step })
    await save(which)
    const answer = await upload<{ draftId: string }>(paths.addFile(which, live.current.get(which)?.draftId ?? null), file)
    if (answer.data) onDraft(which, answer.data.draftId)
    return answer
  }, [id, save, write, onDraft])
  const detach = useCallback<ChatBox['detach']>(async (fileId) => {
    const which = id ?? ''
    const answer = await send<{ draftId: string | null }>('DELETE', paths.file(fileId))
    if (answer.data) onDraft(which, answer.data.draftId)
    return answer
  }, [id, onDraft])

  const state = id ? states.get(id) ?? null : null
  return useMemo(() => ({ state, set, suggest, attach, detach, submit, restore, busy }), [state, set, suggest, attach, detach, submit, restore, busy])
}
