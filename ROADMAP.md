# Roadmap

## Phases

| Phase | Contenu | État |
| --- | --- | --- |
| 0 | Cadrage, architecture, schéma, maquettes | ✅ validée |
| 1 | Cœur coach : auth, multi-centres, séances, dispos, agenda, créneaux libres, sync Google Agenda | ✅ livrée |
| 2 | Réservation élèves, lien public, annulation, liste d'attente, rappels email, Stripe Connect, paiement sur place | ✅ livrée |
| 3 | Fiche élève, historique, stats, catégories et notes, commentaires, plans de progression, tableau de bord | ✅ livrée |
| 4 | Chat IA du coach : orchestrateur, agents, cartes de confirmation, mode vocal, journal d'audit | ✅ livrée (à valider) |
| 5 | WhatsApp : numéro, agent élèves, groupes, annonces, templates, style du coach, vocaux | ⏳ à faire |
| 6 | Instagram et terrains : visuels, publication, notification des clubs, assistance Playtomic | ⏳ à faire |
| 7 | Agents personnalisés, moteur d'automatisations | ⏳ à faire |
| 8 | SaaS : abonnement coach, onboarding, landing, publication stores | ⏳ à faire |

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
- [ ] Rappels WhatsApp — phase 5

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
- [ ] Agents Réservation élèves et Communication — phase 5 (WhatsApp)
- [ ] Transcription côté serveur (pour les navigateurs sans dictée, ex. Firefox) — si besoin après tests terrain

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
| Mode sombre | ✅ | ✅ | ✅ |

« code » = même code partagé, compilé pour la plateforme, pas encore vérifié sur un vrai appareil. À faire avant validation : un passage sur un iPhone et un Android via Expo Go ou un build de développement.
