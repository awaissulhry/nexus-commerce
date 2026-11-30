import { sameTarget, type ChatTarget } from './model'

/**
 * owr-s1-4 step 4.1 (prototype app.js `chatBack` :102, `chatOpen`, `chatInfo`, `chatWho`, `chatFindOpen`) — the panel's ONE state:
 * closed · the list · one chat · its info · a person · find in the chat. The back order is the prototype's: a person goes back where it
 * came from, info and find go back to the chat, a chat to the list. Picking a chat leaves find. Pure: a reducer, no React.
 */
export type ChatView =
  | { readonly kind: 'closed' }
  | { readonly kind: 'list' }
  | { readonly kind: 'chat'; readonly chat: ChatTarget }
  | { readonly kind: 'info'; readonly chat: ChatTarget }
  | { readonly kind: 'find'; readonly chat: ChatTarget }
  | { readonly kind: 'person'; readonly person: string; readonly from: Exclude<ChatView, { readonly kind: 'closed' } | { readonly kind: 'person' }> }

export type ChatAction =
  | { readonly type: 'open' } // the top bar's Chat with no record: the list
  | { readonly type: 'openAt'; readonly chat: ChatTarget } // the band's Chat, an arrival, the top bar on a record page, a row, a profile's chat
  | { readonly type: 'close' }
  | { readonly type: 'info' }
  | { readonly type: 'find' }
  | { readonly type: 'person'; readonly person: string }
  | { readonly type: 'back' }
  | { readonly type: 'relabel'; readonly chat: ChatTarget } // the same chat, better words (the list read its title)

export const CLOSED: ChatView = { kind: 'closed' }

/** The chat a view is about (null: closed, the list, or a person opened from the list). */
export function chatOfView(view: ChatView): ChatTarget | null {
  if (view.kind === 'chat' || view.kind === 'info' || view.kind === 'find') return view.chat
  if (view.kind === 'person') return chatOfView(view.from)
  return null
}

export const isOpenView = (view: ChatView): boolean => view.kind !== 'closed'

export function chatReducer(view: ChatView, action: ChatAction): ChatView {
  switch (action.type) {
    case 'open':
      return { kind: 'list' }
    case 'openAt':
      return { kind: 'chat', chat: action.chat }
    case 'close':
      return CLOSED
    case 'info':
      return view.kind === 'chat' || view.kind === 'find' ? { kind: 'info', chat: view.chat } : view
    case 'find':
      return view.kind === 'chat' || view.kind === 'info' ? { kind: 'find', chat: view.chat } : view
    case 'person':
      return view.kind === 'closed' ? view : { kind: 'person', person: action.person, from: view.kind === 'person' ? view.from : view }
    case 'back':
      if (view.kind === 'person') return view.from
      if (view.kind === 'info' || view.kind === 'find') return { kind: 'chat', chat: view.chat }
      if (view.kind === 'chat') return { kind: 'list' }
      return view
    case 'relabel': {
      const shown = chatOfView(view)
      if (!shown || !sameTarget(shown, action.chat) || shown.label === action.chat.label) return view
      if (view.kind === 'chat' || view.kind === 'info' || view.kind === 'find') return { ...view, chat: action.chat }
      return view
    }
    default:
      return view
  }
}
