import { createContext } from 'react'
import type { SenderTone } from './tones'

/**
 * owr-s1-21 (r5-left L5, look r17 r21 r30; "one person, one colour" — the S1 lead's call, 2026-12-01): a thread's list draws each sender
 * in the colour `tonesFor` gives inside that list (tw- fx2, walk G-7: a second person on the same tone moves to the next free one), so
 * Bianca may be green in a chat's bubbles while her plain key colour (`faceTone`'s hash) is blue. The chat panel keeps the colours its
 * shown chat's list drew, by FACE key, and hands them to the faces of THAT chat's info and of a profile opened from it: the faces take
 * the bubbles' colour. The bubbles' colours stay as they are. Outside the panel nobody listens: a face keeps its key colour there.
 */

/** Where a list (the office Feed, the portal's PartnerColumn) tells the colours it drew, by face key (`u:<userId>` …). */
export type ListTonesSink = (tones: ReadonlyMap<string, SenderTone>) => void
export const ListTonesSinkContext = createContext<ListTonesSink | null>(null)

/** The colours the shown chat's list drew, by face key; null: none known (a face then takes its key colour). */
export const ChatTonesContext = createContext<ReadonlyMap<string, SenderTone> | null>(null)

/**
 * owr-s1-4: a writer's profile key (a Face.key, S1-contract § 1: `u:<userId>`) from the card's sender key (card/model.ts senderKeyOf);
 * none for the system, a hidden writer or a name-only sender.
 * owr-s1-6 (aligned with the server's face keys, th/chat/faces + the person route): only an office person's `USER:<id>` is a user id.
 * A `PARTY:<id>` carries a party CONTACT's id (a mail sender; privacy erasure reads `authorKind PARTY, authorId = contact.id`), never a
 * user: the server keys that writer `c:<hash>` (no account, no profile: the person route answers 404), so it opens no profile. A portal
 * post carries no author id (`PARTY~<name>`): its poster's `u:<id>` is the server's alone — no door until the thread read names it.
 * (owr-s1-21: moved here from RecordThread.tsx, which re-exports it, so the list can key its colours by face without a cycle.)
 */
export function faceKeyOf(senderKey: string | null | undefined): string | null {
  const id = senderKey ? /^USER:(.+)$/.exec(senderKey)?.[1] : undefined
  return id ? `u:${id}` : null
}

/**
 * A list's colours by FACE key: each message's writer — the server's profile key (`authorFaceKey`) first, else the sender key's
 * (`faceKeyOf`) — in the colour the list gave its sender key. A writer with no face key (the system, a hidden one) is left out.
 */
export function faceTonesOf(
  messages: ReadonlyArray<{ readonly senderKey?: string | null | undefined; readonly authorFaceKey?: string | null | undefined }>,
  tones: ReadonlyMap<string, SenderTone>,
): ReadonlyMap<string, SenderTone> {
  const out = new Map<string, SenderTone>()
  for (const message of messages) {
    if (!message.senderKey) continue
    const tone = tones.get(message.senderKey)
    const face = message.authorFaceKey ?? faceKeyOf(message.senderKey)
    if (tone && face && !out.has(face)) out.set(face, tone)
  }
  return out
}
