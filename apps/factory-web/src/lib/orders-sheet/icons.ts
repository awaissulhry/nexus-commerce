import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Hourglass,
  Image as ImageIcon,
  Lock,
  Mail,
  MailOpen,
  MessageCircle,
  Plus,
  Printer,
  Send,
  Trash2,
  Truck,
  Undo2,
  UserPen,
  X,
  type LucideIcon,
} from 'lucide-react'

/**
 * owb-of3 — a chip's or a bulk act's icon id (lucide kebab name, the door's choice) → its lucide icon. A fixed map, so the bundle
 * holds these and not every lucide icon. An id the map does not know draws no icon (the words still say it), never a crash.
 */
export const SHEET_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  'alert-triangle': AlertTriangle,
  'arrow-right': ArrowRight, // N16 (Session 3): Move N to a step…
  banknote: Banknote,
  check: Check,
  'check-check': CheckCheck,
  clock: Clock,
  download: Download,
  'file-text': FileText,
  hourglass: Hourglass,
  image: ImageIcon,
  lock: Lock,
  mail: Mail,
  'mail-open': MailOpen, // N15 (Session 3 PR 2): Mark as read
  'message-circle': MessageCircle,
  plus: Plus, // N15: New order
  printer: Printer,
  send: Send,
  'trash-2': Trash2,
  truck: Truck,
  'undo-2': Undo2,
  'user-pen': UserPen,
  x: X,
})

export const sheetIconOf = (id: string | null | undefined): LucideIcon | null => (id && Object.hasOwn(SHEET_ICONS, id) ? SHEET_ICONS[id]! : null)
