# Roadmap

## Phases

| Phase | Contenu | État |
| --- | --- | --- |
| 0 | Cadrage, architecture, schéma, maquettes | ✅ validée |
| 1 | Cœur coach : auth, multi-centres, séances, dispos, agenda, créneaux libres, sync Google Agenda | ✅ livrée (à valider) |
| 2 | Réservation élèves, lien public, annulation, liste d'attente, rappels email, Stripe Connect, paiement sur place | ⏳ à faire |
| 3 | Fiche élève, historique, stats, catégories et notes, commentaires, plans de progression, tableau de bord | ⏳ à faire |
| 4 | Chat IA du coach : orchestrateur, agents, cartes de confirmation, mode vocal, journal d'audit | ⏳ à faire |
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
| Mode sombre | ✅ | ✅ | ✅ |

« code » = même code partagé, compilé pour la plateforme, pas encore vérifié sur un vrai appareil. À faire avant validation : un passage sur un iPhone et un Android via Expo Go ou un build de développement.
