/**
 * The words of the pages a buyer opens from our mail, in five languages: the parcel, thank you, what went wrong, no more review
 * mails. Polite in each (lei, Sie, vous, usted), as in every other text for a buyer. `{…}` is filled in by the page. The reasons
 * and wishes are also what the chat shows: the server holds the same words (apps/api/src/services/outside/answer-words.ts), and a
 * test holds the two together. Pure.
 */
import type { Lang } from './languages'

export const REASONS = ['SIZE', 'LATE', 'BROKEN', 'PHOTO', 'WRONG_ITEM', 'OTHER'] as const
export const WISHES = ['SIZE', 'MONEY', 'ANSWER', 'NOTHING'] as const
export type Reason = (typeof REASONS)[number]
export type Wish = (typeof WISHES)[number]

const EN = {
  ask: 'Any question?', write: 'Write to us', shop: 'the shop',
  linkOff: 'This link does not work any more', linkOffS: 'Open the newest mail from us, or write to us.', linkOffS0: 'Open the newest mail from the shop.',
  down: 'This page does not answer now', downS: 'Try again in a minute.', again: 'Try again',
  parcel: {
    today: 'It comes today', tomorrow: 'It comes tomorrow', way: 'It is on the way', comes: 'It comes: {day}', noDay: 'The carrier has not said a day yet.',
    soon: 'We are packing it', packed: 'It is packed', soonS: 'You see here when it leaves.',
    late: 'It comes later', newDay: 'New day: {day}, not {old}', newDayOnly: 'New day: {day}', lateNoDay: 'It should have been here on {day}. The carrier has not said a new day yet.',
    here: 'It is here', hereS: 'Delivered on {day} at {time}', hereS0: 'The carrier says that it is delivered.',
    missed: 'The driver did not reach you', missedS: 'Pick a new day or a place at the carrier.', problem: 'There is a problem on the way', problemS: 'Write to us. We ask the carrier.',
    back: 'It goes back to us', backS: 'Write to us, and we find a way together.', cancelled: 'This parcel was cancelled', cancelledS: 'Write to us when you did not expect that.',
    lost: 'We cannot find this parcel', lostS: 'Look at the number in your mail, or write to us.', lostS0: 'Look at the number in your mail.', again: 'Type the number again', look: 'Look', type: 'Type the number first',
    from: 'has left', fromNext: 'starts here', now: 'is here now', to: 'your town', steps: { order: 'We have your order', packed: 'Packed', left: 'Left our house', way: 'On the way', driver: 'With the driver', door: 'At your door' },
    carrier: 'Change day or place at {carrier}', carrierOnly: 'Open the page of the carrier', copy: 'Copy', copied: 'Copied', number: 'Parcel number', items: 'In this parcel', size: 'Size', path: 'The way of the parcel',
  },
  mails: {
    title: 'You get no more review mails', sub: 'We have noted it now. You do not need to do anything.', yes1: 'Mails about your order and your parcel', yes2: 'Answers when you write to us', no1: 'Questions for a review',
    undo: 'That was a mistake: send them again', all: 'For:', back: 'You get them again', backS: 'We ask you for a review after an order again.', failed: 'It did not work. Please press again.',
    offTitle: 'This link did not work', offS: 'Write to us, and we take you off the list.',
  },
  happy: {
    title: 'Thank you!', sub: 'We are happy that all is well with your order.', more: 'Do you want to tell others?', moreS: 'Good or bad: your own words help other buyers.', button: 'Write a review', later: 'You can close this page.', order: 'Your order',
    channel: '{channel} asks you for a review by itself. We send nothing more.', tell: 'Tell the shop: all is well', told: 'The shop knows it now. Thank you!',
  },
  unhappy: {
    title: 'We are sorry. What went wrong?', sub: 'Your answer goes to a person of {shop}, not to a machine.', words: 'Tell us more (you do not have to)', want: 'What would help you?',
    reasons: { SIZE: 'Wrong size', LATE: 'Came late', BROKEN: 'Broken', PHOTO: 'Not like the photo', WRONG_ITEM: 'Wrong item', OTHER: 'Something else' }, wishes: { SIZE: 'Another size', MONEY: 'Money back', ANSWER: 'An answer', NOTHING: 'Nothing, only tell you' },
    photo: 'Add a photo', photoOff: 'Take this photo away', photoMax: '{n} photos at most', photoBig: 'This photo is too big (10 MB at most).', photoKind: 'This file is not a photo.', send: 'Send', sending: 'Sending…', pick: 'Press first what went wrong',
    review: 'You can also write a public review:', reviewButton: 'Write a review', failed: 'It did not arrive. Your words stay here: press again.', done: 'Thank you. We have your answer.', doneS: 'We write to you as soon as we can, at the address of your order.', doneNothing: 'You do not need to do anything more.', more: 'Tell us one more thing',
  },
}
export type BuyerWords = typeof EN

export const BUYER: Record<Lang, BuyerWords> = {
  en: EN,
  it: {
    ask: 'Ha una domanda?', write: 'Ci scriva', shop: 'il negozio',
    linkOff: 'Questo link non funziona più', linkOffS: 'Apra la nostra ultima e-mail, oppure ci scriva.', linkOffS0: 'Apra l’ultima e-mail del negozio.',
    down: 'Questa pagina ora non risponde', downS: 'Riprovi tra un minuto.', again: 'Riprova',
    parcel: {
      today: 'Arriva oggi', tomorrow: 'Arriva domani', way: 'È in viaggio', comes: 'Arrivo: {day}', noDay: 'Il corriere non ha ancora comunicato il giorno.',
      soon: 'Lo stiamo preparando', packed: 'È imballato', soonS: 'Qui vede quando parte.',
      late: 'Arriva più tardi', newDay: 'Nuovo giorno: {day}, non più {old}', newDayOnly: 'Nuovo giorno: {day}', lateNoDay: 'Doveva arrivare {day}. Il corriere non ha ancora comunicato un nuovo giorno.',
      here: 'È arrivato', hereS: 'Consegnato {day} alle {time}', hereS0: 'Secondo il corriere è stato consegnato.',
      missed: 'Il corriere non ha trovato nessuno', missedS: 'Scelga un nuovo giorno o un punto di ritiro presso il corriere.', problem: 'C’è un problema con la consegna', problemS: 'Ci scriva: chiediamo noi al corriere.',
      back: 'Il pacco torna da noi', backS: 'Ci scriva: troviamo insieme una soluzione.', cancelled: 'Questa spedizione è stata annullata', cancelledS: 'Ci scriva, se non se lo aspettava.',
      lost: 'Non troviamo questo pacco', lostS: 'Controlli il numero nella nostra e-mail, oppure ci scriva.', lostS0: 'Controlli il numero nella nostra e-mail.', again: 'Inserisca di nuovo il numero', look: 'Cerca', type: 'Prima inserisca il numero',
      from: 'partito', fromNext: 'parte da qui', now: 'ora è qui', to: 'la sua città', steps: { order: 'Abbiamo ricevuto il suo ordine', packed: 'Imballato', left: 'Partito da noi', way: 'In viaggio', driver: 'In consegna', door: 'Consegnato' },
      carrier: 'Cambi giorno o luogo su {carrier}', carrierOnly: 'Apra la pagina del corriere', copy: 'Copia', copied: 'Copiato', number: 'Numero del pacco', items: 'In questo pacco', size: 'Taglia', path: 'Il viaggio del pacco',
    },
    mails: {
      title: 'Non riceverà più richieste di recensione', sub: 'È già tutto registrato. Non deve fare altro.', yes1: 'Le e-mail sul suo ordine e sul pacco', yes2: 'Le risposte quando ci scrive', no1: 'Richieste di recensione',
      undo: 'È stato un errore: voglio riceverle', all: 'Per:', back: 'Le riceverà di nuovo', backS: 'Dopo un ordine le chiederemo di nuovo una recensione.', failed: 'Non ha funzionato. Prema ancora una volta.',
      offTitle: 'Questo link non ha funzionato', offS: 'Ci scriva, e la togliamo dalla lista.',
    },
    happy: {
      title: 'Grazie!', sub: 'Siamo felici che con il suo ordine sia tutto a posto.', more: 'Vuole dirlo ad altri?', moreS: 'Bene o male: le sue parole aiutano chi compra.', button: 'Scriva una recensione', later: 'Può chiudere questa pagina.', order: 'Il suo ordine',
      channel: '{channel} le chiederà una recensione. Noi non mandiamo altro.', tell: 'Lo dica al negozio: tutto bene', told: 'Ora il negozio lo sa. Grazie!',
    },
    unhappy: {
      title: 'Ci dispiace. Cosa è andato storto?', sub: 'La sua risposta la legge una persona, non una macchina ({shop}).', words: 'Ci racconti di più (se vuole)', want: 'Che cosa desidera?',
      reasons: { SIZE: 'Taglia sbagliata', LATE: 'Arrivato tardi', BROKEN: 'Rotto', PHOTO: 'Diverso dalla foto', WRONG_ITEM: 'Articolo sbagliato', OTHER: 'Altro' }, wishes: { SIZE: 'Un’altra taglia', MONEY: 'Il rimborso', ANSWER: 'Una risposta', NOTHING: 'Niente, volevo solo dirlo' },
      photo: 'Aggiunga una foto', photoOff: 'Tolga questa foto', photoMax: 'Al massimo {n} foto', photoBig: 'Questa foto è troppo grande (al massimo 10 MB).', photoKind: 'Questo file non è una foto.', send: 'Invia', sending: 'Invio…', pick: 'Prima scelga cosa è andato storto',
      review: 'Può anche scrivere una recensione pubblica:', reviewButton: 'Scriva una recensione', failed: 'Non è arrivata. Le sue parole restano qui: prema ancora una volta.', done: 'Grazie. Abbiamo ricevuto la sua risposta.', doneS: 'Le scriviamo appena possibile, all’indirizzo del suo ordine.', doneNothing: 'Non deve fare altro.', more: 'Ci dica ancora una cosa',
    },
  },
  de: {
    ask: 'Haben Sie eine Frage?', write: 'Schreiben Sie uns', shop: 'unser Shop',
    linkOff: 'Dieser Link funktioniert nicht mehr', linkOffS: 'Öffnen Sie unsere neueste E-Mail oder schreiben Sie uns.', linkOffS0: 'Öffnen Sie die neueste E-Mail des Shops.',
    down: 'Diese Seite antwortet gerade nicht', downS: 'Bitte versuchen Sie es in einer Minute noch einmal.', again: 'Noch einmal versuchen',
    parcel: {
      today: 'Es kommt heute', tomorrow: 'Es kommt morgen', way: 'Es ist unterwegs', comes: 'Ankunft: {day}', noDay: 'Der Paketdienst hat noch keinen Tag genannt.',
      soon: 'Wir packen es gerade', packed: 'Es ist verpackt', soonS: 'Hier sehen Sie, wann es losgeht.',
      late: 'Es kommt später', newDay: 'Neuer Tag: {day}, nicht mehr {old}', newDayOnly: 'Neuer Tag: {day}', lateNoDay: 'Es sollte am {day} ankommen. Der Paketdienst hat noch keinen neuen Tag genannt.',
      here: 'Es ist da', hereS: 'Zugestellt am {day} um {time}', hereS0: 'Laut Paketdienst ist es zugestellt.',
      missed: 'Der Fahrer hat Sie nicht angetroffen', missedS: 'Wählen Sie beim Paketdienst einen neuen Tag oder Ort.', problem: 'Unterwegs gibt es ein Problem', problemS: 'Schreiben Sie uns: Wir fragen beim Paketdienst nach.',
      back: 'Es geht zu uns zurück', backS: 'Schreiben Sie uns, dann finden wir eine Lösung.', cancelled: 'Diese Sendung wurde storniert', cancelledS: 'Schreiben Sie uns, wenn Sie das nicht erwartet haben.',
      lost: 'Wir finden dieses Paket nicht', lostS: 'Prüfen Sie die Nummer in unserer E-Mail oder schreiben Sie uns.', lostS0: 'Prüfen Sie die Nummer in unserer E-Mail.', again: 'Nummer noch einmal eingeben', look: 'Suchen', type: 'Geben Sie zuerst die Nummer ein',
      from: 'losgeschickt', fromNext: 'hier geht es los', now: 'ist jetzt hier', to: 'Ihr Ort', steps: { order: 'Bestellung erhalten', packed: 'Verpackt', left: 'Bei uns abgeholt', way: 'Unterwegs', driver: 'In Zustellung', door: 'Zugestellt' },
      carrier: 'Tag oder Ort bei {carrier} ändern', carrierOnly: 'Seite des Paketdienstes öffnen', copy: 'Kopieren', copied: 'Kopiert', number: 'Paketnummer', items: 'In diesem Paket', size: 'Größe', path: 'Der Weg des Pakets',
    },
    mails: {
      title: 'Sie bekommen keine E-Mails mehr zu Bewertungen', sub: 'Das ist schon gespeichert. Sie müssen nichts mehr tun.', yes1: 'E-Mails zu Ihrer Bestellung und Ihrem Paket', yes2: 'Antworten, wenn Sie uns schreiben', no1: 'Bitten um eine Bewertung',
      undo: 'Das war ein Versehen: wieder senden', all: 'Für:', back: 'Sie bekommen sie wieder', backS: 'Nach einer Bestellung bitten wir Sie wieder um eine Bewertung.', failed: 'Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.',
      offTitle: 'Dieser Link hat nicht funktioniert', offS: 'Schreiben Sie uns, dann nehmen wir Sie von der Liste.',
    },
    happy: {
      title: 'Danke!', sub: 'Schön, dass mit Ihrer Bestellung alles in Ordnung ist.', more: 'Möchten Sie es anderen sagen?', moreS: 'Gut oder schlecht: Ihre Worte helfen anderen.', button: 'Bewertung schreiben', later: 'Sie können diese Seite schließen.', order: 'Ihre Bestellung',
      channel: '{channel} bittet Sie selbst um eine Bewertung. Von uns kommt nichts mehr.', tell: 'Dem Shop sagen: alles gut', told: 'Der Shop weiß es jetzt. Danke!',
    },
    unhappy: {
      title: 'Das tut uns leid. Was stimmt nicht?', sub: 'Ihre Antwort liest ein Mensch, keine Maschine ({shop}).', words: 'Erzählen Sie uns mehr (wenn Sie möchten)', want: 'Was wünschen Sie sich?',
      reasons: { SIZE: 'Falsche Größe', LATE: 'Kam zu spät', BROKEN: 'Kaputt', PHOTO: 'Nicht wie auf dem Foto', WRONG_ITEM: 'Falscher Artikel', OTHER: 'Etwas anderes' }, wishes: { SIZE: 'Andere Größe', MONEY: 'Geld zurück', ANSWER: 'Eine Antwort', NOTHING: 'Nichts, nur Bescheid sagen' },
      photo: 'Foto hinzufügen', photoOff: 'Dieses Foto entfernen', photoMax: 'Höchstens {n} Fotos', photoBig: 'Dieses Foto ist zu groß (höchstens 10 MB).', photoKind: 'Diese Datei ist kein Foto.', send: 'Senden', sending: 'Wird gesendet…', pick: 'Wählen Sie zuerst, was nicht stimmt',
      review: 'Sie können auch öffentlich bewerten:', reviewButton: 'Bewertung schreiben', failed: 'Das kam nicht an. Ihre Worte bleiben hier: Bitte senden Sie noch einmal.', done: 'Danke. Wir haben Ihre Antwort.', doneS: 'Wir schreiben Ihnen so bald wie möglich an die Adresse Ihrer Bestellung.', doneNothing: 'Sie müssen nichts mehr tun.', more: 'Noch etwas mitteilen',
    },
  },
  fr: {
    ask: 'Une question ?', write: 'Écrivez-nous', shop: 'la boutique',
    linkOff: 'Ce lien ne fonctionne plus', linkOffS: 'Ouvrez notre dernier e-mail, ou écrivez-nous.', linkOffS0: 'Ouvrez le dernier e-mail de la boutique.',
    down: 'Cette page ne répond pas', downS: 'Réessayez dans une minute.', again: 'Réessayer',
    parcel: {
      today: 'Il arrive aujourd’hui', tomorrow: 'Il arrive demain', way: 'Il est en route', comes: 'Arrivée : {day}', noDay: 'Le transporteur n’a pas encore indiqué de jour.',
      soon: 'Nous le préparons', packed: 'Il est emballé', soonS: 'Vous verrez ici quand il part.',
      late: 'Il arrive plus tard', newDay: 'Nouveau jour : {day}, et non {old}', newDayOnly: 'Nouveau jour : {day}', lateNoDay: 'Il devait arriver {day}. Le transporteur n’a pas encore indiqué de nouveau jour.',
      here: 'Il est arrivé', hereS: 'Livré {day} à {time}', hereS0: 'Selon le transporteur, il est livré.',
      missed: 'Le livreur n’a trouvé personne', missedS: 'Choisissez un nouveau jour ou un autre lieu auprès du transporteur.', problem: 'Il y a un problème de livraison', problemS: 'Écrivez-nous : nous nous renseignons auprès du transporteur.',
      back: 'Il revient chez nous', backS: 'Écrivez-nous : nous trouverons une solution.', cancelled: 'Cet envoi a été annulé', cancelledS: 'Écrivez-nous si vous ne vous y attendiez pas.',
      lost: 'Nous ne trouvons pas ce colis', lostS: 'Vérifiez le numéro dans notre e-mail, ou écrivez-nous.', lostS0: 'Vérifiez le numéro dans notre e-mail.', again: 'Saisissez de nouveau le numéro', look: 'Chercher', type: 'Saisissez d’abord le numéro',
      from: 'parti', fromNext: 'part d’ici', now: 'est ici', to: 'votre ville', steps: { order: 'Commande reçue', packed: 'Emballé', left: 'Parti de chez nous', way: 'En route', driver: 'En cours de livraison', door: 'Livré' },
      carrier: 'Changer le jour ou le lieu chez {carrier}', carrierOnly: 'Ouvrir la page du transporteur', copy: 'Copier', copied: 'Copié', number: 'Numéro du colis', items: 'Dans ce colis', size: 'Taille', path: 'Le chemin du colis',
    },
    mails: {
      title: 'Vous ne recevrez plus de demandes d’avis', sub: 'C’est noté. Vous n’avez rien d’autre à faire.', yes1: 'Les e-mails sur votre commande et votre colis', yes2: 'Nos réponses quand vous nous écrivez', no1: 'Les demandes d’avis',
      undo: 'C’était une erreur : je veux les recevoir', all: 'Pour :', back: 'Vous les recevrez de nouveau', backS: 'Après une commande, nous vous demanderons de nouveau un avis.', failed: 'Cela n’a pas fonctionné. Merci de réessayer.',
      offTitle: 'Ce lien n’a pas fonctionné', offS: 'Écrivez-nous, et nous vous retirons de la liste.',
    },
    happy: {
      title: 'Merci !', sub: 'Nous sommes heureux que tout aille bien avec votre commande.', more: 'Voulez-vous le dire aux autres ?', moreS: 'En bien ou en mal : vos mots aident les autres acheteurs.', button: 'Écrire un avis', later: 'Vous pouvez fermer cette page.', order: 'Votre commande',
      channel: '{channel} vous demandera lui-même un avis. Nous n’envoyons rien de plus.', tell: 'Dire à la boutique : tout va bien', told: 'La boutique le sait. Merci !',
    },
    unhappy: {
      title: 'Nous sommes désolés. Qu’est-ce qui ne va pas ?', sub: 'Votre réponse est lue par une personne, pas par une machine ({shop}).', words: 'Dites-nous en plus (si vous voulez)', want: 'Que souhaitez-vous ?',
      reasons: { SIZE: 'Mauvaise taille', LATE: 'Arrivé en retard', BROKEN: 'Cassé', PHOTO: 'Pas comme sur la photo', WRONG_ITEM: 'Mauvais article', OTHER: 'Autre chose' }, wishes: { SIZE: 'Une autre taille', MONEY: 'Un remboursement', ANSWER: 'Une réponse', NOTHING: 'Rien, je voulais juste le dire' },
      photo: 'Ajouter une photo', photoOff: 'Retirer cette photo', photoMax: '{n} photos au maximum', photoBig: 'Cette photo est trop lourde (10 Mo au maximum).', photoKind: 'Ce fichier n’est pas une photo.', send: 'Envoyer', sending: 'Envoi…', pick: 'Choisissez d’abord ce qui ne va pas',
      review: 'Vous pouvez aussi écrire un avis public :', reviewButton: 'Écrire un avis', failed: 'Votre message n’est pas arrivé. Vos mots restent ici : merci de réessayer.', done: 'Merci. Nous avons bien reçu votre réponse.', doneS: 'Nous vous écrivons dès que possible, à l’adresse de votre commande.', doneNothing: 'Vous n’avez rien d’autre à faire.', more: 'Nous dire encore une chose',
    },
  },
  es: {
    ask: '¿Alguna pregunta?', write: 'Escríbanos', shop: 'la tienda',
    linkOff: 'Este enlace ya no funciona', linkOffS: 'Abra nuestro último correo o escríbanos.', linkOffS0: 'Abra el último correo de la tienda.',
    down: 'Esta página no responde ahora', downS: 'Inténtelo de nuevo en un minuto.', again: 'Reintentar',
    parcel: {
      today: 'Llega hoy', tomorrow: 'Llega mañana', way: 'Está en camino', comes: 'Llegada: {day}', noDay: 'El transportista aún no ha indicado el día.',
      soon: 'Lo estamos preparando', packed: 'Está empaquetado', soonS: 'Aquí verá cuándo sale.',
      late: 'Llega más tarde', newDay: 'Nuevo día: {day}, en lugar del {old}', newDayOnly: 'Nuevo día: {day}', lateNoDay: 'Debía llegar el {day}. El transportista aún no ha indicado un nuevo día.',
      here: 'Ha llegado', hereS: 'Entregado el {day} a las {time}', hereS0: 'Según el transportista, está entregado.',
      missed: 'El repartidor no encontró a nadie', missedS: 'Elija un nuevo día o un punto de recogida con el transportista.', problem: 'Hay un problema con la entrega', problemS: 'Escríbanos: preguntamos al transportista.',
      back: 'El paquete vuelve a nosotros', backS: 'Escríbanos y buscamos una solución.', cancelled: 'Este envío se ha cancelado', cancelledS: 'Escríbanos si no lo esperaba.',
      lost: 'No encontramos este paquete', lostS: 'Compruebe el número en nuestro correo o escríbanos.', lostS0: 'Compruebe el número en nuestro correo.', again: 'Escriba otra vez el número', look: 'Buscar', type: 'Escriba primero el número',
      from: 'ha salido', fromNext: 'sale de aquí', now: 'está aquí', to: 'su ciudad', steps: { order: 'Pedido recibido', packed: 'Empaquetado', left: 'Ha salido', way: 'En camino', driver: 'En reparto', door: 'Entregado' },
      carrier: 'Cambiar día o lugar en {carrier}', carrierOnly: 'Abrir la página del transportista', copy: 'Copiar', copied: 'Copiado', number: 'Número del paquete', items: 'En este paquete', size: 'Talla', path: 'El camino del paquete',
    },
    mails: {
      title: 'Ya no recibirá peticiones de reseña', sub: 'Ya está anotado. No tiene que hacer nada más.', yes1: 'Los correos sobre su pedido y su paquete', yes2: 'Las respuestas cuando nos escriba', no1: 'Peticiones de reseña',
      undo: 'Fue un error: quiero recibirlas', all: 'Para:', back: 'Las recibirá otra vez', backS: 'Después de un pedido le pediremos otra vez una reseña.', failed: 'No ha funcionado. Pulse otra vez.',
      offTitle: 'Este enlace no ha funcionado', offS: 'Escríbanos y le quitamos de la lista.',
    },
    happy: {
      title: '¡Gracias!', sub: 'Nos alegra que todo esté bien con su pedido.', more: '¿Quiere contárselo a otros?', moreS: 'Bien o mal: sus palabras ayudan a otros.', button: 'Escribir una reseña', later: 'Puede cerrar esta página.', order: 'Su pedido',
      channel: '{channel} le pedirá la reseña por su cuenta. No enviamos nada más.', tell: 'Decir a la tienda: todo bien', told: 'La tienda ya lo sabe. ¡Gracias!',
    },
    unhappy: {
      title: 'Lo sentimos. ¿Qué ha ido mal?', sub: 'Su respuesta la lee una persona, no una máquina ({shop}).', words: 'Cuéntenos más (si quiere)', want: '¿Qué desea?',
      reasons: { SIZE: 'Talla equivocada', LATE: 'Llegó tarde', BROKEN: 'Roto', PHOTO: 'No es como en la foto', WRONG_ITEM: 'Artículo equivocado', OTHER: 'Otra cosa' }, wishes: { SIZE: 'Otra talla', MONEY: 'El reembolso', ANSWER: 'Una respuesta', NOTHING: 'Nada, solo quería decirlo' },
      photo: 'Añadir una foto', photoOff: 'Quitar esta foto', photoMax: '{n} fotos como máximo', photoBig: 'Esta foto es demasiado grande (10 MB como máximo).', photoKind: 'Este archivo no es una foto.', send: 'Enviar', sending: 'Enviando…', pick: 'Elija primero qué ha ido mal',
      review: 'También puede escribir una reseña pública:', reviewButton: 'Escribir una reseña', failed: 'No ha llegado. Sus palabras se quedan aquí: pulse otra vez.', done: 'Gracias. Hemos recibido su respuesta.', doneS: 'Le escribiremos en cuanto podamos, a la dirección de su pedido.', doneNothing: 'No tiene que hacer nada más.', more: 'Decirnos otra cosa',
    },
  },
}

/** Fills `{name}` places. */
export const fill = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole))
