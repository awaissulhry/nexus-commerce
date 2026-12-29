import type { CardPreview, OrderFile } from '../record-thread/files-view/model'
import type { OrderViewerModel } from '../record-thread/files-view/use-order-file-viewer'
import type { MessageFile, OrderMessage } from './schema'

/**
 * N32 — the message card's pure part (pictures 01, 03–06): what the card says on each door, its files as the ONE list's tiles read them,
 * who chose the picture. No React, no API.
 */

export type MessageDoor = 'office' | 'portal'

/** The tiles drawn before "Show all N files" (each asks its own small picture). */
export const MESSAGE_TILES = 8

/** A message's file as the files list's parts read a file (the small pictures and the ONE viewer): its name, type, size. A name the
 *  reader may not read is never drawn (the server sends no such file here; kept safe). */
export const messageFilesOf = (message: OrderMessage | null | undefined): OrderFile[] =>
  (message?.files ?? []).flatMap((file: MessageFile) =>
    file.originalName === null
      ? []
      : [
          {
            id: file.id,
            name: file.originalName,
            kind: file.contentType.startsWith('image/') ? 'PHOTO' : 'ATTACHMENT',
            category: null,
            contentType: file.contentType,
            sizeBytes: file.sizeBytes,
            versionNo: 1,
            at: file.createdAt,
            from: { type: 'PortalOrderRequest', id: '', label: '' },
            line: null,
            audience: 'CUSTOMER_CAN_SEE',
            bodyData: false,
            alsoOn: [],
            alsoOnOther: 0,
            inThread: null,
            version: file.version,
          } satisfies OrderFile,
        ],
  )

/** The text's paragraphs (an empty line between two): each keeps its own line breaks. */
export const paragraphsOf = (text: string | null): string[] => (text ?? '').split(/\r?\n[ \t]*\r?\n/).map((part) => part.trim()).filter((part) => part !== '')

/** What the card knows beside the message: who reads it, the two sides by name, and its doors. */
export interface MessageFacts {
  readonly door: MessageDoor
  /** The customer's company ("Seed Racing"); null: not known here. */
  readonly customer: string | null
  /** The factory's company ("Seed Factory A"); null: "the factory". */
  readonly factory: string | null
  /** The portal: the person who reads it wrote it ("You · Bianca Brand"). */
  readonly you?: boolean
  /** The office opened this order for the first time: the message is new ("NEW"). */
  readonly isNew?: boolean
  /** The order is marked "not read" again, by this page. */
  readonly unread?: boolean
}

export interface MessageCardModel extends MessageFacts {
  readonly message: OrderMessage
  readonly files: readonly OrderFile[]
  readonly previews: Readonly<Record<string, CardPreview>>
  readonly viewer: OrderViewerModel | null
  /** A file that did not open or download: said under the tiles. */
  readonly problem: boolean
}

export interface MessageCardActions {
  /** Opens the order's chat; absent: the reader has no chat here (no button). */
  readonly onReply?: () => void
  /** "Mark as not read" / "Mark as read"; absent: no mark here (a draft, the office's preview of the portal). */
  readonly onMark?: (unread: boolean) => void
  readonly onOpen?: (fileId: string, opener: HTMLElement | null) => void
  readonly onVisible?: (fileIds: readonly string[]) => void
  readonly onPreviewFailed?: (fileId: string) => void
  readonly onViewerIndex?: (index: number) => void
  readonly onViewerClose?: () => void
  readonly onViewerRetry?: (fileId: string) => void
  readonly onDownload?: (fileId: string) => void
}

/** The card's title (a key of order-message): the office reads "Message from the customer", the portal "Your message"; an order the
 *  factory wrote for the customer, or a draft nobody sent yet, is "The order as it was written". */
export const titleKeyOf = (model: Pick<MessageCardModel, 'door' | 'message'>): 'title.customer' | 'title.yours' | 'title.written' =>
  model.message.sentBy?.side === 'CUSTOMER' ? (model.door === 'portal' ? 'title.yours' : 'title.customer') : 'title.written'

/** The writer's line: "Bianca Brand · Seed Racing" (office), "You · Bianca Brand" (the portal's own), the factory by its company. */
export function fromLineOf(model: Pick<MessageCardModel, 'door' | 'message' | 'customer' | 'factory' | 'you'>, words: { readonly you: string; readonly factory: string }): string | null {
  const by = model.message.sentBy
  if (!by) return null
  if (by.side === 'FACTORY') return model.door === 'portal' ? (model.factory ?? words.factory) : [by.name, model.factory].filter(Boolean).join(' · ')
  if (model.you) return `${words.you} · ${by.name}`
  return [by.name, model.customer].filter((part) => !!part && part !== '').join(' · ')
}

/** To whom: the other side by its company ("Seed Factory A"); null: "the factory" / "the customer" in words. */
export const toNameOf = (model: Pick<MessageCardModel, 'message' | 'customer' | 'factory'>): { readonly side: 'factory' | 'customer'; readonly name: string | null } | null =>
  model.message.sentBy === null ? null : model.message.sentBy.side === 'CUSTOMER' ? { side: 'factory', name: model.factory } : { side: 'customer', name: model.customer }

/** "Changed by <who> · <when>" of the order's picture; null: not known (an older answer), or never set by hand. */
export const pictureChangeOf = (read: { readonly pictureSetBy?: { readonly name: string } | null; readonly pictureSetAt?: string | null } | null | undefined): { readonly name: string; readonly at: string } | null =>
  read?.pictureSetBy && read.pictureSetAt ? { name: read.pictureSetBy.name, at: read.pictureSetAt } : null

/** The same for the customer's side: a change of the factory names nobody (`factory`: the window says it in the reader's language). */
export const pictureChangeOutside = (read: { readonly pictureSetBy?: { readonly name: string; readonly side?: 'CUSTOMER' | 'FACTORY' } | null; readonly pictureSetAt?: string | null } | null | undefined): { readonly name: string; readonly at: string; readonly factory?: true } | null => {
  const change = pictureChangeOf(read)
  return change && read?.pictureSetBy?.side === 'FACTORY' ? { ...change, factory: true } : change
}
