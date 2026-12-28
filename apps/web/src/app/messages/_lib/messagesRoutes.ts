/**
 * Messages — the ONE route table of the area: Chats, Automatic, Templates, Settings. The tabs of the band, the menu panel,
 * the page titles and the Cmd+K commands all come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px
 * row). Framework-free: Node tests import it.
 */
import { Bot, MessageSquare, MessageSquareText, Settings2 } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export const MESSAGES_ROOT = '/messages'
export type MessagesPageId = 'chats' | 'automatic' | 'templates' | 'settings'
export type MessagesCount = 'toAnswer'

export const MESSAGES_AREA: AreaDef<MessagesPageId, 'pages', MessagesCount> = {
  key: 'messages',
  root: MESSAGES_ROOT,
  title: 'Messages',
  subtitle: 'Answer buyers of every channel in one place',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'chats', label: 'Chats', path: MESSAGES_ROOT, group: 'pages', icon: MessageSquare, frame: 'sheet', permission: 'messages.view', live: true, exact: true, count: 'toAnswer', countTone: 'red',
      palette: { label: 'Go to Messages (chats with buyers)', keywords: 'messages chats buyers answer reply messaggi clienti rispondere' },
      morePalette: [
        { id: 'waiting', label: 'Messages: chats that wait for the buyer', query: { view: 'waiting' }, keywords: 'messages waiting attesa' },
        { id: 'drafts', label: 'Messages: drafts that wait for your yes', query: { view: 'drafts' }, keywords: 'messages drafts bozze automatic' },
      ],
    },
    {
      id: 'automatic', label: 'Automatic', path: `${MESSAGES_ROOT}/automatic`, group: 'pages', icon: Bot, frame: 'page', permission: 'messages.view', live: true,
      palette: { label: 'Go to Messages › Automatic', keywords: 'automatic messages size check rules messaggi automatici' },
    },
    {
      id: 'templates', label: 'Templates', path: `${MESSAGES_ROOT}/templates`, group: 'pages', icon: MessageSquareText, frame: 'page', permission: 'messages.view', live: true,
      palette: { label: 'Go to Messages › Templates', keywords: 'saved answers templates modelli risposte' },
    },
    {
      id: 'settings', label: 'Settings', path: `${MESSAGES_ROOT}/settings`, group: 'pages', icon: Settings2, frame: 'page', permission: 'messages.view', live: true,
      palette: { label: 'Go to Messages › Settings', keywords: 'messages settings channels mail forwarding impostazioni' },
    },
  ],
}

const TABLE = areaTable(MESSAGES_AREA)
export const messagesHref = TABLE.href
export const messagesCommands = TABLE.commands
