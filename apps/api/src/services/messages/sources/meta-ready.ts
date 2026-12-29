/**
 * Messages › Settings — is an Instagram or Messenger account of this business connected, and may its switch "Answers go out" be put On?
 * READ ONLY, our own database only. What Meta tells to no program (whether it has checked the app) stands in the row of the account
 * (source-health.ts), not here: the first answer shows it.
 */
import { META_NAME, META_SETTINGS, mayRead, META_CHAT_RIGHTS, signInEnded, type MetaPlatform } from '../meta-window.js'
import { metaChatAccounts } from './meta-accounts.js'

export interface MetaReady { /** Is an account of this kind connected? Without one its line is not shown. */ there: boolean; /** Why its switch cannot be put On yet; null = it can. */ held: string | null; /** The names of the accounts. */ accounts: string[] }

export async function metaReady(way: MetaPlatform): Promise<MetaReady> {
  const accounts = (await metaChatAccounts()).filter((account) => account.platform === way)
  if (!accounts.length) return { there: false, held: `No ${way === 'INSTAGRAM' ? 'Instagram account' : 'Facebook Page'} is chosen in ${META_SETTINGS}.`, accounts: [] }
  const problem = (account: (typeof accounts)[number]): string | null =>
    signInEnded(account.authStatus) ? `The sign-in at Meta ended. Put a new key in ${META_SETTINGS} first.`
      : !mayRead(way, account.granted) ? `Meta did not give Nexus the right to ${META_NAME[way]} chats yet (“${META_CHAT_RIGHTS[way][0]}”).`
        : !account.pageId ? `Choose the Facebook Page of this account too, in ${META_SETTINGS}: Meta takes the answers only through it.` : null
  const problems = accounts.map(problem)
  return { there: true, held: problems.every(Boolean) ? problems[0] : null, accounts: accounts.map((account) => account.label) }
}
