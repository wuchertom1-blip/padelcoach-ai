# Décisions

Choix pris sans validation explicite, comme demandé (« prends la décision la plus simple et note-la »). Chacun est réversible.

| Date | Sujet | Décision | Pourquoi |
| --- | --- | --- | --- |
| 2026-12-11 | API | Hono 4 (et non NestJS), Node 22, hébergement prévu sur Fly.io région Paris | Plus léger, même TypeScript partout. Supabase n'héberge pas de serveur Node permanent. Hono 5 vient de sortir : on attend qu'il se stabilise. |
| 2026-12-11 | Accès base | L'API se connecte en rôle propriétaire puis passe en `authenticated` avec les claims JWT à chaque requête | La RLS s'applique exactement comme via PostgREST : un bug dans l'API ne peut pas faire fuiter les données d'un autre coach. |
| 2026-12-11 | Tests base | PostgreSQL simple + stub du schéma `auth` de Supabase (`supabase/dev/auth_stub.sql`) | Tests rapides en local et en CI sans Docker ; les migrations restent celles appliquées sur Supabase. |
| 2026-12-11 | Créneaux | Calculés à la volée dans `packages/core`, jamais stockés | Toujours justes quand une dispo, un cours ou un événement perso change. Le même code tourne dans l'API, l'app (aperçu) et plus tard les agents. |
| 2026-12-11 | Double réservation | Contrainte d'exclusion PostgreSQL (`btree_gist`) sur les cours non annulés d'un coach | Garantie au niveau base, même si deux requêtes arrivent en même temps. |
| 2026-12-11 | Heures | Stockage UTC, règles en heure locale du centre, calcul avec Luxon | 18h reste 18h au changement d'heure. |
| 2026-12-11 | Granularité | Pas de 15 min pour les débuts de créneaux | Couvre 1h et 1h30. Paramètre du moteur. |
| 2026-12-11 | Trajets | Valeur par paire de centres, 30 min par défaut (réglable) | Plus simple et fiable qu'un calcul d'itinéraire en V1. |
| 2026-12-11 | Terrains | Phase 1 : nombre de terrains par centre et blocs « terrain indisponible » dans le moteur ; pas de choix de terrain | La réservation de terrain arrive en phase 6. |
| 2026-12-11 | Style | StyleSheet React Native + jetons de thème (`apps/app/src/lib/theme.ts`) au lieu de NativeWind | La compatibilité de NativeWind avec Expo SDK 58 / React Native 0.88 n'est pas confirmée. Les jetons gardent le design cohérent ; NativeWind pourra être ajouté plus tard sans toucher la logique. |
| 2026-12-11 | Navigation | Onglets JS d'Expo Router : en bas sur téléphone, barre latérale à partir de 900 px | Même navigation sur les trois plateformes, comme demandé (3 onglets + menu). |
| 2026-12-11 | Création de dispo | Glisser à la souris sur PC, appui long puis glisser sur écran tactile, bouton + partout | Sur téléphone, un glisser simple doit rester un défilement. |
| 2026-12-11 | Archivage | Centres et types de séance sont archivés, pas supprimés | L'historique des cours et des paiements doit rester lisible. |
| 2026-12-11 | Jetons d'intégration | Chiffrés AES-256-GCM dans `integrations.encrypted_tokens`, colonne illisible pour le rôle utilisateur | Exigé (5.3). Seule l'API, en rôle système, les lit. |
| 2026-12-11 | Webhooks Google | Jeton de canal signé HMAC (coach id), limite de débit par IP | Vérification d'origine sans stocker de secret par canal. |
| 2026-12-11 | Limite de débit | En mémoire par instance | Suffisant avec une instance ; passer à Redis (Upstash) en montant en charge. |
| 2026-12-11 | Langue | Langue de l'appareil si fr / es / en, sinon fr ; es et en retombent sur le français tant qu'ils ne sont pas traduits | i18n prêt sans bloquer la V1. |
| 2026-12-11 | Dépôt | Le dépôt GitHub est **public** à date | À passer en privé si le code ne doit pas être visible (Settings → Danger Zone). |
