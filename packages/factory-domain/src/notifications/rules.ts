import type { Grain } from '../auth/grains/grains'
import { said, inWords, type Issue } from '../core/errors'
import { fromMinorUnits, minorPlaces } from '../core/money'
import { isMarkedJson } from '../money/marked'
import { Dec } from '../tax/decimal'
import { plainFacts } from './facts'

/**
 * The notification centre's rules (B-W2a-20; PLT-138 in-app notification centre, PLT-142 quiet defaults, PLT-152 text
 * per reader; design home.notifications, shell.frame bell), pure. apps/factory-api platform/notifications applies them;
 * the database (collab.prisma, …_platform_w2a_guards) keeps a notification's words, record and event fixed and lets its
 * person only read, finish and snooze it.
 *
 * QUIET BY DEFAULT (PLT-142; design "only mentions, assignments, approvals and records I own or follow; everything else is
 * opt-in"): the fan-out makes a notification only for
 *   MENTION      someone @mentioned the person in a note;
 *   ASSIGNMENT   something was given to the person (a task, a row of Today);
 *   APPROVAL     an approval waits for the person, was decided for them, or its asker nudged them;
 *   ALERT        an alert rule names the person (B-W2a-33's rules add theirs);
 *   FOLLOWING    a message entered the thread of a record the person follows (and did not mute);
 *   SYSTEM       the system finished something the person asked for (an export, B-W2a-23).
 * Nothing is e-mailed unless the person turned on their daily digest (off by default): no instant e-mail exists before the
 * preferences matrix (W2b). Nothing in a notification counts other people (Statuto dei Lavoratori art. 4; Owner W1).
 *
 * TEXT PER READER (PLT-152): a notification keeps a message key and params made FOR its reader at fan-out: an amount is
 * in its params only when the reader held its grain then, marked with it (markMoney), so the API's grain filter drops it
 * again for a reader who lost the grain. People are user ids; their names are read when shown.
 */

export const NOTIFICATION_CATEGORIES = ['MENTION', 'ASSIGNMENT', 'APPROVAL', 'ALERT', 'FOLLOWING', 'SYSTEM'] as const
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]

/** The tabs of home.notifications ("All · Mentions · Assigned to me · Approvals · System"). */
export const NOTIFICATION_TABS = ['ALL', 'MENTION', 'ASSIGNMENT', 'APPROVAL', 'SYSTEM'] as const
export type NotificationTab = (typeof NOTIFICATION_TABS)[number]

/** The categories each tab shows: "System" is what the system told me (alerts, finished jobs); news of a followed record is in All. */
export const TAB_CATEGORIES: Readonly<Record<NotificationTab, readonly NotificationCategory[]>> = Object.freeze({
  ALL: NOTIFICATION_CATEGORIES,
  MENTION: ['MENTION'],
  ASSIGNMENT: ['ASSIGNMENT'],
  APPROVAL: ['APPROVAL'],
  SYSTEM: ['SYSTEM', 'ALERT'],
})

/** Which notifications a list shows: still to look at (not done, not snoozed now), done, or snoozed. */
export const NOTIFICATION_STATES = ['OPEN', 'DONE', 'SNOOZED'] as const
export type NotificationState = (typeof NOTIFICATION_STATES)[number]

// ---- the sentences ------------------------------------------------------------------------------------------------------

/**
 * Every message key a notification may carry, with its sentence in English and Italian (the e-mail digest draws them;
 * the web draws the same keys from its own catalogue). Placeholders: {actor} the person who caused it (a user id in
 * `actorId`), {record} the record's label, {title} a task's title, {kind} a Today row's kind in words, {status} a
 * decision, {figure} the amount the reader may see (only when params hold one); B-W2b-385: {count}, {entered}, {left} the
 * rows of a followed saved view (numbers in params). F-PR-05b: {customer} the customer's name (params `customer`; told only to a
 * person who reads that customer's record) — B-PR-32's notices of a customer's acts name it the same way. B-SA-051: {what} what
 * changed on a sales order (params `what`), {number} the order's number on a work order's face (params `number`).
 */
export const MESSAGE_TEMPLATES = {
  'notifications.mentioned': { en: '{actor} mentioned you on {record}', it: '{actor} ti ha menzionato su {record}' },
  // ---- B-CP-079 (customer page plan C7; lead pick B6): a customer asked its factory designer — who asks and on which record, never the
  // note's words ({customer}: the customer's name, told only to a slot person who reads the record's thread).
  'notifications.designerAsked': { en: '{customer} asks for help with the graphics of {record}', it: '{customer} chiede aiuto con la grafica di {record}' },
  // ---- end B-CP-079
  // What a person wrote for a customer and that could not go when its ten seconds were over: only they are told; its words wait in the chat.
  'notifications.chatNotSent': { en: 'Your message for the customer did not go ({record}): open it to see why', it: 'Il tuo messaggio per il cliente non è partito ({record}): aprilo per vedere perché' },
  // ---- the designer's wall (platform/notifications/rules/designer.ts): what waits for the office, and what the office answered the designer.
  'notifications.designer.waits': { en: '{actor} wrote something for {customer} ({record}): look and send it', it: '{actor} ha scritto qualcosa per {customer} ({record}): guarda e invia' },
  'notifications.designer.asksToWrite': { en: '{actor} asks to write to {customer} ({record})', it: '{actor} chiede di scrivere a {customer} ({record})' },
  'notifications.designer.wrote': { en: '{actor} writes to {customer} ({record}): you can read along', it: '{actor} scrive a {customer} ({record}): puoi leggere anche tu' },
  'notifications.designer.sent': { en: '{actor} sent your words to the customer ({record})', it: '{actor} ha mandato le tue parole al cliente ({record})' },
  'notifications.designer.declined': { en: '{actor} did not send your words ({record})', it: '{actor} non ha mandato le tue parole ({record})' },
  'notifications.designer.designSent': { en: '{actor} sent your design to the customer ({record})', it: '{actor} ha mandato la tua grafica al cliente ({record})' },
  'notifications.designer.designDeclined': { en: '{actor} did not send your design ({record})', it: '{actor} non ha mandato la tua grafica ({record})' },
  'notifications.designer.askDeclined': { en: '{actor} did not open the contact with the customer ({record})', it: '{actor} non ha aperto il contatto con il cliente ({record})' },
  'notifications.designer.shown': { en: '{actor} passed you a message of the customer ({record})', it: '{actor} ti ha passato un messaggio del cliente ({record})' },
  'notifications.designer.contactPass': { en: '{actor}: write for the customer, the office passes it on ({record})', it: '{actor}: scrivi per il cliente, l’ufficio passa avanti ({record})' },
  'notifications.designer.contactWrite': { en: '{actor}: you may write to the customer now ({record})', it: '{actor}: ora puoi scrivere al cliente ({record})' },
  'notifications.designer.contactNone': { en: '{actor} closed the contact with the customer ({record})', it: '{actor} ha chiuso il contatto con il cliente ({record})' },
  // ---- end the designer's wall
  'notifications.following.note': { en: '{actor} wrote a note on {record}, which you follow', it: '{actor} ha scritto una nota su {record}, che segui' },
  'notifications.following.mail_in': { en: 'A reply arrived on {record}, which you follow', it: 'È arrivata una risposta su {record}, che segui' },
  'notifications.following.mail_out': { en: '{actor} sent a message on {record}, which you follow', it: '{actor} ha inviato un messaggio su {record}, che segui' },
  'notifications.assigned.today': { en: '{actor} assigned you {record} on Today ({kind})', it: '{actor} ti ha assegnato {record} su Oggi ({kind})' },
  'notifications.assigned.task': { en: '{actor} assigned you the task "{title}" ({record})', it: '{actor} ti ha assegnato l’attività "{title}" ({record})' },
  'notifications.approval.quote_requested': { en: '{actor} asks you to approve quote {record}{figure}', it: '{actor} ti chiede di approvare l\'offerta {record}{figure}' },
  'notifications.approval.quote_decided': { en: '{actor} {status} your approval request for quote {record}', it: '{actor} ha {status} la tua richiesta di approvazione dell\'offerta {record}' },
  'notifications.approval.nudged': { en: '{actor} reminds you: quote {record} still waits for your approval', it: '{actor} ti ricorda: l\'offerta {record} aspetta ancora la tua approvazione' },
  // B-W2a-35 (modules/plant): a machine problem reported (to who triages it), an unsafe one, a job given to a technician.
  // modules/people: somebody left with baskets on their name (to the leaders of the team; only where the site may say who works on what).
  'notifications.people.freeBaskets': { en: '{record}: {title} left. Baskets free now: {count}', it: '{record}: {title} non lavora più qui. Cesti liberi ora: {count}' },
  'notifications.plant.worksAgain': { en: '{record} works again ({title})', it: '{record} funziona di nuovo ({title})' },
  'notifications.plant.reported': { en: 'A machine problem was reported on {record}: {title}', it: 'Segnalato un problema sulla macchina {record}: {title}' },
  'notifications.plant.unsafe': { en: '{record} was marked unsafe ({title}): it stays do-not-use until a technician signs it safe', it: '{record} è stata segnalata non sicura ({title}): resta fuori uso finché un tecnico non la dichiara sicura' },
  // B-W2b-96: a machine request routed to the person (their team or themselves), escalated to them (nobody acknowledged it).
  'notifications.plant.routed': { en: 'A machine problem on {record} was sent to you: {title}', it: 'Un problema sulla macchina {record} è stato inviato a te: {title}' },
  'notifications.plant.escalated': { en: 'Nobody has acknowledged the machine problem on {record} yet: {title}', it: 'Nessuno ha ancora preso in carico il problema sulla macchina {record}: {title}' },
  'notifications.assigned.job': { en: '{actor} assigned you maintenance job {record}: "{title}"', it: '{actor} ti ha assegnato l’intervento {record}: "{title}"' },
  // B-W2a-33: an exception rule raised an alert for a record (ALERT; {title} the rule's name), an alert was given to the person.
  'notifications.alert.raised': { en: 'Alert on {record}: {title}', it: 'Avviso su {record}: {title}' },
  'notifications.assigned.alert': { en: '{actor} assigned you the alert "{title}" on {record}', it: '{actor} ti ha assegnato l’avviso "{title}" su {record}' },
  // B-W2a-65: a complaint was found to be about safety ({title}: the customer's first words): the owner and quality, at once.
  // B-W2b-24 (platform/timers/restore-drill.ts): the next restore drill is due within 14 days ({record}: the last drill that passed).
  'notifications.security.drillDue': { en: 'The next restore drill is due on {title}: the last one that passed was on {record}', it: 'La prossima prova di ripristino scade il {title}: l’ultima superata è del {record}' },
  // The factory's own mailbox lets no mail out ({title}: its address): to who manages the connections (platform/email-out/mailbox/notices.ts).
  'notifications.mailbox.stopped': { en: 'No mail leaves from {title} any more: connect the mailbox again', it: 'Da {title} non parte più nessuna email: ricollega la casella' },
  'notifications.mailbox.full': { en: 'Today’s mails from {title} are used up: papers and messages wait and go by themselves', it: 'Le email di oggi da {title} sono finite: documenti e messaggi aspettano e partono da soli' },
  'notifications.mailbox.codes': { en: 'Too many sign-in codes were asked for today: no more go from {title} until tomorrow. Give a link by hand', it: 'Oggi sono stati chiesti troppi codici di accesso: da {title} non ne partono altri fino a domani. Dai un link a mano' },
  'notifications.mailbox.links': { en: 'Today’s mails from {title} are used up: a mail with a link (a quote, a purchase order) did not go. Raise the limit, then send it again', it: 'Le email di oggi da {title} sono finite: un’email con un link (un’offerta, un ordine di acquisto) non è partita. Alza il limite, poi inviala di nuovo' },
  'notifications.mailbox.refuses': { en: 'The mail service takes no mail from {title}: open the mailbox in your browser, a message there often says why', it: 'Il servizio di posta non prende le email da {title}: apri la casella nel browser, spesso un messaggio dice perché' },
  'notifications.mailbox.limitSet': { en: '{actor} set the limit of {title} to {count} mails in 24 hours', it: '{actor} ha messo il limite di {title} a {count} email in 24 ore' },
  'notifications.mailbox.returnsOn': { en: '{actor} switched on: the app looks in {title} for letters that say “this mail did not arrive”', it: '{actor} ha acceso: l’app cerca in {title} le lettere che dicono «questa email non è arrivata»' },
  'notifications.mailbox.returnsOff': { en: '{actor} switched off: the app no longer looks in {title} for mails that came back', it: '{actor} ha spento: l’app non cerca più in {title} le email tornate indietro' },
  'notifications.mailbox.returnsStopped': { en: 'The app cannot look in {title} for mails that came back: open Connections. Mails still leave', it: 'L’app non può cercare in {title} le email tornate indietro: apri Connessioni. Le email partono lo stesso' },
  'notifications.mailbox.silent': { en: 'No mail leaves from {title} now: the mail service does not answer. The app tries again by itself', it: 'Da {title} ora non parte nessuna email: il servizio di posta non risponde. L’app riprova da sola' },
  // Somebody changed how the factory's mails leave: to the others who manage the connections (never to who did it).
  'notifications.mailbox.connected': { en: '{actor} connected the mailbox {title}: mails leave from it now', it: '{actor} ha collegato la casella {title}: ora le email partono da lì' },
  'notifications.mailbox.connectedLooks': { en: '{actor} connected the mailbox {title}: mails leave from it now, and the app looks there for letters that say “this mail did not arrive”', it: '{actor} ha collegato la casella {title}: ora le email partono da lì, e l’app vi cerca le lettere che dicono «questa email non è arrivata»' },
  'notifications.mailbox.disconnected': { en: '{actor} disconnected the mailbox {title}: no mail leaves from it any more', it: '{actor} ha scollegato la casella {title}: da lì non parte più nessuna email' },
  'notifications.mailbox.paused': { en: '{actor} paused the mailbox {title}: mails wait', it: '{actor} ha messo in pausa la casella {title}: le email aspettano' },
  // B-W2b-35 (modules/production/calls): a station called for help, told to the type's responder team ({record}: the station; {title}: the type and the line).
  'notifications.calls.raised': { en: 'Help call from station {record}: {title}', it: 'Chiamata di aiuto dalla postazione {record}: {title}' },
  // The same from somebody who stands at no station: the place they said ({record}), the basket or the team it is about, or that nobody
  // knows it yet. Never the station the call only hangs on: whoever comes runs to the place they read.
  'notifications.calls.raisedNear': { en: 'Help call near {record}: {title}', it: 'Chiamata di aiuto vicino a {record}: {title}' },
  'notifications.calls.raisedBasket': { en: 'Help call about basket {record}: {title}', it: 'Chiamata di aiuto per il cesto {record}: {title}' },
  'notifications.calls.raisedTeam': { en: '{record} asks the office for help: {title}', it: '{record} chiede aiuto all’ufficio: {title}' },
  'notifications.calls.raisedUnknown': { en: 'Help call, place not known. Ask the person: {title}', it: 'Chiamata di aiuto, luogo non noto. Chiedi alla persona: {title}' },
  // The same call kept on the device and sent later ({time}: when it was pressed, by the site's clock).
  'notifications.calls.raisedLate': { en: 'Help call from station {record}, pressed at {time}, came in late: {title}', it: 'Chiamata di aiuto dalla postazione {record}, premuta: {time}, arrivata in ritardo: {title}' },
  'notifications.calls.raisedLateNear': { en: 'Help call near {record}, pressed at {time}, came in late: {title}', it: 'Chiamata di aiuto vicino a {record}, premuta: {time}, arrivata in ritardo: {title}' },
  'notifications.calls.raisedLateBasket': { en: 'Help call about basket {record}, pressed at {time}, came in late: {title}', it: 'Chiamata di aiuto per il cesto {record}, premuta: {time}, arrivata in ritardo: {title}' },
  'notifications.calls.raisedLateUnknown': { en: 'Help call, place not known, pressed at {time}, came in late. Ask the person: {title}', it: 'Chiamata di aiuto, luogo non noto, premuta: {time}, arrivata in ritardo. Chiedi alla persona: {title}' },
  // The place of a call told as not known became known ({record}), to who read that; a call kept on a device that was refused, so nobody
  // heard it ({record}: the device; {title}: its kind, station and person).
  'notifications.calls.placeTold': { en: 'Help call: the person is near {record}: {title}', it: 'Chiamata di aiuto: la persona è vicino a {record}: {title}' },
  'notifications.calls.notSent': { en: 'A help call on {record}, pressed at {time}, did not go out. Look for the person: {title}', it: 'Una chiamata di aiuto su {record}, premuta: {time}, non è partita. Cerca la persona: {title}' },
  // A worker's question to the designer (modules/production/calls/designer-asks.ts): to the designers on the order; with nobody on it, to who
  // may put a designer on it ({record}: the order; {title}: what is asked, the basket).
  'notifications.calls.askedDesigner': { en: 'A worker asks you about order {record}: {title}', it: 'Un operaio ti chiede dell’ordine {record}: {title}' },
  'notifications.calls.askedNoDesigner': { en: 'A worker asks the designer about order {record}, and no designer is on it: {title}', it: 'Un operaio chiede al designer dell’ordine {record}, ma nessun designer ci lavora: {title}' },
  // owb-fl3 (S5 floor, R53): a help call still open after its type's minutes, to the office ({record}: the station; {title}: the type, line and minutes).
  'notifications.calls.escalated': { en: 'Help call at station {record} still open: {title}', it: 'Chiamata di aiuto alla postazione {record} ancora aperta: {title}' },
  'notifications.calls.escalatedNear': { en: 'Help call near {record} still open: {title}', it: 'Chiamata di aiuto vicino a {record} ancora aperta: {title}' },
  'notifications.calls.escalatedBasket': { en: 'Help call about basket {record} still open: {title}', it: 'Chiamata di aiuto per il cesto {record} ancora aperta: {title}' },
  'notifications.calls.escalatedUnknown': { en: 'Help call still open, place not known. Ask the person: {title}', it: 'Chiamata di aiuto ancora aperta, luogo non noto. Chiedi alla persona: {title}' },
  // B-W2b-GB29 (G217): a schedule published to the floor, to the leaders of the lines it covers ({record}: the version, "v13"; {title}: the line).
  'notifications.planning.schedulePublished': { en: 'New schedule {record} for line {title}: check the dispatch list', it: 'Nuovo programma {record} per la linea {title}: controlla la lista di lavoro' },
  // B-W2b-GB29 (G221): a pre-production gate marked done, or started before, to its owner ({record}: the order's number).
  'notifications.planning.gatePassed': { en: 'A gate you own on order {record} was marked done', it: 'Un gate di cui sei responsabile sull’ordine {record} è stato segnato come fatto' },
  'notifications.planning.gateStartedBefore': { en: '{actor} started order {record} before a gate you own', it: '{actor} ha avviato l’ordine {record} prima di un gate di cui sei responsabile' },
  // The customer answered to the piece that was made first (modules/production/one-first/notices.ts): to who made it and who prints the rest
  // ({record}: the order's number).
  'notifications.production.firstYes': { en: 'The customer said yes to the first piece of order {record}: make the rest', it: 'Il cliente ha detto di sì al primo pezzo dell’ordine {record}: fai il resto' },
  'notifications.production.firstChange': { en: 'The customer wants a change on the first piece of order {record}', it: 'Il cliente vuole un cambio sul primo pezzo dell’ordine {record}' },
  // A basket passed its final check and waits for its release (modules/quality/final/notices.ts): to who keeps the paper that is
  // missing, or to who may release it as the second person ({record}: the basket's code).
  'notifications.quality.releaseDeclaration': { en: 'Basket {record} passed its check. The EU declaration is missing: add it, then release the basket', it: 'Il cesto {record} ha superato il controllo. Manca la dichiarazione UE: aggiungila, poi rilascia il cesto' },
  'notifications.quality.releaseUserPaper': { en: 'Basket {record} passed its check. The paper for the user is missing: add it, then release the basket', it: 'Il cesto {record} ha superato il controllo. Manca il foglio per l’utilizzatore: aggiungilo, poi rilascia il cesto' },
  'notifications.quality.releaseBothPapers': { en: 'Basket {record} passed its check. The EU declaration and the paper for the user are missing: add them, then release the basket', it: 'Il cesto {record} ha superato il controllo. Mancano la dichiarazione UE e il foglio per l’utilizzatore: aggiungili, poi rilascia il cesto' },
  'notifications.quality.releaseCertificate': { en: 'Basket {record} passed its check. The certificate is missing: add it, then release the basket', it: 'Il cesto {record} ha superato il controllo. Manca il certificato: aggiungilo, poi rilascia il cesto' },
  'notifications.quality.releasePaper': { en: 'Basket {record} passed its check. A paper is missing: add it, then release the basket', it: 'Il cesto {record} ha superato il controllo. Manca un documento: aggiungilo, poi rilascia il cesto' },
  // A stock count ({title}: its place or material) waits for its second person, or for somebody who may correct the stock.
  'notifications.counts.second': { en: '{actor} asks you for the second yes: count {record} of {title}', it: '{actor} ti chiede il secondo sì: conteggio {record} di {title}' },
  'notifications.counts.apply': { en: '{actor} counted {title}. Look at count {record} and write it into the stock', it: '{actor} ha contato {title}. Guarda il conteggio {record} e scrivilo nella giacenza' },
  'notifications.counts.approved': { en: '{actor} said yes to count {record} of {title}: write it into the stock', it: '{actor} ha detto sì al conteggio {record} di {title}: scrivilo nella giacenza' },
  'notifications.counts.takenBack': { en: '{actor} took back count {record} of {title}: the stock is as it was before', it: '{actor} ha annullato il conteggio {record} di {title}: la giacenza è come prima' },
  'notifications.quality.releaseSecond': { en: 'Basket {record} passed its check. A second person must release it', it: 'Il cesto {record} ha superato il controllo. Una seconda persona deve rilasciarlo' },
  // B-W2b-125 (modules/safety/incidents/notices.ts): a new incident report to the safety roles ({title}: the kind), an INAIL
  // filing's reminder before its 48-hour deadline and at it ({title}: the deadline, Europe/Rome). Never the person.
  'notifications.safety.incidentReported': { en: 'New report {record}: {title}', it: 'Nuova segnalazione {record}: {title}' },
  'notifications.safety.hurtCallReport': { en: '{record}: somebody called for a person who is hurt. Make the report, or say why not, by {title}', it: '{record}: qualcuno ha chiamato per una persona ferita. Fai la segnalazione, o di’ perché no, entro {title}' },
  'notifications.safety.hurtCallMistake': { en: '{record}: the red button was pressed, and then somebody said that it was a mistake. Say if that is true, by {title}', it: '{record}: il pulsante rosso è stato premuto, poi qualcuno ha detto che era un errore. Di’ se è vero, entro {title}' },
  'notifications.safety.hurtCallMistakeLate': { en: '{record}: was the red button pressed by mistake? Nobody has answered yet. The answer was due by {title}', it: '{record}: il pulsante rosso è stato premuto per errore? Nessuno ha ancora risposto. La risposta era da dare entro {title}' },
  'notifications.safety.hurtCallLate': { en: '{record}: the report of the call for a hurt person is late: it was due by {title}', it: '{record}: la segnalazione della chiamata per una persona ferita è in ritardo: era da fare entro {title}' },
  // One that was refused on its way from a tablet or a phone ({record}: the site; {title}: when it was sent). Never a name.
  'notifications.safety.reportRefused': { en: '{record}: a report of an accident did not arrive ({title}). Read it and make the report', it: '{record}: una segnalazione di infortunio non è arrivata ({title}). Leggila e fai la segnalazione' },
  'notifications.safety.reportRefusedDue': { en: '{record}: a report of an accident that did not arrive still waits. Read it, and make the report or put it away, by {title}', it: '{record}: una segnalazione di infortunio non arrivata aspetta ancora. Leggila, e fai la segnalazione o mettila via, entro {title}' },
  'notifications.safety.reportRefusedLate': { en: '{record}: a report of an accident that did not arrive is late: it was to be read by {title}', it: '{record}: una segnalazione di infortunio non arrivata è in ritardo: era da leggere entro {title}' },
  'notifications.safety.inailDue': { en: 'INAIL report for {record} due by {title}', it: 'Comunicazione INAIL per {record} da inviare entro {title}' },
  'notifications.safety.fatalOpen': { en: 'Accident {record} is fatal, or a life is in danger: write whose report it is. INAIL must have it by {title}', it: 'L’infortunio {record} è mortale, o c’è pericolo di vita: scrivi di chi è la denuncia. L’INAIL deve averla entro il {title}' },
  'notifications.safety.fatalOpenLate': { en: 'Accident {record} is fatal, or a life is in danger, and INAIL has no report: it was due by {title}', it: 'L’infortunio {record} è mortale, o c’è pericolo di vita, e l’INAIL non ha la denuncia: scadeva il {title}' },
  'notifications.safety.inailLate': { en: 'INAIL report for {record} is late: it was due by {title}', it: 'Comunicazione INAIL per {record} in ritardo: era da inviare entro {title}' },
  // B-W2b-177 (platform/files/expiry/notices.ts): a document of a record stops being valid soon, 30 then 7 days before
  // ({kind}: the file's name; {title}: the expiry date, Europe/Rome), to the record's owner and its followers.
  'notifications.files.expiryDue': { en: '{kind} on {record} expires on {title}', it: '{kind} su {record} scade il {title}' },
  // B-W2b-F17 (platform/links/notices.ts): the holder of a dead link with no renewer asked for a new one, told to the person
  // who made the link (SYSTEM), with the reader's note as {title} when they wrote one. No new link was made.
  // The logins of customers, suppliers and workshops (platform/auth/partners/notices.ts), to the office person who made the link or the
  // customer ({record}: the organisation; {title}: the person; {what}: the device and the place of the visit).
  'notifications.partners.cameIn': { en: 'First visit: {title} of {record} is in the portal', it: 'Primo ingresso nel portale: {title} di {record}' },
  'notifications.partners.cameInFrom': { en: 'First visit: {title} of {record} is in the portal ({what})', it: 'Primo ingresso nel portale: {title} di {record} ({what})' },
  'notifications.partners.linkAsked': { en: 'Somebody asks for a new link for {title} of {record}: send it only to the number or address you know', it: 'È stato chiesto un nuovo link per {title} di {record}: mandalo solo al numero o all’indirizzo che conosci' },
  'notifications.partners.triesEnded': { en: 'Wrong password many times in the open portal of {title} of {record}. That device is signed out: ask them if a phone is lost', it: 'Password sbagliata più volte nel portale aperto di {title} di {record}. Quel dispositivo è scollegato: chiedi se manca un telefono' },
  'notifications.partners.loginNowPossible': { en: 'The portal rules are published: give {title} of {record} a login', it: 'Le regole del portale sono pubblicate: ora puoi dare un accesso a {title} di {record}' },
  // An office login (platform/auth/office/notices.ts), to the person who sent the link ({title}: whose login).
  'notifications.logins.codeTries': { en: 'Five wrong codes on the link for {title}: it is closed now. Ask them if it was them. If not, somebody else has read the mail', it: 'Cinque codici sbagliati sul link per {title}: ora è chiuso. Chiedi a questa persona. Se non è stata lei, qualcun altro ha letto l’e-mail' },
  'notifications.logins.passwordByLinkMine': { en: 'Your password was changed by a link. If it was not you, tell your office at once', it: 'La tua password è stata cambiata con un link. Se non l’hai fatto tu, avvisa subito il tuo ufficio' },
  'notifications.logins.passwordByLink': { en: 'The password of {title} was changed by a link. Ask them if it was them', it: 'La password di {title} è stata cambiata con un link. Chiedi se è stata questa persona' },
  'notifications.links.renewAsked': { en: 'The link you sent for {record} no longer opens: its holder asks for a new one', it: 'Il link che hai mandato per {record} non si apre più: chi lo ha ricevuto ne chiede uno nuovo' },
  'notifications.links.renewAskedNote': { en: 'The link you sent for {record} no longer opens: its holder asks for a new one ("{title}")', it: 'Il link che hai mandato per {record} non si apre più: chi lo ha ricevuto ne chiede uno nuovo ("{title}")' },
  // B-W2b-226 (modules/product/changes/notices.ts): a new change request to who triages it and the style's owner ({title}: the
  // style and what should change), its decision to who raised it ({title}: why, for a rejection), a change order's approval
  // asked of its approvers and decided for its author, its release to its followers, the style's owner and the supervisors of
  // the work orders it decides for ({kind}: their numbers).
  'notifications.changes.requestRaised': { en: 'New change request {record}: {title}', it: 'Nuova richiesta di modifica {record}: {title}' },
  'notifications.changes.requestAccepted': { en: '{actor} accepted your change request {record}', it: '{actor} ha accettato la tua richiesta di modifica {record}' },
  'notifications.changes.requestRejected': { en: '{actor} rejected your change request {record}: {title}', it: '{actor} ha rifiutato la tua richiesta di modifica {record}: {title}' },
  'notifications.changes.approvalAsked': { en: '{actor} asks you to approve change order {record}: {title}', it: '{actor} ti chiede di approvare l’ordine di modifica {record}: {title}' },
  'notifications.changes.orderDecided': { en: '{actor} {status} change order {record}', it: '{actor} ha {status} l’ordine di modifica {record}' },
  'notifications.changes.orderReleased': { en: 'Change order {record} was released: {title}', it: 'L’ordine di modifica {record} è stato rilasciato: {title}' },
  'notifications.changes.workInProgress': { en: 'Change order {record} was released: {title}. It decides what happens to work orders {kind}', it: 'L’ordine di modifica {record} è stato rilasciato: {title}. Decide cosa succede agli ordini di lavoro {kind}' },
  // B-W2b-307: the approval engine's requests (to their deciders; the decision to who asked) and an SMV change to its approvers.
  'notifications.approval.taskAsked': { en: '{actor} asks for your yes on {record}: {title}', it: '{actor} chiede il tuo sì su {record}: {title}' },
  'notifications.approval.taskNobody': { en: 'Nobody can say yes to {record} yet: {title}. Its approval rule needs another person.', it: 'Per ora nessuno può dire sì a {record}: {title}. La sua regola di approvazione ha bisogno di un’altra persona.' },
  'notifications.approval.taskDecided': { en: '{actor} {status} your request on {record}: {title}', it: '{actor} ha {status} la tua richiesta su {record}: {title}' },
  'notifications.approval.smvAsked': { en: '{actor} asks you to approve an SMV change of operation {record}: {title}', it: '{actor} ti chiede di approvare una modifica del tempo standard dell’operazione {record}: {title}' },
  'notifications.complaint.safety': { en: 'Safety complaint {record}: {title}. It is in the PPE register; the owner acknowledges it on the complaint', it: 'Reclamo di sicurezza {record}: {title}. È nel registro DPI; il titolare ne prende atto sul reclamo' },
  // B-W2b-385 (PLT-151): a saved view the person follows changed ({record}: the view's name; {count} rows now, {entered} came in,
  // {left} left; without the last ids only how many now), and a record the person follows moved (its status or stage).
  'notifications.following.view': { en: '{record}, a saved view you follow, changed: {entered} came in, {left} left ({count} now)', it: '{record}, una vista salvata che segui, è cambiata: {entered} entrati, {left} usciti (ora {count})' },
  'notifications.following.viewCount': { en: '{record}, a saved view you follow, changed ({count} now)', it: '{record}, una vista salvata che segui, è cambiata (ora {count})' },
  'notifications.following.changed': { en: '{record}, which you follow, changed', it: '{record}, che segui, è cambiato' },
  // ---- B-SA-051 (Sales page plan R9 "ONE bell mechanism", P8; 14-change-flow §5.2): a change of a sales order, to everyone on the
  // order (its followers — the supervisor among them — and, through its floor note, each open work order's) but the person who
  // made it: ONE item per reader and change (orderChangeBatch). {record} the order's number (on a work order's face, the work
  // order's); {what} what changed, the change note's first line (changeWhatOf); {count} the steps still to do; {number} the
  // order's number on a work order's face.
  'notifications.following.change': { en: '{record} changed: {what}.', it: '{record} cambiato: {what}.' },
  'notifications.following.changeStep': { en: '{record} changed: {what}. 1 step still to do.', it: '{record} cambiato: {what}. Ancora 1 passo da fare.' },
  'notifications.following.changeSteps': { en: '{record} changed: {what}. {count} steps still to do.', it: '{record} cambiato: {what}. Ancora {count} passi da fare.' },
  'notifications.following.orderChange': { en: '{record}: its order {number} changed — {what}.', it: '{record}: il suo ordine {number} è cambiato — {what}.' },
  // ---- end B-SA-051
  // B-W2b-385 (NT1:01-03): a request to buy put on a purchase order ({title}: the order's number) or refused by the buyer, to who
  // asked; an inquiry given to a person; a product-safety report to the people who assess them (with an accident: said).
  // What the supplier answered to an order of ours, to who sent it ({supplier} by its name). The order opens at the answer.
  'notifications.purchasing.confirmed': { en: '{supplier} confirmed {record}: everything as asked', it: '{supplier} ha confermato {record}: tutto come richiesto' },
  'notifications.purchasing.changesProposed': { en: '{supplier} asks for changes to {record}: accept or refuse them', it: '{supplier} chiede modifiche a {record}: accettale o rifiutale' },
  'notifications.purchasing.declined': { en: '{supplier} does not accept {record}: change it and send it again, or cancel it', it: '{supplier} non accetta {record}: cambialo e invialo di nuovo, oppure annullalo' },
  // What the system could not do for a person: who and what (threads/system-says.ts); the reasons stand in its note on the record.
  'notifications.purchasing.notGone': { en: '{record} did not go to {supplier}: read why, and send it again', it: '{record} non è partito per {supplier}: leggi perché e invialo di nuovo' },
  'notifications.purchasing.mailNotGone': { en: '{record} is written down, but its mail did not reach {supplier}: send the mail again', it: '{record} è registrato, ma la mail non è partita per {supplier}: inviala di nuovo' },
  'notifications.purchasing.approvedNotGone': { en: '{record} has its yes, but it could not go to {supplier}: read why', it: '{record} ha il suo sì, ma non è potuto partire per {supplier}: leggi perché' },
  'notifications.purchasing.deliveryNotTold': { en: '{supplier} does not know about the bad delivery {record} yet: read why, and tell them', it: '{supplier} non sa ancora della consegna non buona {record}: leggi perché e avvisalo' },
  'notifications.purchasing.requestOrdered': { en: 'Your request to buy {record} was put on purchase order {title}', it: 'La tua richiesta di acquisto {record} è stata messa nell’ordine di acquisto {title}' },
  'notifications.purchasing.requestRefused': { en: '{actor} refused your request to buy {record}', it: '{actor} ha rifiutato la tua richiesta di acquisto {record}' },
  // B-TH-224 (threads plan TH-1b): one word — request (Sales › Incoming).
  'notifications.inquiries.assigned': { en: '{actor} gave you request {record}', it: '{actor} ti ha affidato la richiesta {record}' },
  // B-TH-015: a new request, to the people who answer requests (its company and customer), not to who made it.
  // A supplier answered a claim in its portal: to who sent it, else to who keeps claims.
  'notifications.claims.credit': { en: '{supplier} says yes to claim {record}: a credit note comes', it: '{supplier} accetta il reclamo {record}: arriva una nota di credito' },
  'notifications.claims.replacement': { en: '{supplier} says yes to claim {record}: new goods come', it: '{supplier} accetta il reclamo {record}: arriva merce nuova' },
  'notifications.claims.no': { en: '{supplier} says no to claim {record}: read why, then decide', it: '{supplier} non accetta il reclamo {record}: leggi perché, poi decidi' },
  'notifications.inquiries.newRequest': { en: 'New request {record} came in: take it or give it to someone', it: 'È arrivata la nuova richiesta {record}: prendila o affidala a qualcuno' },
  // Somebody outside wrote where nobody follows (an accountant on the accounting page, a supplier, a workshop, an invited inspector): to who answers there ({title}: who).
  'notifications.outsideAsks': { en: '{title} wrote to us and waits for an answer ({record})', it: '{title} ci ha scritto e aspetta una risposta ({record})' },
  // ---- B-TH-068 / B-TH-071 (threads plan TH-5, PROJ-G05, PROJ-G14): a person added to a record by a colleague (a project, an order
  // …: "added by Marco", told once), taken out of a project by its lead, and the lead's nudge for a project past its target date and
  // quiet for 14 days (it suggests, never acts).
  'notifications.projects.addedYou': { en: '{actor} added you to {record}', it: '{actor} ti ha aggiunto a {record}' },
  'notifications.projects.removedYou': { en: '{actor} took you out of {record}', it: '{actor} ti ha tolto da {record}' },
  'notifications.projects.stale': { en: '{record} is past its target date and quiet for 14 days: close or update it', it: '{record} ha superato la data obiettivo e non ha messaggi da 14 giorni: chiudilo o aggiornalo' },
  // ---- end B-TH-068 / B-TH-071
  // ---- B-PR-42b (production plan §3 "Supervisor"; L22, R-60): the production supervisor told once per change and customer, never once
  // per order ({record}: the order, or the customer; {count}: its orders he supervises now and reads); the backup when newly named.
  'notifications.production.supervisorOfOrder': { en: 'You are the production supervisor of order {record}', it: 'Sei il supervisore di produzione dell’ordine {record}' },
  'notifications.production.supervisorOfOrders': { en: 'You are the production supervisor of {count} orders of {record}', it: 'Sei il supervisore di produzione di {count} ordini di {record}' },
  'notifications.production.supervisorOfCustomer': { en: 'You are the production supervisor of {record}', it: 'Sei il supervisore di produzione di {record}' },
  'notifications.production.backupOfCustomer': { en: 'You are the backup of the production supervisor of {record}', it: 'Sei il sostituto del supervisore di produzione di {record}' },
  // ---- end B-PR-42b
  // ---- F-PR-05b (production plan §3 "Issues"; L24; R-42, R-44): a problem a customer reported (its batch task, to the order's supervisor,
  // else the customer's backup, else the production managers) and an issue nobody answered going up (raise + 1 working day: the
  // backup, else the production managers; raise + 2: the Owner and Admin). {record}: the order its task sits on; {count}: its orders.
  'notifications.production.problemReported': { en: '{customer} reported a problem on {record}: answer in the order’s thread', it: '{customer} ha segnalato un problema su {record}: rispondi nella conversazione dell’ordine' },
  'notifications.production.problemReportedMany': { en: '{customer} reported a problem on {count} orders: answer in the thread of {record}', it: '{customer} ha segnalato un problema su {count} ordini: rispondi nella conversazione di {record}' },
  'notifications.production.issueEscalatedBackup': { en: 'No answer after 1 working day on {record} ({customer}): it now waits on you', it: 'Senza risposta da 1 giorno lavorativo su {record} ({customer}): ora tocca a te' },
  'notifications.production.issueEscalatedOwner': { en: 'No answer after 2 working days on {record} ({customer}): it now waits on the Owner and Admin', it: 'Senza risposta da 2 giorni lavorativi su {record} ({customer}): ora tocca al titolare e all’amministratore' },
  // ---- end F-PR-05b
  // ---- B-SA-041 (sales page plan, R1): a work-order change an accepted change of a sales order proposed ({record}: the work order,
  // or the order for a new work order), to who may apply it; applied or left as is, to its proposer ({actor}: who decided).
  'notifications.production.workOrderChangeProposed': { en: '{actor} proposes a work order change on {record}', it: '{actor} propone una modifica dell’ordine di lavoro su {record}' },
  'notifications.production.workOrderChangeApplied': { en: '{actor} applied the work order change on {record}', it: '{actor} ha applicato la modifica dell’ordine di lavoro su {record}' },
  'notifications.production.workOrderChangeDeclined': { en: '{actor} left the work order change on {record} as is', it: '{actor} ha lasciato com’è la modifica dell’ordine di lavoro su {record}' },
  // ---- end B-SA-041
  // ---- B-PR-32 (production plan §1 "Full control", §3; L15, R-43, R-51, R-60; factory-domain production-brand/office-notices.ts): the
  // factory told of every customer action on its production — to the order's supervisor and the customer's backup, else the holders
  // of production.brand.manage over the order's company and customer. {customer}: its name (told only to a reader of its records);
  // {record}: the order (for several, the first of them the reader is told of), a sample round or the record asked on; {count}: the
  // reader's orders of the act. Never a person of the customer, an amount or a reason a person typed.
  'notifications.production.customerUrgent': { en: '{customer} marked order {record} urgent', it: '{customer} ha segnato urgente l’ordine {record}' },
  'notifications.production.customerUrgentMany': { en: '{customer} marked {count} orders urgent, among them {record}', it: '{customer} ha segnato urgenti {count} ordini, tra cui {record}' },
  'notifications.production.customerRegular': { en: '{customer} set order {record} back to regular', it: '{customer} ha riportato a normale l’ordine {record}' },
  'notifications.production.customerRegularMany': { en: '{customer} set {count} orders back to regular, among them {record}', it: '{customer} ha riportato a normale {count} ordini, tra cui {record}' },
  'notifications.production.customerUndid': { en: '{customer} undid its last urgency change on order {record}', it: '{customer} ha annullato la sua ultima modifica di urgenza sull’ordine {record}' },
  'notifications.production.customerUndidMany': { en: '{customer} undid its last urgency change on {count} orders, among them {record}', it: '{customer} ha annullato la sua ultima modifica di urgenza su {count} ordini, tra cui {record}' },
  'notifications.production.customerReordered': { en: '{customer} put its urgent orders in a new order ({record} moved)', it: '{customer} ha cambiato l’ordine dei suoi ordini urgenti ({record} spostato)' },
  'notifications.production.customerAskedRush': { en: '{customer} asks to make order {record} urgent: answer in Approvals', it: '{customer} chiede di rendere urgente l’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedHold': { en: '{customer} asks to pause order {record}: answer in Approvals', it: '{customer} chiede di mettere in pausa l’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedResume': { en: '{customer} asks to resume order {record}: answer in Approvals', it: '{customer} chiede di riprendere l’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedCancel': { en: '{customer} asks to cancel order {record}: answer in Approvals', it: '{customer} chiede di annullare l’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedCancelLines': { en: '{customer} asks to cancel lines of order {record}: answer in Approvals', it: '{customer} chiede di annullare alcune righe dell’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedChange': { en: '{customer} asks to change order {record}: answer in Approvals', it: '{customer} chiede di modificare l’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedSplit': { en: '{customer} asks to ship what is ready of order {record}: answer in Approvals', it: '{customer} chiede di spedire ciò che è pronto dell’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedSampleRound': { en: '{customer} asks for another sample round on order {record}: answer in Approvals', it: '{customer} chiede un altro giro di campioni sull’ordine {record}: rispondi in Approvazioni' },
  // B-SA-046: a design change of some lines.
  'notifications.production.customerAskedDesign': { en: '{customer} asks to change the design of order {record}: answer in Approvals', it: '{customer} chiede di modificare il design dell’ordine {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedRushMany': { en: '{customer} asks to make {count} orders urgent, among them {record}: answer in Approvals', it: '{customer} chiede di rendere urgenti {count} ordini, tra cui {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedHoldMany': { en: '{customer} asks to pause {count} orders, among them {record}: answer in Approvals', it: '{customer} chiede di mettere in pausa {count} ordini, tra cui {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedResumeMany': { en: '{customer} asks to resume {count} orders, among them {record}: answer in Approvals', it: '{customer} chiede di riprendere {count} ordini, tra cui {record}: rispondi in Approvazioni' },
  'notifications.production.customerAskedCancelMany': { en: '{customer} asks to cancel {count} orders, among them {record}: answer in Approvals', it: '{customer} chiede di annullare {count} ordini, tra cui {record}: rispondi in Approvazioni' },
  'notifications.production.customerWithdrew': { en: '{customer} withdrew its request on order {record}', it: '{customer} ha ritirato la sua richiesta sull’ordine {record}' },
  'notifications.production.customerWithdrewMany': { en: '{customer} withdrew its requests on {count} orders, among them {record}', it: '{customer} ha ritirato le sue richieste su {count} ordini, tra cui {record}' },
  'notifications.production.customerCounterAccepted': { en: '{customer} accepted our counter-offer on order {record}: accept its request in Approvals to carry it out', it: '{customer} ha accettato la nostra controproposta sull’ordine {record}: accetta la sua richiesta in Approvazioni per eseguirla' },
  'notifications.production.customerCounterRefused': { en: '{customer} refused our counter-offer on order {record}: its request is withdrawn', it: '{customer} ha rifiutato la nostra controproposta sull’ordine {record}: la sua richiesta è ritirata' },
  'notifications.production.customerApprovedSample': { en: '{customer} approved sample {record}', it: '{customer} ha approvato il campione {record}' },
  'notifications.production.customerApprovedSampleChanges': { en: '{customer} approved sample {record} with changes: read them in its thread', it: '{customer} ha approvato il campione {record} con modifiche: leggile nella sua conversazione' },
  'notifications.production.customerRefusedSample': { en: '{customer} refused sample {record}: it waits on us', it: '{customer} ha rifiutato il campione {record}: ora tocca a noi' },
  'notifications.production.customerRefusedTop': { en: '{customer} refused the top-of-production sample {record}: it holds nothing back, quality decides what happens next', it: '{customer} ha rifiutato i primi capi di produzione (TOP) {record}: non blocca nulla, decide la qualità come procedere' },
  'notifications.production.customerApprovedFabric': { en: '{customer} approved the fabric on {record}', it: '{customer} ha approvato il tessuto su {record}' },
  'notifications.production.customerApprovedFabricChanges': { en: '{customer} approved the fabric on {record} with changes: read them in its thread', it: '{customer} ha approvato il tessuto su {record} con modifiche: leggile nella sua conversazione' },
  'notifications.production.customerRefusedFabric': { en: '{customer} refused the fabric on {record}: it waits on us', it: '{customer} ha rifiutato il tessuto su {record}: ora tocca a noi' },
  'notifications.production.customerApprovedTrim': { en: '{customer} approved the trim on {record}', it: '{customer} ha approvato l’accessorio su {record}' },
  'notifications.production.customerApprovedTrimChanges': { en: '{customer} approved the trim on {record} with changes: read them in its thread', it: '{customer} ha approvato l’accessorio su {record} con modifiche: leggile nella sua conversazione' },
  'notifications.production.customerRefusedTrim': { en: '{customer} refused the trim on {record}: it waits on us', it: '{customer} ha rifiutato l’accessorio su {record}: ora tocca a noi' },
  'notifications.production.customerRefusedNewDate': { en: '{customer} refused the new date of order {record}: the date stands, it waits on us', it: '{customer} ha rifiutato la nuova data dell’ordine {record}: la data resta, ora tocca a noi' },
  // ---- end B-PR-32
  // ---- owr-s3-asks (N14): a customer's answer, "I paid", a thing we asked by hand done, a file it asks us for — to who may act on the
  // customer's orders (factory-domain sales/orders/office-notices.ts). {customer}: its name; {record}: the order (or what was asked
  // about). Never a person of the customer, an amount or a word it typed.
  'notifications.orders.customerApprovedDesign': { en: '{customer} approved the design of {record}', it: '{customer} ha approvato il design di {record}' },
  'notifications.orders.customerApprovedDesignChanges': { en: '{customer} approved the design of {record} with changes: read them in its thread', it: '{customer} ha approvato il design di {record} con modifiche: leggile nella sua conversazione' },
  'notifications.orders.customerRefusedDesign': { en: '{customer} refused the design of {record}: it waits on us', it: '{customer} ha rifiutato il design di {record}: ora tocca a noi' },
  'notifications.orders.customerAcceptedChange': { en: '{customer} accepted the changed order {record}', it: '{customer} ha accettato l’ordine modificato {record}' },
  'notifications.orders.customerRefusedChange': { en: '{customer} refused the changed order {record}: it waits on us', it: '{customer} ha rifiutato l’ordine modificato {record}: ora tocca a noi' },
  'notifications.orders.cameIn': { en: '{customer} sent an order: {record}', it: '{customer} ha inviato un ordine: {record}' },
  'notifications.orders.priceNotAsked': { en: '{record}: your price has its yes, but nobody at {customer} can be asked here. Ask them yourself', it: '{record}: il tuo prezzo ha il suo sì, ma qui da {customer} non si può chiedere a nessuno. Chiedi tu' },
  'notifications.orders.depositNotAsked': { en: '{record}: your change has its yes. Its deposit was not asked: this kind of deposit is switched off now', it: '{record}: la tua modifica ha il suo sì. La caparra non è stata chiesta: questo tipo ora è disattivato' },
  'notifications.orders.depositInWhole': { en: '{record}: your change has its yes. The customer is asked for one deposit on the whole order, not for the one you typed for the change', it: '{record}: la tua modifica ha il suo sì. Al cliente si chiede un solo acconto su tutto l’ordine, non quello che hai scritto per la modifica' },
  'notifications.orders.cameWithoutPrice': { en: '{customer} sent {record}: it has no price yet, you set it', it: '{customer} ha inviato {record}: manca il prezzo, lo indichi tu' },
  'notifications.orders.remindPrice': { en: '{record} of {customer} waits for its price', it: '{record} di {customer} aspetta il prezzo' },
  'notifications.orders.remindDesign': { en: '{record} of {customer} waits for its design', it: '{record} di {customer} aspetta il design' },
  'notifications.returns.here': { en: '{customer}: the goods of return {record} are here (pieces: {pieces})', it: '{customer}: la merce del reso {record} è arrivata (pezzi: {pieces})' },
  'notifications.returns.notHere': { en: '{customer}: a mistake, the goods of return {record} are not here (pieces: {pieces})', it: '{customer}: un errore, la merce del reso {record} non è arrivata (pezzi: {pieces})' },
  'notifications.returns.customerAsks': { en: '{customer} wants to send something back: {record}', it: '{customer} vuole restituire qualcosa: {record}' },
  'notifications.returns.customerSent': { en: '{customer} sent the goods back: {record} is on its way', it: '{customer} ha rispedito la merce: {record} è in viaggio' },
  'notifications.orders.customerAcceptedPrice': { en: '{customer} accepted the price of {record}', it: '{customer} ha accettato il prezzo di {record}' },
  'notifications.orders.customerRefusedPrice': { en: '{customer} finds the price of {record} too high: it waits on us', it: '{customer} trova troppo alto il prezzo di {record}: ora tocca a noi' },
  'notifications.orders.customerApprovedSample': { en: '{customer} approved the sample of {record}', it: '{customer} ha approvato il campione di {record}' },
  'notifications.orders.customerApprovedSampleChanges': { en: '{customer} approved the sample of {record} with changes: read them in its thread', it: '{customer} ha approvato il campione di {record} con modifiche: leggile nella sua conversazione' },
  'notifications.orders.customerRefusedSample': { en: '{customer} refused the sample of {record}: it waits on us', it: '{customer} ha rifiutato il campione di {record}: ora tocca a noi' },
  'notifications.orders.customerApprovedColour': { en: '{customer} approved the colour of {record}', it: '{customer} ha approvato il colore di {record}' },
  'notifications.orders.customerApprovedColourChanges': { en: '{customer} approved the colour of {record} with changes: read them in its thread', it: '{customer} ha approvato il colore di {record} con modifiche: leggile nella sua conversazione' },
  'notifications.orders.customerRefusedColour': { en: '{customer} refused the colour of {record}: it waits on us', it: '{customer} ha rifiutato il colore di {record}: ora tocca a noi' },
  'notifications.orders.customerApprovedLeather': { en: '{customer} approved the leather of {record}', it: '{customer} ha approvato il pellame di {record}' },
  'notifications.orders.customerApprovedLeatherChanges': { en: '{customer} approved the leather of {record} with changes: read them in its thread', it: '{customer} ha approvato il pellame di {record} con modifiche: leggile nella sua conversazione' },
  'notifications.orders.customerRefusedLeather': { en: '{customer} refused the leather of {record}: it waits on us', it: '{customer} ha rifiutato il pellame di {record}: ora tocca a noi' },
  'notifications.orders.customerPaid': { en: '{customer} says it paid for order {record}: record the payment, or say it did not arrive', it: '{customer} dice di aver pagato per l’ordine {record}: registra il pagamento o rispondi che non è arrivato' },
  'notifications.orders.customerSaidYes': { en: '{customer} said yes to {record}, and the order waits: open it and make the order', it: '{customer} ha detto sì a {record}, ma l’ordine aspetta: aprila e fai l’ordine' },
  'notifications.orders.customerAskedFile': { en: '{customer} asks for a file on {record}: send it from its chat', it: '{customer} chiede un file su {record}: invialo dalla sua conversazione' },
  'notifications.orders.customerAskedFileAgain': { en: '{customer} asks again for a file on {record}: send another one from its chat', it: '{customer} chiede di nuovo un file su {record}: inviane un altro dalla sua conversazione' },
  'notifications.orders.customerSentDocument': { en: '{customer} marked the document we asked for on {record} as sent', it: '{customer} ha segnato come inviato il documento richiesto su {record}' },
  'notifications.orders.customerSentMeasurements': { en: '{customer} marked the measurements we asked for on {record} as sent', it: '{customer} ha segnato come inviate le misure richieste su {record}' },
  'notifications.orders.customerAnsweredMessage': { en: '{customer} marked our message on {record} as answered', it: '{customer} ha segnato come risposto il nostro messaggio su {record}' },
  'notifications.orders.customerDidTask': { en: '{customer} marked our request on {record} as done', it: '{customer} ha segnato come fatta la nostra richiesta su {record}' },
  // ---- end owr-s3-asks
  'notifications.safety.productReport': { en: 'Product-safety report {record} came in: assess it', it: 'È arrivata la segnalazione di sicurezza {record}: valutala' },
  'notifications.safety.productAccident': { en: 'Product-safety report {record} came in with an accident: assess it and see whether the authority must be told', it: 'È arrivata la segnalazione di sicurezza {record} con un incidente: valutala e verifica se va informata l’autorità' },
  // B-W2b-394 (COL-027): a team-inbox mail given to a person ({record}: its subject, {title}: the inbox), and its follow-up that came
  // with no answer (the mail is open again in the queue). Both start notifications.mail. (the matrix's MAIL_ASSIGNED row).
  'notifications.mail.assigned': { en: '{actor} gave you a mail of {title}: {record}', it: '{actor} ti ha affidato una mail di {title}: {record}' },
  'notifications.mail.followUpDue': { en: 'No answer yet to {record} ({title}): it is back in your queue', it: 'Ancora nessuna risposta a {record} ({title}): è di nuovo nella tua coda' },
  // B-W2b-398 (LOG-063): a tracking problem on a shipment on its way, to the dispatch desk of its site ({record}: the shipment).
  'notifications.shipping.delayed': { en: 'Shipment {record} is late: check it with the carrier', it: 'La spedizione {record} è in ritardo: verificala con il vettore' },
  'notifications.shipping.addressProblem': { en: 'The carrier cannot deliver shipment {record} to its address: check it with the customer', it: 'Il vettore non riesce a consegnare la spedizione {record} all’indirizzo: verificalo con il cliente' },
  'notifications.shipping.failedDelivery': { en: 'The carrier failed to deliver shipment {record}: arrange a new delivery', it: 'Il vettore non è riuscito a consegnare la spedizione {record}: organizza una nuova consegna' },
  'notifications.shipping.noScan': { en: 'No carrier news on shipment {record} for days: ask the carrier', it: 'Nessuna notizia dal vettore sulla spedizione {record} da giorni: chiedi al vettore' },
  // A customer's package ({record}: its number at that customer), told to who may answer it (apps/factory-api modules/shipping/packages).
  'notifications.packages.asked': { en: '{customer} asks for package {record}: say yes, change it or say no', it: '{customer} chiede il pacco {record}: rispondi sì, modificalo o di’ di no' },
  'notifications.packages.changed': { en: '{customer} changed package {record}: answer it again', it: '{customer} ha modificato il pacco {record}: rispondi di nuovo' },
  'notifications.packages.agreed': { en: '{customer} said yes to the change of package {record}: pack it', it: '{customer} ha detto sì alla modifica del pacco {record}: preparalo' },
  'notifications.packages.takenBack': { en: '{customer} took package {record} back: nothing to do', it: '{customer} ha ritirato il pacco {record}: non c’è nulla da fare' },
  'notifications.packages.stop': { en: '{customer} asks to stop package {record} while it is packed: stop it, or say it is too late', it: '{customer} chiede di fermare il pacco {record} mentre viene preparato: fermalo o di’ che è troppo tardi' },
  'notifications.packages.unbilled': { en: 'The price of the transport of package {record} of {customer}{figure} is on no shipment now: bill it by hand', it: 'Il prezzo del trasporto del pacco {record} di {customer}{figure} non è più su nessuna spedizione: fatturalo a mano' },
  'notifications.packages.proposed': { en: 'The packing table proposes something else for package {record} of {customer}: answer it', it: 'Il banco di imballaggio propone altro per il pacco {record} di {customer}: rispondi' },
  // B-W2b-402 (FIN-128; modules/receivables/notices): a payment recorded, to who follows the customer and whose orders it pays
  // ({record}: the customer; {figure}: the amount, with the price grain); a deposit paid, to the order's maker and who releases
  // production at the company ({record}: the order). owr-s2-f15dep (the Owner's word 2026-12-03): production never waits for the deposit,
  // so the words say the money fact only.
  'notifications.payments.received': { en: 'Payment received from {record}{figure}', it: 'Pagamento ricevuto da {record}{figure}' },
  'notifications.payments.depositPaid': { en: 'Deposit paid on order {record}', it: 'Acconto pagato sull’ordine {record}' },
  // The Owner's bell for a rule of law, of safety or of money that got softer (org/softer.ts): what it lets through now, never an amount.
  // {record}: the company, the site or the group whose rule it is; {count}: how many, when one save made several softer.
  'notifications.rules.softer.quoteDiscount': { en: '{actor} changed a rule at {record}: more discount may be given without asking', it: '{actor} ha cambiato una regola di {record}: si può dare più sconto senza chiedere' },
  'notifications.rules.softer.quoteMargin': { en: '{actor} changed a rule at {record}: a quote may earn less before somebody must say yes', it: '{actor} ha cambiato una regola di {record}: un\'offerta può rendere meno prima che serva un sì' },
  'notifications.rules.softer.quoteMarginRole': { en: '{actor} changed a rule at {record}: the quotes of one role may earn less before somebody must say yes', it: '{actor} ha cambiato una regola di {record}: le offerte di un ruolo possono rendere meno prima che serva un sì' },
  'notifications.rules.softer.quoteDeposit': { en: '{actor} changed a rule at {record}: a customer pays less before we start', it: '{actor} ha cambiato una regola di {record}: un cliente paga meno prima che iniziamo' },
  'notifications.rules.softer.cancelFee': { en: '{actor} changed a rule at {record}: a cancelled order costs the customer less', it: '{actor} ha cambiato una regola di {record}: un ordine annullato costa meno al cliente' },
  'notifications.rules.softer.returnFee': { en: '{actor} changed a rule at {record}: a return costs the customer less', it: '{actor} ha cambiato una regola di {record}: un reso costa meno al cliente' },
  'notifications.rules.softer.invoiceQuantity': { en: '{actor} changed a rule at {record}: a supplier’s invoice may count more than came in', it: '{actor} ha cambiato una regola di {record}: la fattura di un fornitore può contare più di quanto è arrivato' },
  'notifications.rules.softer.invoicePrice': { en: '{actor} changed a rule at {record}: a supplier’s invoice may ask more than the order said', it: '{actor} ha cambiato una regola di {record}: la fattura di un fornitore può chiedere più dell’ordine' },
  'notifications.rules.softer.leatherMore': { en: '{actor} changed a rule at {record}: leather may differ more from its paper', it: '{actor} ha cambiato una regola di {record}: la pelle può differire di più dal suo documento' },
  'notifications.rules.softer.smallRest': { en: '{actor} changed a rule at {record}: a bigger small rest is not asked from a customer', it: '{actor} ha cambiato una regola di {record}: a un cliente non si chiede più un piccolo resto più alto' },
  'notifications.rules.softer.costKeeper': { en: '{actor} changed a rule at {record}: one person may make and approve a cost', it: '{actor} ha cambiato una regola di {record}: una sola persona può fare e approvare un costo' },
  'notifications.rules.softer.backDays': { en: '{actor} changed a rule at {record}: a stock move may be dated further back', it: '{actor} ha cambiato una regola di {record}: un movimento di magazzino può avere una data più vecchia' },
  'notifications.rules.softer.adjustYes': { en: '{actor} changed a rule at {record}: a bigger stock correction needs no yes', it: '{actor} ha cambiato una regola di {record}: una correzione di magazzino più grande non ha bisogno di un sì' },
  'notifications.rules.softer.countYes': { en: '{actor} changed a rule at {record}: who counts the stock may also say yes to the count', it: '{actor} ha cambiato una regola di {record}: chi conta il magazzino può anche dire sì all’inventario' },
  'notifications.rules.softer.receiveYes': { en: '{actor} changed a rule at {record}: who takes goods in may also say yes to their bill', it: '{actor} ha cambiato una regola di {record}: chi riceve la merce può anche dire sì alla sua fattura' },
  'notifications.rules.softer.whoReleases': { en: '{actor} changed a rule at {record}: finished pieces need a second person less often', it: '{actor} ha cambiato una regola di {record}: i capi finiti hanno bisogno di una seconda persona meno spesso' },
  'notifications.rules.softer.whoLetsGo': { en: '{actor} changed a rule at {record}: who put goods on hold may also let them go', it: '{actor} ha cambiato una regola di {record}: chi ha bloccato la merce può anche sbloccarla' },
  'notifications.rules.softer.leatherReport': { en: '{actor} changed a rule at {record}: a report of the supplier is enough for leather again', it: '{actor} ha cambiato una regola di {record}: per la pelle basta di nuovo il rapporto del fornitore' },
  'notifications.rules.softer.smallestGroup': { en: '{actor} changed a rule at {record}: figures are shown for smaller groups of people', it: '{actor} ha cambiato una regola di {record}: i dati si vedono per gruppi di persone più piccoli' },
  'notifications.rules.softer.figureRoles': { en: '{actor} changed a rule at {record}: one more role sees the figures of one person', it: '{actor} ha cambiato una regola di {record}: un altro ruolo vede i dati di una sola persona' },
  'notifications.rules.softer.noSkill': { en: '{actor} changed a rule at {record}: a worker without the skill for a step is held back less', it: '{actor} ha cambiato una regola di {record}: un addetto senza la competenza per una fase è fermato di meno' },
  'notifications.rules.softer.lockReport': { en: '{actor} changed a rule at {record}: locking a machine reports no danger any more', it: '{actor} ha cambiato una regola di {record}: bloccare una macchina non segnala più un pericolo' },
  'notifications.rules.softerMany': { en: '{actor} made {count} rules at {record} softer: look in Settings › Rules', it: '{actor} ha reso meno severe {count} regole di {record}: guarda in Impostazioni › Regole' },
  // B-W2b-403 (FIN-169): money notifications.
  // A supplier's invoice ({title}: the supplier) waits for the reader's yes; the answer to who prepared it.
  'notifications.payables.yesAsked': { en: 'Invoice {record} of {title} waits for your yes', it: 'La fattura {record} di {title} aspetta il tuo sì' },
  'notifications.payables.yesSaid': { en: '{actor} said yes to invoice {record} of {title}: it can be paid', it: '{actor} ha detto sì alla fattura {record} di {title}: si può pagare' },
  'notifications.payables.noSaid': { en: '{actor} said no to invoice {record} of {title}: the reason is on it', it: '{actor} ha detto no alla fattura {record} di {title}: il motivo è lì' },
  'notifications.payables.claimSettled': { en: 'Claim {record}: the credit note of {title} is here, and the claim is closed', it: 'Reclamo {record}: la nota di credito di {title} è arrivata e il reclamo è chiuso' },
  'notifications.payables.claimUntied': { en: 'Claim {record}: the credit note of {title} was not for it. The claim is open again', it: 'Reclamo {record}: la nota di credito di {title} non era per questo. Il reclamo è di nuovo aperto' },
  'notifications.payables.claimAsked': { en: 'Credit note {record} of {title}: is it for one of your claims?', it: 'Nota di credito {record} di {title}: è per uno dei tuoi reclami?' },
  // The factory's own bank account: to every Owner, always at once (preferences ALWAYS_TOLD_PREFIX); {what}: the last four before and after.
  'notifications.bank.set': { en: '{actor} wrote a bank account for {record} ({time}): {what}. Your customers pay to it from now on. Not right? Change it back at once', it: '{actor} ha scritto un conto bancario per {record} ({time}): {what}. Da ora i clienti pagano lì. Non va bene? Rimettilo subito a posto' },
  'notifications.bank.changed': { en: '{actor} changed the bank account of {record} ({time}): {what}. Your customers pay to the new one from now on. Not right? Change it back at once', it: '{actor} ha cambiato il conto bancario di {record} ({time}): {what}. Da ora i clienti pagano su quello nuovo. Non va bene? Rimettilo subito a posto' },
  'notifications.bank.removed': { en: '{actor} took away the bank account of {record} ({time}): {what}. Not right? Write it again at once', it: '{actor} ha tolto il conto bancario di {record} ({time}): {what}. Non va bene? Riscrivilo subito' },
  'notifications.bank.details': { en: '{actor} changed the name or the bank on the account of {record} ({time}): {what}. The number is the same. Not right? Change it back at once', it: "{actor} ha cambiato l'intestatario o la banca del conto di {record} ({time}): {what}. Il numero è lo stesso. Non va bene? Rimettilo subito a posto" },
  'notifications.bank.byYou': { en: 'The bank account of {record} changed under your name ({time}): {what}. Not you? Put the account back now, then change your password, and call an Owner: they were told', it: 'Il conto bancario di {record} è cambiato a tuo nome ({time}): {what}. Non sei stato tu? Rimetti subito il conto, poi cambia la password e chiama un titolare: i titolari sono già avvisati' },
  'notifications.bank.byYouAlone': { en: 'The bank account of {record} changed under your name ({time}): {what}. Not you? Put the account back now, then change your password', it: 'Il conto bancario di {record} è cambiato a tuo nome ({time}): {what}. Non sei stato tu? Rimetti subito il conto, poi cambia la password' },
  'notifications.bank.added': { en: '{actor} added a bank account to {record} ({time}): {what}. Invoices may name it from now on. You do not know it? Send no invoice with it, and ask {actor} now', it: '{actor} ha aggiunto un conto bancario a {record} ({time}): {what}. Da ora le fatture possono riportarlo. Non lo conosci? Non inviare fatture con quel conto e chiedi subito a {actor}' },
  'notifications.bank.addedByYou': { en: 'A bank account was added to {record} under your name ({time}): {what}. Not you? Change your password now, and call an Owner: they were told', it: 'A {record} è stato aggiunto un conto bancario a tuo nome ({time}): {what}. Non sei stato tu? Cambia subito la password e chiama un titolare: i titolari sono già avvisati' },
  'notifications.bank.addedByYouAlone': { en: 'A bank account was added to {record} under your name ({time}): {what}. Not you? Change your password now', it: 'A {record} è stato aggiunto un conto bancario a tuo nome ({time}): {what}. Non sei stato tu? Cambia subito la password' },
  'notifications.bank.onPapers': { en: '{actor} put papers of {record} into use that name another bank account ({time}): {what}. Customers may pay to it. Not right? Take that look back at once', it: '{actor} ha messo in uso documenti di {record} con un altro conto bancario ({time}): {what}. I clienti possono pagare lì. Non va bene? Ritira subito quell’aspetto' },
  'notifications.bank.onPapersByYou': { en: 'Papers of {record} that name another bank account came into use under your name ({time}): {what}. Not you? Take that look back now, then change your password, and call an Owner: they were told', it: 'Documenti di {record} con un altro conto bancario sono in uso a tuo nome ({time}): {what}. Non sei stato tu? Ritira subito quell’aspetto, poi cambia la password e chiama un titolare: i titolari sono già avvisati' },
  'notifications.bank.onPapersByYouAlone': { en: 'Papers of {record} that name another bank account came into use under your name ({time}): {what}. Not you? Take that look back now, then change your password', it: 'Documenti di {record} con un altro conto bancario sono in uso a tuo nome ({time}): {what}. Non sei stato tu? Ritira subito quell’aspetto, poi cambia la password' },
  'notifications.money.sdiRejected': { en: 'Invoice {record} was rejected by SDI: fix it and send it again with the same number and date', it: 'La fattura {record} è stata scartata dallo SDI: correggila e inviala di nuovo con lo stesso numero e la stessa data' },
  'notifications.money.overdue': { en: '{record}: {count} overdue invoices, a reminder waits for a yes', it: '{record}: {count} fatture scadute, un sollecito attende un sì' },
  'notifications.money.reconciliationDifference': { en: 'Payments do not reconcile at {record}: {count} payment checks failed', it: 'I pagamenti non quadrano in {record}: {count} controlli sui pagamenti non superati' },
  // B-CP-021 (customer page plan C3): the customer changed its own price in its portal ({record}: the order), told only to price
  // holders of the order; never an amount, never "not equal" (the price check says it to whoever opens it).
  'notifications.priceCheck.customerChanged': { en: "Customer's price changed on order {record}", it: "Il prezzo del cliente è cambiato sull’ordine {record}" },
} as const satisfies Record<string, { readonly en: string; readonly it: string }>
export type MessageKey = keyof typeof MESSAGE_TEMPLATES
export const MESSAGE_KEYS = Object.freeze(Object.keys(MESSAGE_TEMPLATES)) as readonly MessageKey[]
export const isMessageKey = (value: unknown): value is MessageKey => typeof value === 'string' && Object.hasOwn(MESSAGE_TEMPLATES, value)

/** Every {name} the sentences of a key use, in both languages. */
export const factsOf = (key: MessageKey): readonly string[] => [...new Set([...`${MESSAGE_TEMPLATES[key].en} ${MESSAGE_TEMPLATES[key].it}`.matchAll(/\{(\w+)\}/g)].map((found) => found[1]!))]

export const DIGEST_LOCALES = ['en', 'it'] as const
export type DigestLocale = (typeof DIGEST_LOCALES)[number]

/** Code words the sentences use ({status}, {kind}), per language. */
export const CODE_WORDS = {
  status: { APPROVED: { en: 'approved', it: 'approvato' }, REJECTED: { en: 'rejected', it: 'rifiutato' } },
} as const

/** A param that is an amount: `{ $money: grain, value }` with `{ minor, currency }` or a margin % string. */
function figureText(params: Readonly<Record<string, unknown>>, locale: DigestLocale): string {
  const parts: string[] = []
  const net = params.netAmount
  if (isMarkedJson(net)) {
    const value = net.value as { minor?: unknown; currency?: unknown }
    if (typeof value?.minor === 'number' && typeof value.currency === 'string') parts.push(`${value.currency} ${fromMinorUnits(value.minor, value.currency).toFixed(minorPlaces(value.currency))}`)
  }
  const margin = params.marginPct
  if (isMarkedJson(margin) && typeof margin.value === 'string') parts.push(`${locale === 'it' ? 'margine' : 'margin'} ${new Dec(margin.value).toFixed(1)} %`)
  return parts.length === 0 ? '' : ` (${parts.join(', ')})`
}

/**
 * A notification's sentence in a language: its key's template with the record's label, the people's names (unknown:
 * "Someone"), and the amounts its params hold (only those the reader was given). An unknown key says so plainly.
 */
export function sentenceOf(
  notification: { readonly messageKey: string; readonly params: unknown; readonly recordLabel: string; readonly actorId: string | null },
  names: ReadonlyMap<string, string>,
  locale: DigestLocale,
): string {
  const params = (notification.params && typeof notification.params === 'object' ? notification.params : {}) as Record<string, unknown>
  const template = isMessageKey(notification.messageKey) ? MESSAGE_TEMPLATES[notification.messageKey][locale] : locale === 'it' ? 'Novità su {record}' : 'News on {record}'
  const someone = locale === 'it' ? 'Qualcuno' : 'Someone'
  const actorId = typeof params.actorId === 'string' ? params.actorId : notification.actorId
  const status = typeof params.status === 'string' && Object.hasOwn(CODE_WORDS.status, params.status) ? CODE_WORDS.status[params.status as keyof typeof CODE_WORDS.status][locale] : String(params.status ?? '')
  const values: Record<string, string> = {
    ...plainFacts(params, String),
    actor: actorId ? (names.get(actorId) ?? someone) : locale === 'it' ? 'Il sistema' : 'The system',
    record: notification.recordLabel,
    kind: typeof params.kindLabel === 'string' ? params.kindLabel : String(params.kind ?? ''),
    status,
    figure: figureText(params, locale),
  }
  return template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')
}

/**
 * A notification's params as its reader may see them NOW: an amount (marked with its grain) stays only while they hold
 * that grain (it was put there only when they held it at fan-out; a grain taken away since takes the amount away too).
 */
export function paramsFor(params: unknown, held: ReadonlySet<Grain>): Record<string, unknown> {
  const source = (params && typeof params === 'object' && !Array.isArray(params) ? params : {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries(source).filter(([, value]) => !isMarkedJson(value) || held.has(value.$money)))
}

/** The user ids a notification's sentence names (to read their names once for a page). */
export function peopleOf(notification: { readonly params: unknown; readonly actorId: string | null }): string[] {
  const params = (notification.params && typeof notification.params === 'object' ? notification.params : {}) as Record<string, unknown>
  return [notification.actorId, typeof params.actorId === 'string' ? params.actorId : null].filter((id): id is string => typeof id === 'string')
}

// ---- grouping (PLT-142: "ORD-2026-0042: 10 changes in 5 minutes · Show") --------------------------------------------------

/** Notifications of one person, record and category this close together share a group. */
export const GROUP_WINDOW_MS = 15 * 60_000

/** The group key of a new notification: its neighbour's when that one is of the same person, record and category and recent enough; else its own id. */
export function groupKeyFor(previous: { readonly groupKey: string | null; readonly id: string; readonly createdAt: Date } | null, ownId: string, now: Date): string {
  if (previous && now.getTime() - previous.createdAt.getTime() <= GROUP_WINDOW_MS) return previous.groupKey ?? previous.id
  return ownId
}

// ---- B-TH-045 (threads plan TH-3; production lane T6): one action that writes on several records at once (a note to N records, the
// answer to N orders of one customer) names a batch; each reader's notifications of that batch and category are ONE group, whatever
// their records — "mentioned you on 12 orders" is one bell item. Rows are per reader and made only for the records that reader may
// read, so the group's count and newest record are that reader's own. The office bell (office) and the portal bell (partner) alike.
export const batchGroupKey = (batchId: string, category: string): string => `batch:${batchId}:${category}`

/** The number of different records among a group's rows (a batch group spans several; a record group one). */
export const recordsInGroup = (rows: readonly { readonly recordType: string; readonly recordId: string }[]): number => new Set(rows.map((row) => `${row.recordType}:${row.recordId}`)).size
// ---- end B-TH-045

// ---- B-SA-051 (Sales page plan R9 "ONE bell mechanism per change"; review C-7): one change of one sales order is ONE bell item per
// reader. Its batch is the command that made it and the order — the system line on the order's thread (B-SA-052, idempotent per
// correlation and order), the floor notes on its open work orders (B-SA-053) and the order's own status or promise move
// (view-follow's FOLLOWING rule) all fold into it, whichever event the fan-out reads first. A worker handler's command keeps its
// event's correlation (outbox/dispatch), so the handler that writes the system line names the same batch as the request.

/** The batch of one change of one order: the correlation (request) that made it and the order's id. */
export const orderChangeBatch = (correlationId: string, orderId: string): string => `order-change:${correlationId}:${orderId}`

/** The most characters of what changed a bell sentence quotes. */
export const CHANGE_WHAT_MAX = 120

/** What changed, in a bell sentence: the change note's first line, trimmed, without its closing stop, cut at CHANGE_WHAT_MAX. */
export function changeWhatOf(bodyText: string): string {
  const first = bodyText.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  const bare = first.replace(/[\s.:;,]+$/u, '')
  return bare.length <= CHANGE_WHAT_MAX ? bare : `${bare.slice(0, CHANGE_WHAT_MAX - 1).trimEnd()}…`
}
// ---- end B-SA-051

// ---- snooze (H: "until a time or new activity") ---------------------------------------------------------------------------

export const SNOOZE_MAX_DAYS = 90
const DAY_MS = 86_400_000

/** What is wrong with a snooze until this time (null: nothing). A null time is "until there is new activity on the record". */
export function snoozeProblem(until: Date | null, now: Date): string | null {
  if (until === null) return null
  if (until.getTime() <= now.getTime()) return said('Snooze until a later time.', 'Rimanda a un’ora più tardi.')
  if (until.getTime() - now.getTime() > SNOOZE_MAX_DAYS * DAY_MS) return said(`Snooze for at most ${SNOOZE_MAX_DAYS} days.`, `Rimanda al massimo di ${SNOOZE_MAX_DAYS} giorni.`)
  return null
}

/**
 * Whether a notification is snoozed now: until a time not yet come, or until new activity and none came (no newer
 * notification of the same person on the same record since it was snoozed).
 */
export function isSnoozedNow(notification: { readonly snoozedAt: Date | null; readonly snoozedUntil: Date | null }, now: Date, latestOnRecord: Date | null): boolean {
  if (notification.snoozedAt === null) return false
  if (notification.snoozedUntil !== null) return notification.snoozedUntil.getTime() > now.getTime()
  return latestOnRecord === null || latestOnRecord.getTime() <= notification.snoozedAt.getTime()
}

/** The state a notification is in now. */
export function stateOf(notification: { readonly doneAt: Date | null; readonly snoozedAt: Date | null; readonly snoozedUntil: Date | null }, now: Date, latestOnRecord: Date | null): NotificationState {
  if (notification.doneAt !== null) return 'DONE'
  return isSnoozedNow(notification, now, latestOnRecord) ? 'SNOOZED' : 'OPEN'
}

/** The most notifications one call marks (Mark read N, done, snooze). */
export const BULK_MAX = 200

// ---- the daily digest (the one way a notification reaches e-mail in W2a) --------------------------------------------------

/** The digest's ReportSubscription key (views.prisma): one per person, off by default (no row = off). */
export const DIGEST_REPORT_KEY = 'notifications.digest'
/** What a digest holds when the person turns it on without choosing: mentions, assignments, approvals and alerts. */
export const DIGEST_DEFAULT_CATEGORIES: readonly NotificationCategory[] = Object.freeze(['MENTION', 'ASSIGNMENT', 'APPROVAL', 'ALERT'])
export const DIGEST_DEFAULT_TIME = '08:00'
export const DIGEST_DEFAULT_WEEKDAYS: readonly number[] = Object.freeze([1, 2, 3, 4, 5])
/** The most notifications one digest lists (the rest: "and N more in the app"). */
export const DIGEST_MAX_ITEMS = 50
/** A digest looks back at most this far (the first one, or after a long pause). */
export const DIGEST_LOOKBACK_MS = 7 * DAY_MS

export interface DigestSettings {
  readonly on: boolean
  readonly sendTime: string
  readonly weekdays: readonly number[]
  readonly categories: readonly NotificationCategory[]
}

const SEND_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

/** What is wrong with the digest's settings as sent (empty: nothing). */
export function digestProblems(settings: DigestSettings): Issue[] {
  const problems: Issue[] = []
  if (!SEND_TIME.test(settings.sendTime)) problems.push({ path: 'body/sendTime', ...inWords('A time of day is HH:MM.', 'Scrivi l’ora con ore e minuti.') })
  const days = settings.weekdays
  if (days.length === 0 || days.some((day, index) => !Number.isInteger(day) || day < 1 || day > 7 || (index > 0 && day <= days[index - 1]!))) problems.push({ path: 'body/weekdays', ...inWords('Weekdays are 1 (Monday) to 7 (Sunday), ascending, at least one.', 'Scegli almeno un giorno, da 1 (lunedì) a 7 (domenica).') })
  if (settings.categories.length === 0) problems.push({ path: 'body/categories', ...inWords('Choose at least one kind of notification.', 'Scegli almeno un tipo di notifica.') })
  else if (new Set(settings.categories).size !== settings.categories.length) problems.push({ path: 'body/categories', ...inWords('A kind is listed twice.', 'Un tipo c’è due volte.') })
  return problems
}

/** The digest's settings as stored (ReportSubscription.params.categories), read leniently. */
export function digestCategoriesOf(params: unknown): NotificationCategory[] {
  const value = (params as { categories?: unknown } | null)?.categories
  const listed = Array.isArray(value) ? value.filter((entry): entry is NotificationCategory => (NOTIFICATION_CATEGORIES as readonly unknown[]).includes(entry)) : []
  return listed.length > 0 ? [...new Set(listed)] : [...DIGEST_DEFAULT_CATEGORIES]
}

/**
 * Whether a digest is due: today (in its zone) is one of its weekdays, its time of day has come, and none was sent since
 * that moment. `clock` is HH:MM now in the zone; `sentToday` whether one went out today already.
 */
export function digestDue(settings: { readonly sendTime: string; readonly weekdays: readonly number[] }, at: { readonly weekday: number; readonly clock: string }, sentToday: boolean): boolean {
  return !sentToday && settings.weekdays.includes(at.weekday) && at.clock >= settings.sendTime
}

/** The digest's subject and text lines in a language (one line per notification, newest first). */
export function digestText(
  items: readonly { readonly messageKey: string; readonly params: unknown; readonly recordLabel: string; readonly actorId: string | null }[],
  more: number,
  names: ReadonlyMap<string, string>,
  locale: DigestLocale,
): { readonly subject: string; readonly lines: readonly string[] } {
  const count = items.length + more
  const subject = locale === 'it' ? `${count === 1 ? '1 notifica' : `${count} notifiche`} da guardare` : `${count === 1 ? '1 notification' : `${count} notifications`} to look at`
  const lines = items.map((item) => `• ${sentenceOf(item, names, locale)}`)
  if (more > 0) lines.push(locale === 'it' ? `… e altre ${more} nell’app.` : `… and ${more} more in the app.`)
  return { subject, lines }
}
