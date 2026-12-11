# PadelCoach AI

Assistant IA et application pour coachs de padel indépendants : agenda multi-clubs, réservation par les élèves, paiements, suivi pédagogique, et un chat IA qui peut tout faire à la place des écrans.

**État : Phase 1 (cœur coach).** Voir [ROADMAP.md](ROADMAP.md) et [DECISIONS.md](DECISIONS.md).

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

## Variables d'environnement

| Variable | Où | Rôle |
| --- | --- | --- |
| `DATABASE_URL` | API | PostgreSQL (rôle propriétaire). L'API bascule en rôle `authenticated` pour chaque requête : la RLS s'applique. |
| `AUTH_MODE` | API | `supabase` (JWT vérifiés) ou `dev` (en-tête `x-dev-user-id`, refusé si `NODE_ENV=production`). |
| `SUPABASE_URL` / `SUPABASE_JWT_SECRET` | API | Vérification des jetons Supabase (JWKS, ou ancien secret HS256). |
| `TOKEN_ENCRYPTION_KEY` | API | Clé AES-256-GCM (32 octets base64) des jetons d'intégration, et signature des états OAuth / webhooks. |
| `CALENDAR_PROVIDER`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | Fournisseur d'agenda. |
| `API_PUBLIC_URL`, `APP_PUBLIC_URL`, `CORS_ORIGINS` | API | URLs publiques et origines autorisées. |
| `EXPO_PUBLIC_*` | App | Publiques, incluses dans l'app. Aucun secret. |

## Tests

```bash
pnpm test                       # unitaires (core, integrations) + intégration API (PostgreSQL requis)
pnpm build:web && pnpm e2e      # Playwright, PC et téléphone, sur une base padelcoach_e2e
```

- **core** : calcul des créneaux (fuseaux, changement d'heure, trajets, exceptions, préavis), conflits.
- **api** : isolation stricte entre coachs (API et SQL direct sous RLS), réservations concurrentes (contrainte d'exclusion), synchro agenda, signature des webhooks.
- **e2e** : « le coach met ses dispos » (formulaire et glisser sur l'agenda), création de centre et de séance.

Les tests API utilisent `DATABASE_URL` si défini, sinon `postgres://padel:padel@localhost:5432/padelcoach_test`. **Attention : ils vident la base visée.**
