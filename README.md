# PadelCoach AI

Assistant IA et application pour coachs de padel indépendants : agenda multi-clubs, réservation par les élèves, paiements, suivi pédagogique, et un chat IA qui peut tout faire à la place des écrans.

**État : phases 0 à 8 livrées (la 8 est à valider).** Voir [ROADMAP.md](ROADMAP.md) et [DECISIONS.md](DECISIONS.md).

| Agenda (PC) | Agenda (téléphone) |
| --- | --- |
| ![Agenda PC](docs/screenshots/agenda-desktop.png) | ![Agenda mobile](docs/screenshots/agenda-mobile.png) |

## Structure

```text
apps/
  app/           App Expo + Expo Router : iOS, Android et web (même code)
  api/           API Hono (TypeScript, Zod) : la seule porte d'entrée vers les données
  e2e/           Tests Playwright sur la version web
packages/
  core/          Règles métier partagées : moteur de créneaux, conflits, trajets, contrats Zod
  integrations/  Interfaces des fournisseurs (CalendarProvider…) + faux fournisseurs pour tester
  api-client/    Client typé de l'API (app, tests, et plus tard outils des agents IA)
  i18n/          Traductions (fr ; es et en prêts)
supabase/
  migrations/    Schéma SQL + Row Level Security (appliqué tel quel sur Supabase)
  dev/           Stub du schéma auth de Supabase pour un PostgreSQL simple (local, CI)
```

## Installation

Prérequis : Node 22, pnpm 10, PostgreSQL 16 (local) — ou un projet Supabase.

```bash
pnpm install
pnpm build                      # compile les paquets partagés
cp apps/api/.env.example apps/api/.env   # puis remplir TOKEN_ENCRYPTION_KEY (openssl rand -base64 32)
cp apps/app/.env.example apps/app/.env
```

### Base de données locale

```bash
createdb padelcoach_dev         # DATABASE_URL dans apps/api/.env
pnpm db:migrate                 # applique supabase/migrations (+ stub auth si besoin)
pnpm db:seed                    # 1 coach, 2 centres, 15 élèves, 3 mois d'historique
```

### Lancer

```bash
pnpm dev:api                    # http://localhost:8787 (lit apps/api/.env)
pnpm dev:app                    # Expo : touche w pour le web, i / a pour les simulateurs, QR code pour Expo Go
```

Sur l'écran de connexion, **« Essayer avec le compte démo »** connecte le coach de démo (mode `AUTH_MODE=dev`, jamais en production).

### Avec Supabase (recommandé dès qu'on teste sur un vrai téléphone)

1. Créer un projet Supabase en **région UE**.
2. `supabase link` puis `supabase db push` (les fichiers de `supabase/migrations` sont prévus pour ça).
3. Auth : activer Email (lien magique) et Phone (SMS) ; ajouter l'URL de l'app et `padelcoach://` aux Redirect URLs.
4. API : `AUTH_MODE=supabase`, `SUPABASE_URL=…`, `DATABASE_URL=` chaîne « Session pooler ».
5. App : `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_AUTH_MODE=supabase`.

### Google Agenda

1. Google Cloud Console : activer Google Calendar API, créer un client OAuth « Application Web ».
2. URI de redirection autorisée : `${API_PUBLIC_URL}/integrations/google/callback`.
3. API : `CALENDAR_PROVIDER=google`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
4. Les notifications push de Google ne sont activées que si `API_PUBLIC_URL` est en HTTPS public ; sinon, bouton « Synchroniser maintenant ».

Sans compte Google, `CALENDAR_PROVIDER=fake` simule un agenda en mémoire.

### Réservations élèves et paiements (phase 2)

- Lien public du coach : `${APP_PUBLIC_URL}/c/<slug>` (ex. `http://localhost:8081/c/coach-max`). L'élève réserve sans compte : coordonnées + accord RGPD.
- Chaque email de confirmation contient un lien signé `/b/<jeton>` pour payer, ajouter à son agenda (.ics) ou annuler.
- Avec `PAYMENT_PROVIDER=fake`, le paiement en ligne ouvre une page « MODE TEST » servie par l'API (`/dev/checkout/…`) : rien n'est débité. Le coach démo a déjà un compte de paiement test actif.
- Avec Stripe : créer un compte Stripe, activer **Connect** (comptes Express), mettre `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, et créer un webhook vers `${API_PUBLIC_URL}/webhooks/stripe` (événements `checkout.session.completed`, `checkout.session.expired`, `account.updated`, y compris les comptes connectés) → `STRIPE_WEBHOOK_SECRET`. Chaque coach active ensuite son compte depuis **Menu → Paiements**.
- Emails : `EMAIL_PROVIDER=fake` les affiche dans la console de l'API ; `resend` les envoie (domaine vérifié sur Resend, `RESEND_API_KEY`, `EMAIL_FROM`).
- Rappels 24 h / 2 h, libération des paiements non finalisés et confirmation des cours collectifs : `JOBS_INTERVAL_SECONDS=60` dans l'API, ou un cron externe qui appelle `POST /internal/jobs/run` avec `Authorization: Bearer $CRON_SECRET`.

### Chat IA (phase 4)

- Sans clé, l'assistant tourne en **mode démo** (`LLM_PROVIDER=fake`) : il comprend les exemples du cahier des charges et suit exactement le même chemin (orchestrateur, agents, cartes, journal).
- Avec Claude : `LLM_PROVIDER=anthropic` et une clé `ANTHROPIC_API_KEY` (console Anthropic). En local, `ant auth login` suffit aussi : le SDK reprend cette connexion sans clé.
- Modèle : `LLM_MODEL` (défaut `claude-opus-5-5`), orchestrateur `LLM_ROUTER_MODEL`. Budget par coach dans **Menu → Assistant IA**.
- Dictée vocale sur iPhone / Android : le module natif `expo-speech-recognition` demande un **build de développement** (`npx expo run:ios` / `run:android` ou `eas build --profile development`), pas Expo Go. Sur le web : Chrome, Edge ou Safari.

### WhatsApp (phase 5)

- Sans compte Meta, **Menu → WhatsApp → Essayer avec un numéro de test** : bac à sable avec un simulateur pour jouer l'élève (ou le coach depuis son numéro perso).
- En vrai : créer une app Meta (WhatsApp + Facebook Login for Business), une configuration Embedded Signup, puis `WHATSAPP_PROVIDER=whatsapp`, `META_APP_ID`, `META_APP_SECRET`, `META_SIGNUP_CONFIG_ID`, `WHATSAPP_VERIFY_TOKEN`. Webhook : `https://<api>/webhooks/whatsapp` (champs `messages`, `history`, `smb_message_echoes`, `group_lifecycle_update`).
- Modèles à faire valider dans le WhatsApp Manager (liste dans l'app, **WhatsApp → Réglages**) : `rappel_cours`, `confirmation_reservation`, `relance_paiement`, `compte_rendu_cours`, `place_liberee`.
- Notes vocales : `SPEECH_PROVIDER=elevenlabs` et `ELEVENLABS_API_KEY` (voix par défaut `ELEVENLABS_VOICE_ID`).
- Les annonces récurrentes et rappels tournent avec les tâches périodiques (`JOBS_INTERVAL_SECONDS` ou `POST /internal/jobs/run`).

### Instagram et terrains (phase 6)

- Sans compte Meta, **Menu → Instagram → Connecter** branche un compte de test : l'image des créneaux libres est générée et la « publication » est simulée.
- En vrai : dans la même app Meta, ajouter le produit Instagram (Graph API) et Facebook Login, URL de redirection `https://<api>/integrations/instagram/callback`, puis `INSTAGRAM_PROVIDER=instagram`. L'API doit être joignable en HTTPS publiquement (`API_PUBLIC_URL`) pour qu'Instagram télécharge les images.
- Modèle WhatsApp supplémentaire pour les clubs : `demande_terrain`.
- Terrains : réglage par centre (**Centres → Terrain pour mes cours**). Les demandes aux clubs et les alertes tournent avec les tâches périodiques.

### Agents et automatisations (phase 7)

- **Menu → Automatisations** : modèles prêts (compte rendu, relance des inactifs, avis après le 3e cours, récap du dimanche), messages modifiables avec `{prenom}`, `{lien_reservation}`, `{lien_avis}`…, validation de chaque envoi en option, journal.
- **Menu → Mes agents** : agents personnalisés (modèles ou sur mesure). Ceux « pour moi » apparaissent dans le chat IA ; celui « pour mes élèves » répond sur WhatsApp.
- Modèle WhatsApp supplémentaire : `message_du_coach` (messages automatiques hors fenêtre de 24 h).

### Abonnement, landing et stores (phase 8)

- Bac à sable par défaut (`BILLING_PROVIDER=fake`) : **Menu → Abonnement** ouvre une page de paiement factice.
- En vrai : dans le compte Stripe de la plateforme, créer un produit et un prix mensuel → `STRIPE_BILLING_PRICE_ID`, puis un webhook vers `${API_PUBLIC_URL}/webhooks/stripe-billing` (événements `customer.subscription.created`, `.updated`, `.deleted`) → `STRIPE_BILLING_WEBHOOK_SECRET`, et `BILLING_PROVIDER=stripe`. Activer le portail client dans Stripe.
- Landing : `apps/landing` (HTML statique). Déploiement GitHub Pages par `.github/workflows/landing.yml`, activé quand la variable de dépôt `PAGES_ENABLED` vaut `true` (ou à la main).
- Stores : voir [docs/stores.md](docs/stores.md) (règles Apple / Google, étapes EAS) et [docs/store/fiche-fr.md](docs/store/fiche-fr.md).

## Variables d'environnement

| Variable | Où | Rôle |
| --- | --- | --- |
| `DATABASE_URL` | API | PostgreSQL (rôle propriétaire). L'API bascule en rôle `authenticated` pour chaque requête : la RLS s'applique. |
| `AUTH_MODE` | API | `supabase` (JWT vérifiés) ou `dev` (en-tête `x-dev-user-id`, refusé si `NODE_ENV=production`). |
| `SUPABASE_URL` / `SUPABASE_JWT_SECRET` | API | Vérification des jetons Supabase (JWKS, ou ancien secret HS256). |
| `TOKEN_ENCRYPTION_KEY` | API | Clé AES-256-GCM (32 octets base64) des jetons d'intégration, et signature des états OAuth / webhooks. |
| `CALENDAR_PROVIDER`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | Fournisseur d'agenda. |
| `API_PUBLIC_URL`, `APP_PUBLIC_URL`, `CORS_ORIGINS` | API | URLs publiques et origines autorisées. |
| `PAYMENT_PROVIDER`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PLATFORM_FEE_BP` | API | Paiement en ligne (Stripe Connect ou bac à sable). |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | API | Emails (Resend ou console). |
| `JOBS_INTERVAL_SECONDS`, `CRON_SECRET` | API | Rappels et tâches périodiques. |
| `LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `LLM_MODEL`, `LLM_ROUTER_MODEL` | API | Assistant IA (`fake` = démo sans clé, `anthropic` = Claude). |
| `INSTAGRAM_PROVIDER` | API | Instagram (`fake` = bac à sable, `instagram` = Graph API, utilise `META_APP_ID` / `META_APP_SECRET`). |
| `WHATSAPP_PROVIDER`, `META_APP_ID`, `META_APP_SECRET`, `META_SIGNUP_CONFIG_ID`, `WHATSAPP_VERIFY_TOKEN`, `META_GRAPH_VERSION` | API | WhatsApp (`fake` = bac à sable, `whatsapp` = Cloud API). |
| `SPEECH_PROVIDER`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | API | Transcription des vocaux et réponses vocales. |
| `BILLING_PROVIDER`, `STRIPE_BILLING_PRICE_ID`, `STRIPE_BILLING_WEBHOOK_SECRET` | API | Abonnement des coachs (`fake` = bac à sable, `stripe` = Stripe Billing). |
| `PLAN_PRICE_LABEL`, `TRIAL_DAYS`, `BILLING_GRACE_DAYS` | API | Prix affiché (29 € / mois), durée de l'essai (14 j), délai avant lecture seule (7 j). |
| `EXPO_PUBLIC_APP_URL` | App | Adresse publique de l'app, pour le lien de réservation affiché au coach. |
| `EXPO_PUBLIC_*` | App | Publiques, incluses dans l'app. Aucun secret. |

## Tests

```bash
pnpm test                       # unitaires (core, integrations) + intégration API (PostgreSQL requis)
pnpm build:web && pnpm e2e      # Playwright, PC et téléphone, sur une base padelcoach_e2e
```

- **core** : calcul des créneaux (fuseaux, changement d'heure, trajets, exceptions, préavis), conflits.
- **core** (suite) : règle de paiement par centre, conditions d'annulation, places restantes en collectif, commission.
- **integrations** : Stripe (charges vers le compte du coach, signature des webhooks).
- **api** : isolation stricte entre coachs (API et SQL direct sous RLS), réservations concurrentes (contrainte d'exclusion), synchro agenda, signature des webhooks ; phase 2 : réservation publique, deux élèves sur le même créneau, clé d'idempotence, paiement en ligne puis webhook rejoué, remboursement, paiement expiré, annulation tardive, collectif complet / minimum non atteint, liste d'attente, rappels envoyés une seule fois, encaissement sur place, espace élève.
- **core** (phase 3) : statistiques élève (mois en heure locale), progression par catégorie, taux de remplissage, validation des comptes rendus.
- **api** (phase 3) : catégories, comptes rendus privés / partagés (email une seule fois), refus d'un élève absent du cours, fiche et stats, plans, objectifs, espace élève sans fuite des notes privées, isolation entre coachs (API et SQL), tableau de bord.
- **integrations** (phase 4) : faux modèle (les 6 demandes d'exemple, dates résolues), coût des jetons.
- **api** (phase 4) : routage, historique envoyé en texte seul, dispos proposées puis créées à la validation et défaites, double clic, cours de Léa déplacé avec email, élève inconnu, historique de Thomas, compte rendu dicté, plan de 6 séances, annulation d'une carte, liens de paiement (non réversibles), export CSV, mode automatique (sauf actions sensibles), journal, budget (402), streaming SSE, isolation entre coachs.
- **core** (phase 5) : lecture des exports WhatsApp (Android, iOS, messages sur plusieurs lignes), paires question → réponse, profil de style en clair, réponses types, annonce des créneaux.
- **integrations** (phase 5) : webhook WhatsApp (textes, listes, vocaux, historique, échos), corps de l'API Cloud (listes, groupes, modèles), signature, intentions des élèves.
- **api** (phase 5) : bac à sable connecté et historique demandé, brouillon puis validation, réservation depuis la liste (une seule fois même rejouée), élève inconnu, vocal transcrit et réponse vocale, escalade puis réponse du coach (exemple appris), message d'élève traité comme une donnée, commandes du coach avec « oui », import d'un export (sans accord refusé), groupe et annonce proposée puis envoyée une fois, webhook signé et rejoué, rappel par modèle.
- **integrations** (phase 6) : comptes Instagram (pages sans compte pro ignorées), publication d'une story (conteneur `STORIES`, attente, `media_publish`), lien Playtomic.
- **api** (phase 6) : visuels story et post servis en PNG public, story en attente puis publiée une seule fois, règle de post récurrente, modes de terrain (fourni, club prévenu par email avec confirmation en un clic, Playtomic), alerte unique au coach, lien falsifié refusé, agent Communication (story avec image puis publication après validation, annonce WhatsApp hebdomadaire créée puis défaite).
- **core** (phase 7) : conditions, variables des messages, modèles valides, outils des agents selon le canal.
- **api** (phase 7) : compte rendu envoyé une seule fois et seulement si partagé, relance proposée puis envoyée par modèle WhatsApp, avis au 3e cours avec le lien du coach, récap à l'heure choisie, automatisation créée et mise en pause depuis le chat, agent perso limité à ses outils, agent WhatsApp (ton et consignes, un seul actif).
- **api** (phase 8) : essai à la création, abonnement par le bac à sable puis webhook, lecture seule après l'essai (402 en écriture, lecture permise), champs d'abonnement non modifiables par le coach, démarrage guidé.
- **e2e** : abonnement (essai puis souscription en bac à sable), démarrage guidé.
- **e2e** : automatisations (modèle ajouté, pause), agent créé depuis un modèle et utilisé dans le chat.
- **e2e** : Instagram (visuel généré et story publiée), terrains à réserver au tableau de bord.
- **e2e** : WhatsApp (brouillon validé, réservation d'un numéro inconnu, style affiché, groupe créé avec son lien).
- **e2e** : chat IA (dispos validées puis défaites, journal ; historique et impayés en cartes ; lien de paiement annulé ; panneau à côté de l'agenda sur PC ; bouton flottant sur téléphone).
- **e2e** : « le coach met ses dispos » (formulaire et glisser sur l'agenda), création de centre et de séance ; « l'élève réserve et paie » (en ligne, puis sur place avec annulation) ; suivi élève (fiche, compte rendu noté et partagé, nouvel élève avec objectif, tableau de bord).

Les tests API utilisent `DATABASE_URL` si défini, sinon `postgres://padel:padel@localhost:5432/padelcoach_test`. **Attention : ils vident la base visée.**
