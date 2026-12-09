# Hiro & Nous

Carnet familial privé pour organiser les trajets de crèche. L’accueil présente le prochain trajet, les demandes et les synchronisations. Le planning couvre deux semaines en heure de Paris. Les jours apparaissent en colonnes, avec le dépôt et la récupération en lignes. Le premier planning du foyer se confirme en une fois par son auteur. Ensuite, chaque parent peut composer un lot, le relire et choisir de l’appliquer directement ou de l’envoyer à l’autre parent pour une validation globale. Les deux parcours utilisent le même moteur de validation pour les propositions manuelles et celles de l’assistant.

L’onglet À faire contient une liste commune aux deux parents, synchronisée en temps réel. Chaque tâche peut avoir une échéance, être confiée à un parent ou aux deux, et porter jusqu’à huit tags. La saisie rapide accepte des `#tags` dans le titre. Les filtres combinent la personne, un tag et l’affichage des tâches faites durant les 30 derniers jours. L’accueil rappelle les tâches du jour et en retard. La base fixe l’auteur et la personne qui coche, et prévient quand une tâche est confiée à l’autre parent.

## L’app du foyer

La navigation compte cinq onglets : Accueil, Planning, À faire, Courses et Infos. Les Paramètres (notifications, agendas Google, horaires) s’ouvrent depuis l’avatar.

- **Fermetures et vacances** : depuis Planning, « Fermer la crèche » ferme jusqu’à 60 jours en une saisie, avec un motif, directement ou avec l’accord de l’autre parent. L’agenda Google suit.
- **Demande express « Je ne peux pas »** : pour un de ses créneaux d’aujourd’hui ou de demain. L’autre parent reçoit une alerte urgente et accepte en un geste. La demande expire à l’heure du créneau.
- **Notifications** : chaque notification a un destinataire (jamais soi-même), un état lu et un type que l’on peut couper. Web Push (iOS 16.4+ depuis l’écran d’accueil) via VAPID, sans service tiers. Purge après 90 jours.
- **Courses** : liste commune rangée par rayon (deviné à partir du nom), articles fréquents en un geste, articles achetés masqués après 24 h, saisie hors ligne rejouée au retour du réseau.
- **Ménage et tâches récurrentes** : répétition chaque semaine ou chaque mois ; la suivante est créée quand on coche, en alternant entre les parents si demandé.
- **Infos** : fiche de Hiro (santé, tailles, contacts avec appel direct), codes de la maison chiffrés et masqués, papiers dans un bucket Storage privé (URL signées d’une minute, 20 Mo max) avec rappel 30 jours avant l’expiration.
- **Assistant vocal** (bouton micro de l’en-tête) : dictée Whisper (Groq), puis Claude Haiku 5.5 avec des outils (courses, tâches, ménage, planning, demande express, fermeture). Les courses et tâches sont écrites tout de suite avec un bouton Annuler pendant 10 secondes ; un changement de planning reste une demande à valider. Il n’a accès ni aux codes, ni aux documents, ni à la santé. 30 requêtes par heure et par parent, plafond mensuel de jetons (`ASSISTANT_MONTHLY_TOKENS`, 3 millions par défaut, soit environ 0,50 $).

## Exécuter en local

Utiliser Node 22, puis `npm ci`. Copier les deux variables publiques de `.env.example` dans `.env.local`, avec les valeurs d’un projet Supabase de développement. Lancer `npm run dev`. Autoriser son URL dans Supabase Auth. Utiliser un projet distinct pour les essais. La fonction Edge accepte l’origine de `APP_URL`.

```sh
npm run lint
npm run typecheck
npm run typecheck:edge
npm test
npm run test:providers
npm run test:concurrency
npx playwright install chromium
npm run test:mobile
npm run build
```

Les tests utilisent des données fictives. Le test de concurrence démarre un serveur PostgreSQL temporaire sur loopback. Playwright utilise un écran de taille iPhone et simule les réponses Supabase. Pour utiliser Chrome déjà installé, définir `PLAYWRIGHT_CHANNEL=chrome`.

## Installation serveur

1. Lier la CLI avec `npx supabase login` puis `npx supabase link --project-ref <référence>`. Examiner les tables existantes. Appliquer les migrations avec `npx supabase db push --remote`. Les tables représentent un unique foyer de deux places.
2. Renseigner localement `PARENT_1_EMAIL`, `PARENT_1_NAME`, `PARENT_2_EMAIL` et `PARENT_2_NAME` dans le fichier ignoré `.env.local`. Sur le projet prévu par ce dépôt, lancer `node --env-file=.env.local scripts/invite.mjs`. Le premier login associe chaque place à une identité Google vérifiée. Les invitations et les jetons chiffrés sont inaccessibles par l’API cliente. Pour retirer définitivement un compte, révoquer ses sessions Auth, son consentement Google et ses droits en base avec l’administrateur avant de réutiliser la place.
3. Activer Google dans Auth avec les identifiants du client Web Google Cloud. Activer le hook Before User Created vers `public.invited_google_signup`. Examiner `npx supabase config diff --remote` puis appliquer la configuration Auth ciblée. L’URL du site et les redirections autorisées doivent correspondre exactement à Pages.
4. Activer Google Calendar API et enregistrer dans Google Cloud les callbacks `/auth/v1/callback` et `/functions/v1/google-calendar-callback` sur le domaine HTTPS du projet. Vérifier les utilisateurs de test et les règles Workspace. Le mode OAuth externe Testing peut nécessiter un nouveau consentement après sept jours. Les scopes couvrent les plages occupées, la liste des agendas et les événements. [Autorisations Calendar](https://developers.google.com/workspace/calendar/api/auth) · [OAuth serveur](https://developers.google.com/identity/protocols/oauth2/web-server).
5. Configurer dans Edge Secrets `APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GROQ_API_KEY` et `CALENDAR_KEY` (32 octets aléatoires encodés en base64). Conserver la clé de chiffrement pour les mises à jour. Les modèles sont configurables par `GROQ_CHAT_MODEL` et `GROQ_WHISPER_MODEL`. Pour l’assistant vocal, ajouter `ANTHROPIC_API_KEY` (et facultativement `ASSISTANT_MODEL`, `ASSISTANT_MONTHLY_TOKENS`). Pour les notifications push, ajouter `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url, générées par `npx web-push generate-vapid-keys`) et `VAPID_SUBJECT` (`mailto:…`). Les codes de la maison sont chiffrés avec `CALENDAR_KEY`. Vérifier les droits sur ces modèles dans le compte Groq. [Modèles](https://console.groq.com/docs/models) · [Quotas](https://console.groq.com/docs/rate-limits).
6. Déployer avec `npx supabase functions deploy --use-api --remote`. Les fonctions authentifient respectivement le JWT et la place, le state OAuth à usage unique, ou le secret du worker. Exécuter le fichier de planification SQL de supabase/ops après vérification de l’URL. Le cron examine les tâches dues toutes les cinq minutes. L’application offre aussi un réessai manuel.
7. Choisir GitHub Actions dans Settings → Pages. La CI vérifie les PR et publie les versions de main ayant passé les tests. Le workflow contient les paramètres publics de ce projet. Pour Cloudflare Pages utiliser la commande de build npm, le dossier dist et `VITE_BASE_PATH=/`, puis adapter les origines et callbacks. Vérifier les quotas des offres en cours. [Limites GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) · [Facturation Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase).

## Recette à deux

Ouvrir le site en HTTPS avec chacun des deux comptes. Dans Agendas, connecter Google et sélectionner les calendriers personnels. Choisir explicitement un agenda commun accessible en écriture. Créer le premier planning depuis la grille. Composer ensuite un lot de modifications, vérifier qu’il reste inchangé après le premier accord, puis valider depuis l’autre téléphone. Contrôler l’événement dans l’agenda de test et l’état de synchronisation. Déplacer cet événement côté Google, lancer le rapprochement et vérifier le signalement de conflit.

La durée initiale d’un trajet est de 15 minutes, modifiable dans Paramètres. Un créneau fermé ou non attribué est explicite. Le changement de semaine conserve les affectations enregistrées. Les règles récurrentes et les indisponibilités datées prennent effet à la saisie. Les plages Calendar ont une fraîcheur de 15 minutes. Une panne externe laisse la saisie manuelle accessible. Une modification des horaires invalide les propositions antérieures et remet les événements en file.

Sur iPhone, ouvrir dans Safari puis Partager → Sur l’écran d’accueil. Tester le retour après OAuth et le redémarrage hors ligne. Le cache contient uniquement les fichiers publics de l’application. Les notifications s’affichent dans l’application et, une fois activées dans Paramètres, en push sur le téléphone. Les préférences peuvent être supprimées par leur auteur. L’ancien onglet Discussion est remplacé par l’assistant vocal de l’en-tête.

## Exploitation et retour arrière

Le planning Postgres fait foi. Une transaction verrouille les décisions, vérifie les versions des créneaux, les contraintes et les accords puis enregistre les tâches Calendar. Les échecs temporaires ont cinq essais au maximum. Les changements externes ou révocations demandent une intervention. En cas de conflit, vérifier le calendrier cible et le lien avant une réparation administrative. Les identifiants et les ETags empêchent un écrasement silencieux.

Pour interrompre les écritures Calendar, désactiver le cron et le worker ainsi que le réessai manuel, ou révoquer le consentement Google. Pour revenir au frontend précédent, redéployer le commit connu avec la CI. Redéployer les fonctions de la même révision. Conserver les migrations appliquées et préparer une migration corrective compatible. Avant une restauration Postgres, arrêter les écritures et effectuer une sauvegarde privée. Une restauration des données du foyer ou une suppression d’événements Google requiert une vérification des changements intervenus depuis la sauvegarde.

Pour changer ultérieurement la destination déjà configurée, arrêter le worker, archiver les correspondances du calendrier de test, retirer sa destination et décider avec les deux parents quels créneaux renvoyer. Réactiver la sélection du calendrier réel après leur accord. Un événement Google déjà créé survit à la suppression d’un lien en base.
