import type { ChatPanelApi } from './index'

/**
 * owr-s1-4 — the port of a design case (SCR-006-panel; S2's portal order case through pc/view/ChatPanelView): a design case reads
 * nothing, so every route refuses (the slots that would call one are web B's, not built yet). Its own module: no fixture in a live bundle.
 */
const refuse = () => Promise.reject(new Error('design case: no API'))
export const DESIGN_CHAT_API: ChatPanelApi = {
  door: 'office',
  conversations: refuse,
  count: refuse,
  people: refuse,
  pickList: refuse,
  createGroup: refuse,
  updateGroup: refuse,
  deleteGroup: refuse,
  addPerson: refuse,
  removePerson: refuse,
  deleteMessage: refuse,
  search: refuse,
  thumbnails: refuse,
  info: refuse,
  media: refuse,
  person: refuse,
}

