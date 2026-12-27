/** What `?reconnect=<account>` does on the Channels page: open that account's sign-in, or say why there is nothing to do. */
import type { AccountRow, CatalogueChannel } from './channels-data'

export type ReconnectPlan =
  | { start: { key: string; region?: string | null }; notice?: undefined }
  | { start?: undefined; notice: { tone: 'info'; title: string; text?: string } }

export function reconnectPlan(accounts: readonly AccountRow[], catalogue: readonly CatalogueChannel[], accountId: string): ReconnectPlan {
  const account = accounts.find((a) => a.id === accountId)
  if (!account) return { notice: { tone: 'info', title: 'This account is not in this business any more.' } }
  if (account.authStatus === 'connected') return { notice: { tone: 'info', title: `${account.label} works again.`, text: 'Nobody has to sign in.' } }
  const channel = catalogue.find((c) => c.channelType === account.channel && c.available)
  if (!channel) return { notice: { tone: 'info', title: `${account.label} cannot be signed in from here.`, text: 'Its channel is not set up on this server.' } }
  return { start: { key: channel.key, region: account.region } }
}
