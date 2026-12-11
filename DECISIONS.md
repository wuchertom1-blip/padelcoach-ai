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
| 2026-12-11 | Réservation sans compte | L'élève réserve avec prénom, nom, email, téléphone ; il reçoit un lien signé (HMAC) pour gérer sa réservation. Le compte élève est facultatif et retrouve ses réservations par email confirmé. | Moins de friction : c'est le coach qui partage le lien sur WhatsApp ou Instagram. |
| 2026-12-11 | Élève unique par email | Un élève = une ligne par email (insensible à la casse), partagée entre coachs via `coach_students` | Évite les doublons quand l'élève réserve plusieurs fois ; les notes privées restent par coach. |
| 2026-12-11 | Verrou de réservation | La réservation publique verrouille la ligne du coach (`for update`) le temps de vérifier et créer le cours | Les réservations d'un même coach passent l'une après l'autre ; la contrainte d'exclusion reste le dernier filet. |
| 2026-12-11 | Paiement en ligne | Stripe Connect Express, « destination charges » avec `on_behalf_of` : l'argent va au coach, la plateforme peut prélever une commission (0 % par défaut) | Le coach est le vendeur (factures, litiges) ; aucune donnée de carte ne passe par nos serveurs. |
| 2026-12-11 | Créneau bloqué | 30 min pendant le paiement (minimum imposé par Stripe pour expirer une session de paiement), + 5 min de marge | Un paiement qui arrive après la libération est remboursé automatiquement. |
| 2026-12-11 | Repli de paiement | Centre « paiement en ligne » mais coach sans compte Stripe actif → réservation en paiement sur place | Le coach n'est jamais bloqué tant que Stripe n'est pas activé. |
| 2026-12-11 | Annulation | Gratuite jusqu'à 24 h avant (réglable 0–168 h) ; après, annulation « tardive » : cours dû, pas de remboursement. Annulation par le coach ou le système : toujours remboursée. | Règle courante chez les coachs ; réglable par coach. |
| 2026-12-11 | Dernier élève parti | Quand plus personne n'est inscrit, le cours est annulé et le créneau redevient libre | Sinon le créneau resterait bloqué dans l'agenda. |
| 2026-12-11 | Liste d'attente | Par jour (et centre facultatif), tous les inscrits reçoivent un email, premier arrivé premier servi | Plus simple et plus utile qu'une attente sur un créneau précis. |
| 2026-12-11 | Collectifs | À l'échéance `confirm_hours_before` (24 h par défaut) : confirmé si le minimum est atteint, sinon annulé et remboursé | Évite au coach de se déplacer pour un groupe incomplet. |
| 2026-12-11 | Tâches périodiques | Boucle dans l'API (`JOBS_INTERVAL_SECONDS`) ou cron externe (`/internal/jobs/run`) ; chaque étape est idempotente (`outbound_messages.dedupe_key`) | Pas de service en plus pour une seule instance ; sûr si deux instances tournent. |
| 2026-12-11 | Emails | Resend (API HTTP), textes en français dans l'API pour l'instant, .ics joint | Simple, bon taux de délivrabilité, région UE possible. Les textes passeront dans `@padelcoach/i18n` avec la 2e langue. |
| 2026-12-11 | Temps réel | Supabase Realtime reporté : l'app recharge les données à chaque écran | Nécessite le projet Supabase réel ; aucune perte de fonction en attendant. |
| 2026-12-11 | Évaluation de l'élève | Niveau, main et côté sont stockés par coach (`coach_students`), pas sur la fiche partagée | Deux coachs peuvent juger différemment un même élève ; l'identité (nom, contact) reste unique et appartient à l'élève dès qu'il a un compte. |
| 2026-12-11 | Catégories | 12 catégories padel créées pour chaque coach, renommables, réordonnables, archivées (jamais supprimées) | Les notes passées gardent leur catégorie. |
| 2026-12-11 | Progression | « Maintenant » = moyenne des 3 dernières notes d'une catégorie, « au début » = des 3 premières | Lisse une séance ratée sans cacher la tendance. |
| 2026-12-11 | Ce que voit l'élève | Seuls les comptes rendus « partagés » (et leurs notes), les plans et objectifs marqués visibles ; jamais les notes privées | Le coach garde un espace privé ; contrôlé par la RLS et testé. |
| 2026-12-11 | Taux d'annulation | (annulations par l'élève + absences) / (cours faits + absences + annulations par l'élève) ; un cours passé non pointé compte comme fait | Mesure la fiabilité de l'élève, pas les annulations du coach. |
| 2026-12-11 | Remplissage | Temps de cours compris dans les dispos / temps de dispo, semaine en cours | Un cours ajouté hors dispo ne fait pas dépasser 100 %. |
| 2026-12-11 | Élève à relancer | Aucun cours depuis 30 jours et rien de prévu ; message proposé à copier ou envoyer via WhatsApp (lien wa.me, seulement si l'élève a accepté WhatsApp) | Aucun envoi automatique sans le coach (relances automatiques avec les agents, phases 4–5). |
| 2026-12-11 | Graphiques | react-native-svg, une seule teinte (le vert de l'app), petites courbes par catégorie au lieu d'une courbe à 12 couleurs | Lisible en mode sombre et pour les daltoniens, même rendu sur iOS, Android et web. |
| 2026-12-11 | Hors ligne | Cache React Query persistant (AsyncStorage, 24 h) pour les données du coach ; pages publiques et paiements exclus ; vidé à la déconnexion | Consultation de l'agenda du jour et des fiches sans réseau, sans base locale à synchroniser. |
| 2026-12-11 | Commentaire vocal | Reporté à la phase 4 (chat IA) : la dictée et le résumé automatique utilisent le même pipeline que le mode vocal | Évite de construire deux fois la transcription. |
