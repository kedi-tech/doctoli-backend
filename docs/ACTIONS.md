# Journal des actions — réalisation du backend DÔCTÔLI

Date : 26 novembre 2026. Ce journal liste ce qui a été fait, dans l'ordre, et les décisions prises.

## 1. Analyse

- Lecture de `contexts/prompt.md` : backend Node.js (Fastify, Prisma, JWT), architecture en couches, secrets en variables d'environnement, sécurité renforcée, documentation, collection d'API et document pour le frontend.
- Lecture complète de `contexts/BACKEND-REQUIREMENTS.md` (§0 à §13) : 7 clients, règles non négociables (projections par rôle, identité par jeton, heure serveur, GNF entiers, machine à états, erreurs en français, audit), modèle de données, règles §5, API §6 et §6.1, erreurs §7, audit §8, intégrations §9, tâches §10, points ouverts §11.
- Lecture de `contexts/acces.sh` : URL MySQL. Le paramètre `?schema=public` (propre à PostgreSQL) a été retiré pour MySQL.
- Contrôles d'environnement : Node 22.20, npm 10.9, port MySQL joignable, **base `doctoli` vide** (introspection Prisma), donc migration possible sans risque d'écraser des données.

## 2. Mise en place du projet (`backend/`, dépôt séparé comme demandé au §13)

- `npm init`, dépendances : `fastify@5`, `@fastify/{jwt,helmet,cors,rate-limit,sensible,swagger,swagger-ui}`, `fastify-plugin`, `fastify-type-provider-zod`, `zod@4`, `@prisma/client@6`, `secure-json-parse` ; développement : `prisma@6`, `typescript`, `tsx`, `vitest@3`, `pino-pretty`.
- `.env` créé avec l'URL MySQL fournie et des **secrets générés aléatoirement** (JWT, pepper OTP, clé AES de 256 bits, secret QR, secret webhook). `.env.example` documenté sans valeur réelle. `.gitignore` exclut `.env*`.
- `tsconfig` strict (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`), ESM.

## 3. Base de données

- `prisma/schema.prisma` : 43 modèles couvrant le §4 (identité et sessions, assurance, réseau, catalogue, ordonnances, commandes, livraison, paiements, bons, réclamations, fraude, téléconsultation, exploitation, gouvernance, audit, fichiers chiffrés, idempotence, nonces QR).
- Migration `init` appliquée, puis `relations_and_ceiling_reservation` (relations pour les projections et champ `Order.reservedCeiling`).
- `prisma/seed.js` idempotent, refusé en production : 2 assureurs, 3 entreprises, 6 établissements actifs avec documents vérifiés, réseau, 9 médicaments, stocks, formulaires, tarifs d'actes, 16 comptes du personnel (dont **Ansoumane Djiguinee** et **Jean Claude Kolie** pour « Mutuelle Démo Conakry », §6.1), 2 patients, 1 assuré du fichier assureur.

## 4. Code

1. **Domaine pur** (`src/domain`) : portage des règles de `packages/domain` sous les mêmes noms (`splitCovered`, `assertTransitionFor`, `rightsAt`, `splitShares`, `preAuthorise`, `checkPrescription`, `verifyMemberQr`, `memberQrRejectionMessage`, `rejectionMessage`, `detectFraud`, `insurerScore`…).
2. **Plugins** : erreurs en français, parseur JSON sécurisé, Helmet, CORS, rate-limit, Swagger, Prisma, authentification (JWT + session serveur + gardes par app et rôle), idempotence.
3. **Projections** (`src/views`) : vue patient, pharmacien (sans adresse), offre coursier (zone, distance, gain), mission coursier (adresse seulement après le scan de retrait), ops (logistique et argent), assureur (sans téléphone ni adresse), accueil (sans données médicales).
4. **Services partagés** : verrous de ligne, transitions, recalcul du devis, réservation et libération du plafond, offres, jetons de réception, effets de la livraison, factures automatiques, recalcul de la fraude, paiements.
5. **Modules** (routes, contrôleur, service, schémas) : auth, réseau, patient, pharmacie, coursier, clinique, assureur, exploitation, gouvernance, paiements. Au total, **140 opérations**.
6. **Tâches de fond** : expiration des offres et réémission, expiration des devis et commandes, délai des paiements, expiration des droits, purge.

## 5. Vérifications effectuées

| Vérification | Résultat |
|---|---|
| `tsc --noEmit` (strict) | OK, 0 erreur |
| `npm run build` | OK (`dist/`) |
| Tests unitaires du domaine | **35/35** |
| Tests de bout en bout sur la base réelle | **19/19** parcours |
| Démarrage réel + `/health`, `/ready`, 404, 401, validation, numéro inconnu | OK |
| En-têtes de sécurité (CSP, nosniff, frame, no-store, X-Request-Id) | OK |
| JWT altéré, `alg: none` | refusés (401) |
| Prototype poisoning, JSON invalide, corps trop gros, `text/plain` | refusés (400 / 413 / 415) |
| CORS : origine étrangère refusée, origine listée acceptée | OK |
| `npm audit --omit=dev` | 4 « high » dans le CLI Prisma (outil de dev), documentés |

## 6. Problèmes rencontrés et corrections

- **Vitest 5.1.2** plantait avant même d'exécuter un test trivial : épinglé sur Vitest 3.
- **Zod 4** : `z.record` à clés énumérées est exhaustif, remplacé par `z.partialRecord` pour les horaires.
- **Corps vide** avec `Content-Type: application/json` (fréquent côté clients) : rejeté par défaut par Fastify. Parseur remplacé (corps vide toléré, anti-pollution de prototype conservée).
- **Latence de la base distante** (~175 ms par aller-retour) : les tests de bout en bout dépassaient 30 s. Délai porté à 180 s. Recommandation de colocaliser l'API et la base en production.
- **Verrou Windows** sur la DLL Prisma pendant les tests : `prisma generate` échoue si un processus utilise le client. Il suffit de relancer le build une fois les tests terminés.

## 7. Décisions sur les points ouverts (§11)

Voir `docs/BACKEND.md §6`. En résumé : frais de livraison de 15 000 GNF et gain coursier de 10 000 GNF (configurables), plafond réservé puis libéré en cas d'échec, vérification des droits dans le portail, QR signé et nonce à usage unique, aucune purge des images tant que la durée de conservation n'est pas décidée.

## 8. Livrables

| Fichier | Contenu |
|---|---|
| `backend/` | Code source complet |
| `backend/docs/BACKEND.md` | Documentation technique (architecture, sécurité, configuration, données, règles, tâches, mise en production) |
| `backend/docs/FRONTEND-API.md` | Guide d'intégration à transmettre au frontend |
| `backend/docs/openapi.json` | Contrat OpenAPI 3 (aussi servi sur `/docs/json`) |
| `backend/collection/doctoli.postman_collection.json` | Collection Postman, importable dans Bruno et Insomnia (141 requêtes + 14 connexions de démo, capture automatique des identifiants) |
| `backend/docs/ACTIONS.md` | Ce journal |

## 9. Actions recommandées côté équipe

1. **Changer le mot de passe MySQL `root`**, qui a circulé en clair dans `contexts/acces.sh`, et créer un utilisateur dédié à droits limités pour l'API.
2. Fermer le port 3306 à Internet (aujourd'hui joignable publiquement) et activer TLS sur MySQL.
3. Brancher les vrais fournisseurs SMS et Mobile Money (`src/integrations`).
4. Planifier la migration vers Prisma 7 (alertes `npm audit` du CLI).
5. Décider de la durée de conservation des images et des scans (§11.5).

## 10. Intégration SMS Nimba (ajout du 26/11/2026)

- Accès lus dans `contexts/acces.sh` et copiés dans `backend/.env` (jamais dans le code ni la doc).
- Format de l'API vérifié directement auprès de Nimba **sans envoyer de SMS** : `GET /v1/accounts` (compte actif, 11 632 SMS de crédit), `GET /v1/sendernames` (« KEDI TECH » accepté), `POST /v1/messages` avec un corps vide pour lire les champs requis (`to`, `sender_name`, `message`).
- `src/integrations/sms.js` : fournisseur `NimbaSms` (timeout 10 s, numéros au format `224XXXXXXXXX`, aucun contenu de SMS dans les logs).
- Échec d'envoi : le code OTP est supprimé (pas de blocage de 60 s) et l'API répond `503 sms_unavailable` en français.
- Message en GSM-7 sans accent : un seul SMS facturé au lieu de deux ou trois en UCS-2.
- Garde-fou `SMS_DEV_ALLOWLIST` : hors production, seuls les numéros listés reçoivent un vrai SMS. Les tests forcent le mode console.
- Tests : 3 tests unitaires (format de requête, erreurs, garde-fou) ; démarrage réel vérifié.
- La clé Nimba a elle aussi circulé en clair dans `contexts/` : régénérez-la depuis le tableau de bord Nimba avant la production.

## 11. Passage de TypeScript à JavaScript (ajout du 26/11/2026)

À la demande, le projet est désormais en **JavaScript pur (ESM)**, exécuté directement par Node, sans étape de compilation.

- Conversion des 86 fichiers (`src`, `test`, `scripts`, `prisma/seed`, `vitest.config`) avec le retrait de types intégré à Node (`module.stripTypeScriptTypes`). Le code, les commentaires et la mise en forme restent identiques ; seules les annotations de type ont disparu.
- Les propriétés de constructeur TypeScript (`readonly code`, `private log`) sont devenues des affectations explicites (`AppError`, `InvalidTransitionError`, fournisseurs SMS).
- Les types utiles à la lecture (`AuthUser`, `AccessTokenClaims`, `HttpRequest`, `ScoreClaim`, `Gnf`, `Bps`) sont conservés en commentaires JSDoc `@typedef` : l'éditeur continue de proposer l'autocomplétion.
- Supprimés : `tsconfig.json`, `tsconfig.build.json`, `dist/`, les dépendances `typescript` et `tsx`. Ajoutés : `jsconfig.json` (éditeur) et `npm run check` (`node --check` sur chaque fichier).
- Scripts : `dev` = `node --watch src/server.js`, `start` = `node src/server.js`, seed et exports lancés par `node`.
- Dockerfile : référence à un `prisma.config.js` inexistant retirée, sonde de santé corrigée en `/health`.
- Vérifications après conversion : syntaxe 86/86, tests unitaires **38/38**, parcours de bout en bout **19/19** sur la base réelle, démarrage réel (`/health` OK, 401 sans jeton), régénération de `openapi.json` (140 opérations) et de la collection Postman.
- Une copie de la version TypeScript a été gardée hors du dépôt, le temps de valider.
