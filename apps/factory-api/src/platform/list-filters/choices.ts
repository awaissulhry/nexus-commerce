import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { mayFilter } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { mayRead, type Choices } from './source'
import { filterSourceOf } from './sources'

/** The choices of one field: the list's own door and right (401, 403), the field's own right (403), a field without read choices (404). */
export async function readFilterChoices(caller: CommandCaller, list: string, field: string, query: { readonly q?: string | undefined; readonly picked: readonly string[]; readonly party?: string | undefined; readonly limit: number }): Promise<Choices> {
  const source = filterSourceOf(list)
  const read = source && Object.hasOwn(source.choices, field) ? source.choices[field] : undefined
  const described = source?.spec.fields.find((entry) => entry.key === field)
  if (!source || !read || described?.kind !== 'choice') throw new NotFoundError('This list has no such filter.')
  const context = source.door(caller)
  const actor = actorOf(context)
  if (!mayRead(source, actor) || !mayFilter(described, (permission) => holds(actor, permission))) throw new ForbiddenError()
  const picked = described.codes ? query.picked : query.picked.filter(isUuid)
  return caller.withClient((db) => read({ db, actor, party: query.party, companyId: context.companyId }, { q: query.q || undefined, picked, take: query.limit }))
}
