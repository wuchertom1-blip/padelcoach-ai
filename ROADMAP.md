# Roadmap

## Phases

| Phase | Contenu | État |
| --- | --- | --- |
| 0 | Cadrage, architecture, schéma, maquettes | ✅ validée |
| 1 | Cœur coach : auth, multi-centres, séances, dispos, agenda, créneaux libres, sync Google Agenda | ✅ livrée |
| 2 | Réservation élèves, lien public, annulation, liste d'attente, rappels email, Stripe Connect, paiement sur place | ✅ livrée |
| 3 | Fiche élève, historique, stats, catégories et notes, commentaires, plans de progression, tableau de bord | ✅ livrée |
| 4 | Chat IA du coach : orchestrateur, agents, cartes de confirmation, mode vocal, journal d'audit | ✅ livrée |
| 5 | WhatsApp : numéro, agent élèves, groupes, annonces, templates, style du coach, vocaux | ✅ livrée |
| 6 | Instagram et terrains : visuels, publication, notification des clubs, assistance Playtomic | ✅ livrée |
| 7 | Agents personnalisés, moteur d'automatisations | ✅ livrée |
| 8 | SaaS : abonnement coach, onboarding, landing, publication stores | ✅ livrée (à valider) |

## Phase 1 : détail

- [x] Monorepo pnpm + Turborepo, CI GitHub Actions
- [x] Schéma Supabase + RLS sur toutes les tables, test d'isolation entre coachs
- [x] Contrainte d'exclusion : un coach ne peut jamais avoir deux cours en même temps
- [x] Auth : lien magique email, code SMS (Supabase), compte démo en mode dev
- [x] Centres : règles de paiement, plateforme de réservation, contacts, terrains, couleur
- [x] Temps de trajet entre centres (par paire + valeur par défaut)
- [x] Types de séances avec prix par centre
- [x] Dispos récurrentes (jours, toutes les N semaines, date de fin, séances autorisées) et ponctuelles
- [x] Absences (tous centres ou un centre)
- [x] Agenda jour / semaine / mois, filtre par centre, glisser pour créer une dispo
- [x] Calcul des créneaux libres (dispos − cours − agenda perso − trajets − terrains)
- [x] Google Agenda : OAuth, synchro incrémentale, webhooks push, cours poussés dans l'agenda
- [x] Journal d'audit des actions
- [x] Données de démo
- [x] Tests unitaires, intégration, e2e Playwright
- [ ] Synchro temps réel PC ↔ téléphone (Supabase Realtime) — reportée en phase 2 avec les réservations élèves
- [ ] Mode hors ligne (agenda du jour) — reporté en phase 3

## Phase 2 : détail

- [x] Lien public de réservation `/c/<slug>` sans compte (séance → centre → créneau → coordonnées)
- [x] Cours collectifs : rejoindre un groupe existant, places restantes, complet refusé
- [x] Règle de paiement par centre (en ligne / sur place / au choix de l'élève), repli sur place sans compte Stripe
- [x] Stripe Connect Express : activation par le coach, paiement direct sur son compte, commission plateforme réglable
- [x] Créneau bloqué 30 min pendant le paiement, libéré automatiquement sinon
- [x] Webhooks Stripe signés et idempotents ; paiement arrivé après expiration → remboursé
- [x] Page « Ma réservation » `/b/<jeton>` : payer, .ics, annuler
- [x] Annulation gratuite jusqu'à N h (réglable), sinon tardive et due ; remboursement automatique sinon
- [x] Annulation d'un cours par le coach : élèves prévenus et remboursés
- [x] Liste d'attente par jour, email quand une place se libère
- [x] Emails : confirmation (+ .ics), paiement reçu, annulation, rappels 24 h et 2 h, alerte au coach
- [x] Confirmation / annulation automatique des collectifs selon le minimum d'élèves
- [x] Côté coach : écran Paiements (lien à partager, activation Stripe, à encaisser, encaissé du mois), présence / absence, encaissement espèces / carte / virement
- [x] Espace élève (compte optionnel) : réservations rattachées par email confirmé
- [x] Clé d'idempotence sur la réservation, verrou par coach contre les doubles réservations
- [ ] Synchro temps réel PC ↔ téléphone (Supabase Realtime) — reportée : l'app recharge à chaque ouverture d'écran, à brancher avec le déploiement Supabase
- [x] Rappels WhatsApp — faits en phase 5 (modèle `rappel_cours`)

## Phase 3 : détail

- [x] Fiche élève : niveau (0–7), main, côté, objectifs, notes privées, contact (appel, WhatsApp si accord, email)
- [x] Historique : cours passés et à venir, centre, séance, présence, paiement
- [x] Statistiques : cours faits, cours / mois, ancienneté, payé, reste dû, taux d'annulation + absences, graphique des 12 derniers mois
- [x] Catégories travaillées personnalisables (12 par défaut), notes 1 à 5 par cours
- [x] Compte rendu après le cours : commentaire, lien d'exercice, privé ou partagé (email à l'élève quand il est partagé)
- [x] Progression par catégorie : radar (maintenant / au début) et mini-courbe mensuelle par catégorie
- [x] Plan de progression (séances prévues, catégories, cochées une fois faites) et objectifs avec échéance
- [x] Espace élève : retours partagés, radar, plan et objectifs ; page « Ma réservation » avec le retour du coach
- [x] Tableau de bord : encaissé / à encaisser / prévu (semaine, mois, par centre), remplissage des créneaux, élèves actifs, élèves à relancer avec message proposé, cours du jour, terrains à réserver
- [x] Consultation hors ligne : agenda, fiches élèves et tableau de bord gardés 24 h sur l'appareil (effacés à la déconnexion)
- [x] Données de démo : comptes rendus sur 3 mois avec progression, plans, objectifs, 2 élèves à relancer
- [x] Commentaire dicté à la voix, transcrit et rangé par l'IA — fait en phase 4 (« Cours avec Hugo terminé : … » dans le chat)
- [ ] Conseils envoyés sur WhatsApp — phase 5
- [ ] Packs de cours, factures PDF — à placer (l'export comptable CSV est fait en phase 4) (non listés dans les phases ; proposition : avec la phase 8)

## Phase 4 : détail

- [x] Chat IA : onglet sur téléphone (+ bouton flottant), panneau latéral à côté de l'agenda sur PC (≥ 1200 px), conversations gardées
- [x] Orchestrateur qui confie la demande au bon agent : Planification, Coach (pédagogie), Admin & paiements
- [x] Planification : lister les cours, créneaux libres, ajouter des dispos récurrentes, déplacer un cours (et prévenir les élèves), noter le terrain comme réservé
- [x] Coach : fiche et historique d'un élève (cours depuis une date, ce qui a été travaillé), compte rendu dicté, plan de N séances + objectif, conseil envoyé par email
- [x] Admin : qui doit de l'argent, encaissement sur place, liens de paiement par email (paiement en ligne de la dette depuis « Ma réservation »), export comptable CSV
- [x] Cartes de confirmation Valider / Modifier / Annuler ; mode automatique en option (sauf messages aux élèves et paiements, toujours confirmés)
- [x] Éléments riches : mini-agenda, fiche élève, graphique, liste de paiements, export
- [x] Journal d'audit des actions IA (qui a validé, automatique ou non) avec « Défaire » pour les actions réversibles
- [x] Budget IA mensuel par coach, suivi des requêtes et du coût ; notes privées non envoyées au modèle par défaut
- [x] Les agents passent par les mêmes endpoints que l'app, avec les droits du coach (RLS) ; protection contre l'injection (résultats d'outils traités comme des données, écritures toujours confirmées)
- [x] Mode vocal : dictée (appui long ou appui court jusqu'au silence), transcription en direct, réponses lues pendant qu'elles s'écrivent, interruption, mains libres, choix de la voix
- [x] Modèle de démo sans clé (réponses programmées pour les 6 exemples du cahier des charges) ; Claude dès que `LLM_PROVIDER=anthropic`
- [x] Agent Réservation élèves — fait en phase 5 (WhatsApp) ; agent Communication (Instagram) en phase 6
- [ ] Transcription côté serveur (pour les navigateurs sans dictée, ex. Firefox) — si besoin après tests terrain

## Phase 5 : détail

- [x] Connexion du numéro WhatsApp Business : Embedded Signup de Meta (web, mode coexistence : le coach garde son app WhatsApp Business), jeton manuel (fournisseur type 360dialog / Twilio), numéro de test en bac à sable
- [x] Coexistence : demande de l'historique à la connexion, réception de l'historique et des messages que le coach tape dans son app (webhooks `history`, `smb_message_echoes`)
- [x] Agent Réservation élèves : créneaux libres en liste interactive, réservation d'un geste, élève inconnu → prénom et nom puis réservation, ses cours, annulation (tardive = due), liste d'attente
- [x] Règles de sécurité : l'agent ne voit que les créneaux libres et les données de l'élève qui écrit ; messages traités comme des données ; escalade vers le coach (email) quand il ne sait pas, mécontentement ou demande hors règles ; l'agent se tait ensuite jusqu'à la réponse du coach
- [x] Mode apprentissage : brouillons validés ou corrigés d'un geste, taux de validation affiché, proposition de passer en automatique au-delà du seuil (90 % par défaut)
- [x] Style du coach : import des exports « Exporter la discussion » (.txt / .zip, Android et iOS), profil en clair et modifiable (tu/vous, emojis, longueur, formules, expressions, heures sans réponse, réponses types), bibliothèque d'exemples réels utilisée en few-shot par similarité ; apprentissage continu sur ses réponses et corrections
- [x] RGPD : accord du coach (élèves informés) obligatoire ; seuls les exemples et le profil sont gardés ; historique brut synchronisé supprimé après le délai choisi (7 jours par défaut)
- [x] Notes vocales : transcription des vocaux des élèves, réponse en vocal (OGG/OPUS) jamais / toujours / si l'élève en envoie ; voix ElevenLabs au choix, voix clonée seulement avec l'accord explicite du coach
- [x] Le coach pilote son assistant depuis son numéro perso (texte ou vocal) : même chat que dans l'app, les actions demandent un « oui »
- [x] Groupes (Groups API) : création depuis l'app, lien d'invitation à partager, message et épingle
- [x] Annonces récurrentes : « chaque dimanche à 18h, les créneaux libres de la semaine dans le groupe X », groupées par jour et par centre avec le lien de réservation ; validation manuelle ou envoi automatique ; rien si aucun créneau ; relance le mercredi s'il reste des places
- [x] Rappels 24 h / 2 h par modèle validé (`rappel_cours`) aux élèves qui ont accepté WhatsApp ; fenêtre de 24 h respectée pour les messages libres
- [x] Webhook signé (X-Hub-Signature-256), idempotent (même message reçu deux fois = traité une fois), limité en débit
- [x] Simulateur dans l'app (bac à sable) pour jouer l'élève ou le coach
- [ ] Notifications push au coach (escalade, brouillon) — avec les builds stores (phase 8) ; par email en attendant
- [ ] Réponse aux appels WhatsApp (Calling API) — plus tard, comme prévu au cahier des charges

## Phase 6 : détail

- [x] Visuels des créneaux libres aux couleurs du coach : story 1080×1920 et post 1080×1350, générés côté serveur (Satori + resvg, police Inter), servis à une URL publique (Instagram télécharge l'image)
- [x] Connexion Instagram (compte professionnel relié à une page Facebook, OAuth Meta), bac à sable sans compte
- [x] Publication story / post (API Instagram Graph : conteneur, attente `FINISHED`, `media_publish`) : tout de suite, en attente de validation, ou chaque semaine avec les mêmes règles que WhatsApp (avec ou sans validation)
- [x] Couleur principale et hashtags du coach ajoutés aux posts
- [x] Terrains par centre : fourni par le club (rien à faire), le club réserve (email + WhatsApp avec lien « terrain réservé » en un clic, signé, valable 21 jours, numéro de terrain facultatif), je réserve sur Playtomic (bouton qui ouvre le club, tâche « terrain à réserver » jusqu'à confirmation)
- [x] Interface `CourtBookingProvider` prête pour une API partenaire (Playtomic Connect ou logiciel du club) ; aucune automatisation non officielle de Playtomic
- [x] Alerte au coach X heures avant un cours dont le terrain n'est pas confirmé (24 h par défaut, réglable par centre), une seule fois
- [x] Agent Communication dans le chat : `generate_slots_visual`, `publish_instagram` (toujours à valider), `schedule_whatsapp_broadcast` (maintenant ou chaque semaine) ; « Publie mes créneaux libres de la semaine en story Instagram » montre l'image puis publie après validation
- [ ] Réservation automatique du terrain par API — dès qu'un club ou Playtomic donne un accès partenaire
- [ ] Publication de carrousels et de Reels — pas demandé pour la V1

## Phase 7 : détail

- [x] Agents personnalisés : nom, ton (tu / vous, emojis), consignes, outils autorisés, canal (app avec le coach, ou WhatsApp avec les élèves) ; contrôle serveur des outils selon le canal (un agent côté élèves n'a jamais les outils coach)
- [x] Bibliothèque de modèles d'agents : assistant réservations (WhatsApp), community manager, secrétaire paiements, préparateur de séances
- [x] Dans le chat IA, choix de l'agent à qui parler ; un agent côté élèves remplace l'assistant WhatsApp par défaut (un seul actif par canal)
- [x] Moteur d'automatisations déclencheur → conditions → action, en JSON validé, modifiable dans l'app et par le chat (agent Automatisations : lister, créer depuis un modèle ou sur mesure, mettre en pause)
- [x] Déclencheurs : fin de cours (+ délai), élève inactif depuis N jours, N-ième cours, chaque semaine à heure fixe ; conditions sur l'élève et le cours ; actions : message à l'élève (WhatsApp si accord, sinon email), email au coach, récap hebdomadaire
- [x] Automatisations prêtes : compte rendu après le cours, relance des inactifs (30 jours), demande d'avis après le 3e cours (lien Google du coach), récap du dimanche soir ; les rappels 24 h / 2 h existent depuis la phase 2
- [x] Validation optionnelle de chaque envoi, journal des envois, chaque événement traité une seule fois (clé unique)
- [ ] Agent sur les messages Instagram (DM) — réglage prêt, branchement après l'accès Meta « instagram_manage_messages »

## Phase 8 : détail

- [x] Abonnement coach (Stripe Billing, compte de la plateforme) : 14 jours d'essai sans carte, puis 29 € / mois (prix à confirmer), portail Stripe pour la carte, les factures et la résiliation ; bac à sable sans compte
- [x] Fin d'essai ou impayé : 7 jours de grâce, puis lecture seule (tout reste consultable, rien ne se perd) jusqu'à l'abonnement
- [x] Les champs d'abonnement ne sont modifiables que par le serveur (droits Postgres par colonne)
- [x] Démarrage guidé calculé sur les vraies données : centre, séance, dispos, paiements, lien partagé, puis Google Agenda et WhatsApp en option
- [x] Landing page (offre, fonctions, prix, FAQ) et page de confidentialité (brouillon à faire relire), déploiement GitHub Pages prêt
- [x] Config stores : `eas.json` (dev, preview, production), permissions, fiche App Store / Play Store en français, guide `docs/stores.md`
- [x] iOS et Android : pas d'achat dans l'app, l'écran Abonnement montre seulement l'état (règles Apple 3.1.1 / 3.1.3 et Google Play)
- [ ] Builds et envoi aux stores — comptes Apple Developer, Google Play Console et Expo à créer par Tom
- [ ] Notifications push au coach — avec les builds de dev
- [ ] Packs de cours, factures PDF

## Parité des plateformes

| Fonction | iOS | Android | Web |
| --- | --- | --- | --- |
| Connexion (email, SMS, démo) | ✅ code | ✅ code | ✅ testé e2e |
| Agenda jour / semaine / mois | ✅ code | ✅ code | ✅ testé e2e |
| Créer une dispo en glissant | ✅ appui long puis glisser | ✅ appui long puis glisser | ✅ glisser à la souris (e2e) |
| Formulaire de dispos | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Centres, séances, prix | ✅ code | ✅ code | ✅ testé e2e |
| Absences, liste des dispos | ✅ code | ✅ code | ✅ code |
| Connexion Google Agenda | ✅ navigateur in-app | ✅ navigateur in-app | ✅ redirection |
| Réservation élève (lien public) | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Paiement en ligne | ✅ navigateur in-app | ✅ navigateur in-app | ✅ redirection (e2e, bac à sable) |
| Ma réservation : payer, .ics, annuler | ✅ code | ✅ code | ✅ testé e2e |
| Paiements coach, encaissement sur place | ✅ code | ✅ code | ✅ testé e2e (lien + Stripe) |
| Espace élève | ✅ code | ✅ code | ✅ code (testé côté API) |
| Fiche élève, stats, graphiques | ✅ code (react-native-svg) | ✅ code | ✅ testé e2e (PC + mobile) |
| Compte rendu noté, partage | ✅ code | ✅ code | ✅ testé e2e |
| Plan, objectifs, ajout d'élève | ✅ code | ✅ code | ✅ testé e2e |
| Tableau de bord | ✅ code | ✅ code | ✅ testé e2e |
| Consultation hors ligne | ✅ AsyncStorage | ✅ AsyncStorage | ✅ localStorage |
| Chat IA, cartes, journal | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Panneau assistant à côté de l'agenda | — (téléphone : onglet) | — | ✅ testé e2e (PC) |
| Réponses streamées | ✅ expo/fetch | ✅ expo/fetch | ✅ fetch |
| Dictée vocale | ✅ build de dev requis (expo-speech-recognition) | ✅ build de dev requis | ✅ Chrome, Edge, Safari (pas Firefox) |
| Réponses à voix haute, choix de la voix | ✅ expo-speech | ✅ expo-speech | ✅ speechSynthesis |
| WhatsApp : conversations, brouillons, simulateur | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| WhatsApp : connexion Meta (Embedded Signup) | — (depuis le PC) | — (depuis le PC) | ✅ code (SDK Facebook) |
| WhatsApp : import d'un export (.txt / .zip) | ✅ expo-document-picker | ✅ expo-document-picker | ✅ sélecteur de fichier |
| WhatsApp : groupes, annonces, style | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Instagram : visuel, publication, règles | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Instagram : connexion Meta | ✅ navigateur | ✅ navigateur | ✅ redirection |
| Terrains à réserver, bouton Playtomic | ✅ code (ouvre l'app Playtomic si installée) | ✅ code | ✅ testé e2e |
| Automatisations, journal, validation | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Agents personnalisés, choix dans le chat | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Abonnement : essai, souscription, portail | ✅ état seulement (pas d'achat dans l'app) | ✅ état seulement | ✅ testé e2e (bac à sable) |
| Démarrage guidé | ✅ code | ✅ code | ✅ testé e2e (PC + mobile) |
| Mode sombre | ✅ | ✅ | ✅ |

« code » = même code partagé, compilé pour la plateforme, pas encore vérifié sur un vrai appareil. À faire avant validation : un passage sur un iPhone et un Android via Expo Go ou un build de développement.
