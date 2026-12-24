import { Suspense } from 'react'
import { ChatsClient } from './_chats/ChatsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Messages › Chats: "Who waits for me? Answer." The list, the open chat, the order beside it. */
export default function MessagesChatsPage() {
  return <Suspense><ChatsClient /></Suspense>
}
