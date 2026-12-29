'use client'

import { useMemo, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { chatPanelApiOf } from '../../../lib/chat-panel/api'
import { deleteRefusalKey, deleteScopeOf, doneKeyOf, DONE_WORDS_MS, excerptOf, MessageDeleteWindow, WhatItSaidWindow, type DeleteFor } from '../../../lib/chat-panel/delete'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
import { officeDeleteRight, senderKeyOf } from '../../../lib/record-thread/card/model'
import { timeOf } from '../../../lib/record-thread/parts/time'
import { senderTone, tonesFor } from '../../../lib/record-thread/parts/tones'
import { downloadLink } from '../../../record-panels/api'
import type { ThreadMediaPort } from '../../../lib/record-thread/card/use-thumbnails'
import { chatThumbnails } from './api'
import type { RecordThreadBase } from './use-record-thread'
import { readsLists } from '../../../lib/i18n/program-lists'

readsLists('chat-panel')

/**
 * owr-s1-5 step 5.4 (S1-contract § 3; D1 a) — the office's delete of a message: the bin / "Delete…" opens "Delete this message?" (only the
 * owner: `threads.erased.read`, any message, for me or for everyone) → `POST /chat/messages/:id/delete` → the thread reads again and says
 * "Deleted for everyone." / "Deleted for you." (and "The email was sent already." when a mail went); the owner's "What it said" opens the
 * old text. Returns the actions for the thread and the windows to draw beside it.
 */
export function useMessageDelete(api: ApiClient, base: Pick<RecordThreadBase, 'server' | 'held' | 'notify' | 'loadThread'>, me: string): { onDelete: (messageId: string) => void; onWhatItSaid: (messageId: string) => void; dialog: ReactNode } {
  const locale = useLocale()
  const port = useMemo(() => chatPanelApiOf(api, 'office'), [api])
  const [deleting, setDeleting] = useState<string | null>(null)
  const [reading, setReading] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const right = officeDeleteRight(base.held)
  const words = useMemo(() => createTranslator(locale, messagesFor(locale, ['chat-panel'])['chat-panel'] ?? {}), [locale])
  const message = deleting ? (base.server.messages.find((one) => one.id === deleting) ?? null) : null
  const read = reading ? (base.server.messages.find((one) => one.id === reading) ?? null) : null
  const mine = message ? message.author.id === me : false
  // Whoever put a mail of the customer in by hand takes it away again.
  const scope = deleteScopeOf(right, mine || message?.broughtBy?.id === me)
  // owr-s1-10 (look r28): the card's face in the writer's colour — the bubble's (one colour per person inside this thread, tw- fx2 G-7).
  const tones = useMemo(() => tonesFor(base.server.messages.map((one) => senderKeyOf(one.author, one.authorHidden))), [base.server.messages])
  const senderKey = message ? senderKeyOf(message.author, message.authorHidden) : undefined
  const tone = senderKey ? (tones.get(senderKey) ?? senderTone(senderKey)) : senderTone(undefined)

  const run = async (forWhom: DeleteFor) => {
    if (!message) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await port.deleteMessage(message.id, forWhom)
      setDeleting(null)
      const done = { ns: 'record-thread-card', key: answer.mailed ? 'del.mailed' : doneKeyOf(forWhom), tone: answer.mailed ? ('info' as const) : ('success' as const) }
      base.notify(done)
      // owr-s1-14 (look r29; prototype ui.js:304 `toast`: gone after 2600 ms): the done words leave by themselves (never a newer notice).
      setTimeout(() => base.notify((now) => (now === done ? null : now)), DONE_WORDS_MS)
      void base.loadThread()
    } catch (error) {
      setProblem(words(deleteRefusalKey(error)))
    } finally {
      setBusy(false)
    }
  }

  const dialog = (
    <>
      <MessageDeleteWindow
        open={message !== null}
        door="office"
        card={message ? { who: message.authorHidden ? null : message.author.name, you: mine, time: timeOf(message.at, locale), words: excerptOf({ body: message.body, files: message.attachments }), tone } : null}
        scope={scope}
        busy={busy}
        problem={problem}
        onCancel={() => {
          setDeleting(null)
          setProblem(null)
        }}
        onDelete={(forWhom) => void run(forWhom)}
      />
      <WhatItSaidWindow open={Boolean(read?.deletedText)} byName={read?.deleted?.byName ?? null} time={read?.deleted ? timeOf(read.deleted.at, locale) : ''} text={read?.deletedText ?? ''} onClose={() => setReading(null)} />
    </>
  )
  return { onDelete: setDeleting, onWhatItSaid: setReading, dialog }
}

/** owr-s1-5 (5.2, 5.3): the office thread's media port — the chat's photo previews and a file's download link (a voice note's player). */
export function officeMediaPort(api: ApiClient): ThreadMediaPort {
  return {
    thumbnails: async (fileIds) => (await chatThumbnails(api, fileIds)).items,
    link: async (fileId) => (await downloadLink(api, fileId)).download.url,
  }
}
