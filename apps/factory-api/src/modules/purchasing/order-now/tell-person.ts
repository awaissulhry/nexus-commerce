import type { BothWords, DomainError } from '@nexus/factory-domain/core/errors'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { SystemSays } from '@nexus/factory-domain/threads/system-says'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import type { CommandTools } from '../../../core/command'
import { ensureThread, mentionProblems, writeMessage } from '../../../platform/threads/threads'
import { peopleWhoMay } from './who'

/** Why it could not be done, in both languages (an error that has only English: that). */
export const wordsOf = (error: DomainError): BothWords => error.words ?? { en: error.message, it: error.message }

/** How many colleagues a note names when its person can not act on it. */
const COLLEAGUES = 5

/**
 * What the worker could not do for a person is said where they look: an internal note on the record's conversation, in the company's language, that
 * names them; their notice and their Today say it in their own (`says`). A
 * person who may not do it any more (closed, or without the right since) is not the one to read it: the note names the colleagues of the
 * place who may, because a note that names nobody is read by nobody. Inside a system command.
 */
export async function noteForPerson(
  tools: CommandTools,
  note: { readonly record: { readonly type: string; readonly id: string }; readonly place: { readonly companyId: string; readonly siteId: string; readonly partyId: string }; readonly permission: Permission; readonly personId: string; readonly words: BothWords; readonly says: SystemSays['key'] },
): Promise<void> {
  const { thread } = await ensureThread(tools, note.record, null)
  const company = await tools.tx.company.findUnique({ where: { id: note.place.companyId }, select: { locale: true } })
  const party = await tools.tx.party.findUnique({ where: { id: note.place.partyId }, select: { legalName: true, tradeName: true } })
  const may = tools.context.audience === 'platform' ? [] : await peopleWhoMay(tools.tx, { tenantId: tools.context.tenantId, permission: note.permission, place: note.place, except: null, now: tools.now })
  const wanted = may.some((person) => person.id === note.personId) ? [note.personId] : may.slice(0, COLLEAGUES).map((person) => person.id)
  const mentions: string[] = []
  for (const id of wanted) if ((await mentionProblems(tools.tx, tools.context, thread, [id], tools.now)).length === 0) mentions.push(id)
  await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: cleanBody(company?.locale === 'en' ? note.words.en : note.words.it), mentions, says: { key: note.says, supplier: party ? (party.tradeName ?? party.legalName) : '' } })
}
