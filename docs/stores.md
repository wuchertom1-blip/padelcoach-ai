# Publication App Store et Google Play

## Ce qui est prêt

- `apps/app/eas.json` : profils `development` (build de dev, nécessaire pour la dictée vocale), `preview` (test interne, APK Android) et `production` (numéro de build incrémenté automatiquement).
- `apps/app/app.json` : identifiants `app.padelcoach.ai` (iOS et Android), iPad, chiffrement standard déclaré (`ITSAppUsesNonExemptEncryption: false`), permission micro.
- Fiches des stores en français : [`store/fiche-fr.md`](store/fiche-fr.md).

## Ce que Tom doit faire (comptes à son nom)

1. Compte Apple Developer (99 $/an) et compte Google Play Console (25 $ une fois).
2. `npx eas-cli@latest login`, puis `npx eas-cli@latest init` dans `apps/app` (ajoute l'id du projet EAS dans `app.json`).
3. Variables EAS du profil `production` : `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (`eas env:create`). Aucun secret serveur dans l'app.
4. `npx eas-cli@latest build --profile production --platform all`, puis `npx eas-cli@latest submit --platform ios` / `--platform android`.
5. Dans App Store Connect : un **compte de démo** pour la review (Apple l'exige quand l'app demande une connexion), l'URL de la politique de confidentialité, les « App Privacy » (email, téléphone, contenu des messages pour l'assistant).
6. Dans Google Play : formulaire « Sécurité des données », public cible (adultes, professionnels), catégorie Productivité ou Sport.

## L'abonnement du coach et les règles des stores

**Choix fait** : l'abonnement se prend sur le web (Stripe Billing). Dans les apps iOS et Android, on affiche seulement l'état de l'abonnement : **aucun prix, aucun bouton, aucun lien d'achat**. Un coach sans abonnement actif garde son espace en lecture seule.

Pourquoi :

- **Apple** — la règle 3.1.1 impose l'achat intégré (IAP) pour débloquer des fonctions dans l'app. La règle 3.1.3(b) « services multiplateformes » permet d'utiliser dans l'app un abonnement acheté ailleurs, **à condition qu'il soit aussi proposé en IAP**. Des apps B2B « comptes existants uniquement » sont encore refusées en 3.1.1 ([exemple récent](https://developer.apple.com/forums/thread/811018)). Aux États-Unis, depuis mai 2025, un lien vers un paiement externe est autorisé ([MacRumors](https://www.macrumors.com/2025/05/01/apple-updates-u-s-app-review-guidelines-epic/)) ; dans l'UE, il faut le droit « External Purchase Link » d'Apple (avec commission). En France, hors de ce droit, pas de lien.
- **Google Play** — les services numériques passent par Google Play Billing, ou par un système alternatif / un lien externe dans les programmes autorisés (EEE, Royaume-Uni, États-Unis). Le nouveau barème est entré en vigueur le 30 juin 2026 : frais de service de 10 % sur le premier million de dollars, plus 5 % si Google encaisse ([annonce](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)).

**Risque** : Apple peut refuser la première version en 3.1.1. Deux sorties possibles :

1. Répondre en invoquant 3.1.3(b) et le caractère professionnel (outil de gestion pour indépendants) : ça marche parfois.
2. Ajouter l'abonnement en achat intégré (via RevenueCat ou `expo-iap`) au même prix ou un peu plus cher (commission de 15 % la première année avec le Small Business Program). Le serveur sait déjà gérer un statut d'abonnement : il suffirait d'ajouter un webhook App Store / Play.

À revérifier juste avant la soumission : les règles bougent vite (dernière vérification le 11 décembre 2026).

## Les paiements des élèves (Stripe Connect)

Les cours de padel sont un **service physique** : Apple (3.1.3(e)) et Google autorisent un paiement hors IAP. Le paiement en ligne des élèves passe donc bien par Stripe dans les apps.

Sources :
- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [Forum Apple : B2B SaaS refusée en 3.1.1](https://developer.apple.com/forums/thread/811018)
- [Forum Apple : 3.1.3(b) pour un service multiplateforme](https://developer.apple.com/forums/thread/825551)
- [Google Play : facturation élargie (juin 2026)](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)
- [Google Play : règles de paiement](https://support.google.com/googleplay/android-developer/answer/9858738)
