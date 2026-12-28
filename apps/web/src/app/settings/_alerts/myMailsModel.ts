/** "By mail to me": the words. Pure. What is sent and when: api services/settings/my-mails.service.ts. */
export interface MyMail { id: string; label: string; words: string; mail: boolean; forMe: boolean; ask: boolean }
export interface MyMailsRead { mailsLeave: boolean; items: MyMail[] }

/** The old choices that a person did not answer yet. Nothing goes by itself: they say yes or no, once. */
export const asked = (read: MyMailsRead): MyMail[] => read.items.filter((one) => one.ask)
export const heldWords = (one: MyMail): string | null => (one.forMe ? null : 'You may not see this in Nexus, so it cannot be mailed to you')
export const doneWords = (one: MyMail, on: boolean): string => (on ? `“${one.label}” comes by mail from now on.` : `“${one.label}” does not come by mail.`)
