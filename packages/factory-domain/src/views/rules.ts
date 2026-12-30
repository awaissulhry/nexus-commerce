import { said, inWords, type Issue } from '../core/errors'

/**
 * Who sees and who keeps a saved view (B-W2a-23; PLT-163; design shell.lists pop:save-view "Name, who sees it (Only
 * me · My team · Role default — role default needs views.manage)"). The factory has no teams (W2b People): "my team" is
 * the holders of a role the person holds (B-W2a-01's decision), so the audiences are
 *
 *   ONLY_ME   its owner only                                                  views.save
 *   ROLE      the holders of one office role (the owner must hold it too)      views.save; views.manage for any role
 *   EVERYONE  everyone who sees the list                                       views.manage
 *   ROLE + roleDefault  that role's default view of the list: the list opens on it for its holders (one per list and
 *             role; the database refuses a second)                            views.manage
 *
 * The owner changes and removes their own views (views.save); views.manage changes and removes the views others shared
 * (never another person's ONLY_ME view: nobody else sees it). Reading needs no permission. Pure.
 */

export const VIEW_AUDIENCES = ['ONLY_ME', 'EVERYONE', 'ROLE'] as const
export type ViewAudience = (typeof VIEW_AUDIENCES)[number]

export interface ViewSharing {
  readonly audience: ViewAudience
  readonly roleId: string | null
  readonly roleDefault: boolean
}

export interface ViewFacts extends ViewSharing {
  readonly ownerId: string
}

/** The person as the view rules see them: their live office roles and what they may do with views. */
export interface ViewReader {
  readonly userId: string
  /** The office roles they hold now, in the order they were given (the first role default wins). */
  readonly roleIds: readonly string[]
  readonly save: boolean
  readonly manage: boolean
}

/** The reader sees the view. */
export function viewSeenBy(view: ViewFacts, reader: ViewReader): boolean {
  if (view.ownerId === reader.userId) return true
  if (view.audience === 'EVERYONE') return true
  return view.audience === 'ROLE' && view.roleId !== null && reader.roleIds.includes(view.roleId)
}

/** Why the reader may not set this sharing, in words (empty: they may). */
export function sharingProblems(sharing: ViewSharing, reader: ViewReader): Issue[] {
  const problems: Issue[] = []
  if (!reader.save && !reader.manage) problems.push({ path: 'body', ...inWords('Saving a view needs the right to save views.', 'Per salvare una vista ti serve quel permesso.') })
  if (sharing.audience === 'ROLE' && !sharing.roleId) problems.push({ path: 'body/roleId', ...inWords('Name the role whose holders see the view.', 'Scegli il ruolo che vede la vista.') })
  if (sharing.audience !== 'ROLE' && sharing.roleId) problems.push({ path: 'body/roleId', ...inWords('Only a view shared with a role names one.', 'Solo una vista condivisa con un ruolo ne ha uno.') })
  if (sharing.roleDefault && sharing.audience !== 'ROLE') problems.push({ path: 'body/roleDefault', ...inWords("A role's default view is shared with that role.", 'La vista predefinita di un ruolo è condivisa con quel ruolo.') })
  if (sharing.audience === 'EVERYONE' && !reader.manage) problems.push({ path: 'body/audience', ...inWords('Sharing a view with everyone who sees the list needs the right to manage shared views.', 'Per condividere una vista con tutti quelli che vedono l’elenco ti serve il permesso di gestire le viste condivise.') })
  if (sharing.roleDefault && !reader.manage) problems.push({ path: 'body/roleDefault', ...inWords("Making a view a role's default needs the right to manage shared views.", 'Per fare di una vista la predefinita di un ruolo ti serve il permesso di gestire le viste condivise.') })
  if (sharing.audience === 'ROLE' && sharing.roleId && !reader.manage && !reader.roleIds.includes(sharing.roleId)) {
    problems.push({ path: 'body/roleId', ...inWords('You can share a view only with a role you hold (with the right to manage shared views, with any role).', 'Puoi condividere una vista solo con un tuo ruolo (con qualsiasi ruolo, se hai il permesso di gestire le viste condivise).') })
  }
  return problems
}

/** Why the reader may not change or remove the view (null: they may). Another person's ONLY_ME view is never seen at all. */
export function changeRefusal(view: ViewFacts, reader: ViewReader): string | null {
  if (view.ownerId === reader.userId) {
    if (view.roleDefault && !reader.manage) return said("This view is a role's default: changing it needs the right to manage shared views.", 'Questa vista è la predefinita di un ruolo: per cambiarla ti serve il permesso di gestire le viste condivise.')
    if (view.audience === 'EVERYONE' && !reader.manage) return said('This view is shared with everyone: changing it needs the right to manage shared views.', 'Questa vista è condivisa con tutti: per cambiarla ti serve il permesso di gestire le viste condivise.')
    return reader.save || reader.manage ? null : said('Changing your views needs the right to save views.', 'Per cambiare le tue viste ti serve il permesso di salvarle.')
  }
  if (view.audience === 'ONLY_ME') return said('This view is not yours.', 'Questa vista non è tua.')
  return reader.manage ? null : said('Only its owner changes this view (or someone who may manage the views others shared).', 'La cambia solo chi l’ha creata (o chi può gestire le viste condivise da altri).')
}

/** The view the list opens on for the reader: the default of the first role they hold that has one, else none. */
export function roleDefaultFor<T extends ViewFacts & { readonly id: string }>(views: readonly T[], reader: ViewReader): T | null {
  for (const roleId of reader.roleIds) {
    const found = views.find((view) => view.roleDefault && view.audience === 'ROLE' && view.roleId === roleId)
    if (found) return found
  }
  return null
}

/** The reader's views of a list in menu order: their own first (by name), then the shared ones (by name). */
export function menuOrder<T extends ViewFacts & { readonly name: string }>(views: readonly T[], reader: ViewReader): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' })
  const seen = views.filter((view) => viewSeenBy(view, reader))
  return [...seen.filter((view) => view.ownerId === reader.userId).sort(byName), ...seen.filter((view) => view.ownerId !== reader.userId).sort(byName)]
}
