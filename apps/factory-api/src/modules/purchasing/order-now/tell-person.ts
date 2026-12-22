import type { Permission } from '@nexus/factory-domain/core/permissions'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import type { CommandTools } from '../../../core/command'
import { ensureThread, mentionProblems, writeMessage } from '../../../platform/threads/threads'
import { peopleWhoMay } from './who'

/** How many colleagues a note names when its person can not act on it. */
const COLLEAGUES = 5

/**
 * What the worker could not do for a person is said where they look: an internal note on the record's conversation that names them. A
 * person who may not do it any more (closed, or without the right since) is not the one to read it: the note names the colleagues of the
 * place who may, because a note that names nobody is read by nobody. Inside a system command.
 */
export async function noteForPerson(
  tools: CommandTools,
  note: { readonly record: { readonly type: string; readonly id: string }; readonly place: { readonly companyId: string; readonly siteId: string; readonly partyId: string }; readonly permission: Permission; readonly personId: string; readonly words: string },
): Promise<void> {
  const { thread } = await ensureThread(tools, note.record, null)
  const may = tools.context.audience === 'platform' ? [] : await peopleWhoMay(tools.tx, { tenantId: tools.context.tenantId, permission: note.permission, place: note.place, except: null, now: tools.now })
  const wanted = may.some((person) => person.id === note.personId) ? [note.personId] : may.slice(0, COLLEAGUES).map((person) => person.id)
  const mentions: string[] = []
  for (const id of wanted) if ((await mentionProblems(tools.tx, tools.context, thread, [id], tools.now)).length === 0) mentions.push(id)
  await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: cleanBody(note.words), mentions })
}
