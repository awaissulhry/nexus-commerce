/**
 * Channels — the ONE route table of the area: Channels, Activity, Field mapping. The tabs of the band, the page titles and the
 * Cmd+K commands come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px row). Framework-free: Node tests
 * import it. The addresses of the pages that were here before lead in from `channelsMoves.cjs`.
 */
import { ArrowLeftRight, Plug, Shuffle } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export const CHANNELS_ROOT = '/channels'
export type ChannelsPageId = 'channels' | 'activity' | 'mapping'

export const CHANNELS_AREA: AreaDef<ChannelsPageId, 'pages', 'toSolve'> = {
  key: 'channels',
  root: CHANNELS_ROOT,
  title: 'Channels',
  subtitle: 'Is every channel all right, what went in and out, and how our fields become theirs',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'channels', label: 'Channels', path: CHANNELS_ROOT, group: 'pages', icon: Plug, frame: 'sheet', permission: 'pages.syncLogs', live: true, exact: true, count: 'toSolve',
      palette: { label: 'Go to Channels (accounts, problems, sign-in)', keywords: 'sync logs connections accounts sign in reconnect health diagnostics amazon ebay shopify etsy errors problems' },
      morePalette: [{ id: 'connect', label: 'Channels: connect a channel', query: { connect: '1' }, keywords: 'add account oauth sign in amazon ebay shopify etsy google meta' }],
    },
    {
      id: 'activity', label: 'Activity', path: `${CHANNELS_ROOT}/activity`, group: 'pages', icon: ArrowLeftRight, frame: 'sheet', permission: 'pages.syncLogs', live: true,
      palette: { label: 'Go to Channels › Activity (all that went out and came in)', keywords: 'push queue api calls webhooks incoming errors jobs cron live outbound log retry' },
      morePalette: [
        { id: 'jobs', label: 'Activity: jobs', query: { kind: 'job' }, keywords: 'cron scheduled run now sync health' },
        { id: 'errors', label: 'Activity: errors', query: { kind: 'errors' }, keywords: 'failed error groups resolve mute' },
        { id: 'incoming', label: 'Activity: incoming messages', query: { kind: 'incoming' }, keywords: 'webhooks ingress replay notifications' },
      ],
    },
    {
      id: 'mapping', label: 'Field mapping', path: `${CHANNELS_ROOT}/mapping`, group: 'pages', icon: Shuffle, frame: 'sheet', permission: 'pim.manage', live: true,
      subPages: [{ match: '/impact/[id]', label: 'What a rule changes' }],
      palette: { label: 'Go to Channels › Field mapping', keywords: 'push rules value maps sizes scale file mappings template ebay theme order of variations' },
      morePalette: [{ id: 'values', label: 'Field mapping: values and sizes', query: { view: 'values' }, keywords: 'value map colour color size scale rosso rot translate' }],
    },
  ],
}

const TABLE = areaTable(CHANNELS_AREA)
export const channelsHref = TABLE.href
export const channelsCommands = TABLE.commands
export const historyHref = '/settings/history'
