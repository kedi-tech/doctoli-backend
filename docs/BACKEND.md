# DÔCTÔLI — Documentation technique du backend

API unique des sept applications DÔCTÔLI (patient, pharmacie, coursier, clinique, exploitation, gouvernance, assureur), conforme à `BACKEND-REQUIREMENTS.md`.

| | |
|---|---|
| Runtime | Node.js ≥ 22, JavaScript (ESM, sans étape de compilation) |
| HTTP | Fastify 5 |
| Validation, OpenAPI | Zod 4 + `fastify-type-provider-zod` + `@fastify/swagger` |
| Base de données | MySQL 8 (InnoDB) via Prisma 6 |
| Authentification | SMS OTP → JWT HS256 (15 min) + refresh token opaque rotatif (30 j) |
| Tests | Vitest : 35 tests unitaires du domaine, 19 parcours de bout en bout sur base réelle |

---

## 1. Architecture

```
src/
├── server.js              Démarrage, arrêt propre (SIGINT/SIGTERM), tâches de fond
├── app.js                 Construction de l'instance Fastify (plugins puis modules)
├── config/env.js          Variables d'environnement validées (refus de démarrer si invalides)
├── plugins/               Transverse, enregistré une fois
│   ├── error-handler.js   Toute erreur → { code, message } en français
│   ├── json-parser.js     JSON sécurisé (anti prototype poisoning), corps vide toléré
│   ├── security.js        Helmet, CORS en liste blanche, rate-limit, Cache-Control: no-store
│   ├── swagger.js         OpenAPI 3 + Swagger UI (/docs)
│   ├── prisma.js          Client Prisma (connexion, fermeture)
│   ├── auth.js            JWT + session serveur (révocation, inactivité) + requireApp(app, roles)
│   └── idempotency.js     En-tête Idempotency-Key, rejeu de la première réponse
├── domain/                Règles PURES, sans framework ni base, testées unitairement
│   ├── money.js           GNF entiers, bps, splitCovered
│   ├── order.js           Machine à états, assertTransitionFor
│   ├── coverage.js        rightsAt, remainingCeiling, splitShares
│   ├── pre-authorisation.js  preAuthorise (ligne par ligne, plafond consommé dans l'ordre)
│   ├── prescription-checks.js  expiree / prescripteur_non_partenaire / doublon, empreinte
│   ├── member-qr.js       Format, fenêtre de 120 s, ordre des contrôles, signature HMAC
│   ├── checkpoint.js      Étiquettes, géorepérage 100 m, jeton 30 s, écart 500 m, hors ligne
│   ├── fraud.js           5 signaux de fraude
│   ├── insurer-score.js   Délai moyen de paiement, taux de rejet
│   ├── permissions.js     Ops, assureur, gouvernance, commissions, cycle de vie des établissements
│   ├── session-policy.js  Inactivité par app, téléphones guinéens
│   └── roles.js           Apps, rôles, messages « numéro inconnu »
├── views/                 Projections par rôle (règle de confidentialité n° 1)
├── services/              Logique métier partagée entre modules
│   ├── order-core.js      Verrous, transitions, calcul du devis, réservation du plafond, offres, jetons
│   ├── delivery.js        Effets de la livraison (wallet, encaissement, facture)
│   ├── claims.js          Factures automatiques, bons → réclamations, recalcul de la fraude
│   ├── payments.js        Lancement et règlement des paiements
│   └── member-qr.js       Vérification serveur du QR, nonce anti-rejeu, réseau
├── modules/<app>/         Une app = un module
│   ├── *.schemas.js       Schémas Zod (validation + OpenAPI)
│   ├── *.routes.js        Déclaration des routes, gardes de rôle, idempotence
│   ├── *.controller.js    Adaptateur HTTP : identité (jeton) + entrée validée → service
│   └── *.service.js       Cas d'usage métier (transactions Prisma)
├── integrations/          SMS, Mobile Money (interfaces + implémentation de dev)
├── jobs/scheduler.js      Tâches de fond (§10)
└── lib/                   Erreurs, crypto, fichiers chiffrés, audit, ids, Prisma
```

**Flux d'une requête** : `onRequest` (rate-limit, puis `requireApp` : JWT, session, app, rôle) → validation Zod → `preHandler` (consentement patient, idempotence) → contrôleur → service (transaction) → projection → `onSend` (stockage idempotent, en-têtes).

---

## 2. Démarrage

```bash
cp .env.example .env          # puis renseignez DATABASE_URL et générez les secrets
npm install
npm run db:deploy             # applique les migrations (prod)   |  npm run db:migrate (dev)
npm run db:seed               # données de démonstration (refusé si NODE_ENV=production)
npm run dev                   # http://localhost:3000  — Swagger : /docs
```

| Script | Rôle |
|---|---|
| `npm run dev` | Serveur avec rechargement à chaud |
| `npm start` | Exécution en production (`node src/server.js`, aucune compilation) |
| `npm run check` | Vérification de la syntaxe de tous les fichiers (`node --check`) |
| `npm test` | Tests unitaires du domaine |
| `npm run test:e2e` | Parcours de bout en bout (base seedée requise) |
| `npm run db:migrate` / `db:deploy` / `db:seed` / `db:reset` | Base de données |
| `npm run openapi` | Exporte `docs/openapi.json` |
| `npm run collection:postman` | Régénère `collection/doctoli.postman_collection.json` depuis l'OpenAPI |

Générer un secret : `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
Clé de chiffrement des fichiers (32 octets en hex) : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

---

## 3. Configuration (`.env`)

Toutes les variables sont validées au démarrage par `src/config/env.js`. En cas d'erreur, le serveur refuse de démarrer et liste **les noms** des variables fautives, jamais leurs valeurs.

| Variable | Défaut | Rôle |
|---|---|---|
| `NODE_ENV` | `development` | `production` active les garde-fous ci-dessous |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | |
| `LOG_LEVEL` | `info` | |
| `TRUST_PROXY` | `false` | `true` derrière nginx ou un load balancer (IP réelle pour le rate-limit) |
| `DATABASE_URL` | — | `mysql://user:pass@host:3306/doctoli` |
| `JWT_ACCESS_SECRET` | — | ≥ 32 caractères |
| `ACCESS_TOKEN_TTL_SEC` | `900` | Durée de vie du JWT |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | |
| `OTP_PEPPER` | — | ≥ 32 caractères ; les OTP sont stockés en HMAC, jamais en clair |
| `OTP_TTL_SEC` / `OTP_MAX_ATTEMPTS` | `300` / `5` | |
| `OTP_DEMO_ENABLED` | `false` | Accepte `000000`. **Refusé au démarrage en production** |
| `FILE_ENCRYPTION_KEY` | — | 64 caractères hex (AES-256-GCM des images) |
| `QR_SIGNING_SECRET` | — | Réservé à la rotation de signature côté serveur |
| `QR_SIGNATURE_REQUIRED` | `false` | `true` dès que toutes les apps patient signent leur QR |
| `QR_REPLAY_PROTECTION` | `true` | Nonce à usage unique (bon de soins, remise au comptoir) |
| `PAYMENT_WEBHOOK_SECRET` | — | HMAC des webhooks Mobile Money |
| `CORS_ORIGINS` | — | Origines web autorisées, séparées par des virgules (**obligatoire en production**) |
| `RATE_LIMIT_MAX` | `300` | Requêtes par minute et par IP |
| `DOCS_ENABLED` | `true` hors prod | Swagger UI |
| `JOBS_ENABLED` | `true` | Tâches de fond dans ce processus |
| `DELIVERY_FEE_GNF` / `COURIER_FEE_GNF` | `15000` / `10000` | Décision ouverte §11.1 |
| `QUOTE_TTL_MIN` / `ORDER_RESPONSE_TIMEOUT_MIN` / `PAYMENT_TIMEOUT_MIN` | `60` / `120` / `15` | Expirations |
| `PROXY_PHONE_NUMBER` | | Numéro masqué coursier ↔ patient |
| `SMS_ENABLED` | `false` | `true` = envoi réel par **Nimba SMS** ; `false` = SMS écrits dans les logs (refusé en production) |
| `SMS_API_URL` / `SMS_API_KEY` / `SMS_SENDER_NAME` | `https://api.nimbasms.com/v1` / — / — | Clé Nimba `base64(service_id:secret)`, nom d'expéditeur accepté (`KEDI TECH`) |
| `SMS_DEV_ALLOWLIST` | vide | Hors production, **seuls ces numéros** reçoivent un vrai SMS (les comptes de démo et les tests ne consomment jamais de crédit) |

En production, le démarrage échoue aussi si les quatre secrets ne sont pas tous différents, ou si la clé de fichiers est un placeholder.

---

## 4. Sécurité

| Menace | Mesure |
|---|---|
| Vol de compte par OTP | OTP aléatoire (`crypto.randomInt`), stocké en HMAC avec pepper, 5 min, 5 essais puis verrouillage, usage unique atomique, 1 code par minute et 5 par heure et par numéro, 5 demandes par minute et par IP |
| Usurpation d'identité | Identité **uniquement** depuis le JWT (§2.2). JWT HS256 à algorithme fixé (pas de `alg: none`), `iss`/`aud` vérifiés |
| Vol de jeton | Access token de 15 min. Refresh opaque haché en SHA-256, **rotation à chaque usage, détection de réutilisation** (session révoquée). Session vérifiée à chaque requête : révocation, compte désactivé, inactivité par app |
| Escalade de privilèges | `requireApp(app, roles)` sur chaque module, rôles fins par route (`accueil` ≠ `medecin`, `admin_assureur`, `SUPERVISEUR`, `owner`). Un changement de rôle révoque les sessions ouvertes |
| Fuite entre périmètres | Requêtes toujours filtrées par l'établissement, l'assureur, le patient ou le coursier du jeton. Hors périmètre : `404` (rien n'est révélé) |
| Fuite de données de santé | Projections par liste blanche (`views/`). Les champs interdits sont **absents** du JSON. Ops sans noms de médicaments, gouvernance en agrégats seulement |
| Injection SQL | Prisma (requêtes paramétrées). Les rares `$queryRaw` utilisent des templates paramétrés |
| Entrées malveillantes | Validation Zod stricte (types, bornes, regex sur les identifiants), `onProtoPoisoning: 'error'`, parseur JSON sécurisé, `text/plain` refusé (415), corps limité à 1 Mo (16 Mo sur l'envoi d'images) |
| Fichiers piégés | Data-URL limitées à JPEG, PNG, WebP et PDF, **contrôle des octets magiques**, 5 Mo maximum, chiffrement AES-256-GCM au repos, lecture tracée dans l'audit et limitée aux rôles concernés |
| Rejeu (QR, scans, paiements) | Nonce QR à usage unique, signature HMAC optionnelle, scans idempotents par `scanId` et liés au coursier, `Idempotency-Key` sur les opérations sensibles |
| Concurrence (double dépense) | Verrous de ligne InnoDB (`SELECT … FOR UPDATE`) sur la commande, l'assuré (plafond), le coursier (wallet), la réclamation et le bon. Mises à jour conditionnelles (`updateMany where status = …`) pour l'acceptation d'offre et les transitions |
| Webhooks falsifiés | HMAC-SHA256 du corps brut, comparaison à temps constant, traitement idempotent |
| Brute force, DoS | Rate-limit global et par route, timeouts de connexion et de requête, `return503OnClosing` |
| Navigateur | Helmet (CSP stricte, `frame-ancestors 'none'`, nosniff, HSTS en prod, `no-referrer`), CORS en liste blanche **sans cookies** (pas de surface CSRF), `Cache-Control: no-store` |
| Fuites dans les logs | Rédaction de `authorization`, `Idempotency-Key`, `code` OTP et jetons. Les erreurs internes ne renvoient jamais de pile ni de SQL |
| Secrets | `.env` hors du dépôt (`.gitignore`), `.env.example` sans valeur réelle, validation forte au démarrage |
| Traçabilité | Journal d'audit (acteur, rôle, action, sujet, avant/après, IP) pour chaque écriture du personnel, y compris les entrées obligatoires du §8 |

---

## 5. Modèle de données

Voir `prisma/schema.prisma` (43 tables). Points clés :

- **Argent** : `Int` pour les montants de ligne, `BigInt` pour les agrégats (plafonds, consommation, bordereaux, règlements, wallets). Aucun `Float` pour l'argent. Les coordonnées GPS sont les seuls `Float`.
- `Account` (unique par `phone + app`) porte le rôle et le rattachement (`establishmentId` ou `insurerId`). `Patient` et `Courier` le prolongent.
- `Session` : refresh haché, hash précédent conservé pour détecter les réutilisations, `lastSeenAt` pour l'inactivité.
- `Order.id` est l'identifiant public `DOC-xxxxxx`. `Order.reservedCeiling` mémorise la part assureur réservée à l'acceptation du devis.
- `Claim` regroupe les factures pharmacie (`FAC-<orderId>`) et les réclamations sur bon de soins (`FAC-<voucherId>`).
- `FraudSignal.key` est une clé stable (type + ids des réclamations) : une alerte examinée garde son examen après recalcul.
- `IdempotencyKey` est unique par `accountId + key`. `QrNonce` sert à l'anti-rejeu. `StoredFile` contient les fichiers chiffrés.

Migrations : `prisma/migrations/` (2 migrations : `init`, `relations_and_ceiling_reservation`).

---

## 6. Règles métier : où elles vivent

| Règle (cahier) | Implémentation |
|---|---|
| §5.1 Machine à états, variante par mode de remise | `domain/order.js` ; **seul** `services/order-core.js › transitionOrder` écrit un statut (verrou + garde optimiste + `OrderEvent`) |
| §5.2 Droits, plafond, bon de soins atomique, réseau | `domain/coverage.js`, `modules/clinic › issueCareVoucher` (verrou sur l'assuré) |
| §5.2 Pré-autorisation ligne par ligne | `domain/pre-authorisation.js`, `order-core › recomputeQuote` |
| §5.2 Contrôles d'ordonnance, empreinte stockée **à la soumission** | `domain/prescription-checks.js`, `patient.service › submitOrder` |
| §5.3 QR assuré (ordre des contrôles, 120 s, signature, nonce) | `domain/member-qr.js`, `services/member-qr.js` |
| §5.4 Points de contrôle, jeton 30 s à l'heure serveur, hors ligne, écart | `domain/checkpoint.js`, `courier.service › judgeAndApply` |
| §5.5 Retrait : QR du bon assuré ou code aléatoire | `pharmacy.service › handOverRetrait` |
| §5.6 Offres de 90 s, exclusivité, wallet, retraits idempotents | `courier.service`, `jobs › expireOffers` |
| §5.7 Facture automatique, décisions, bordereau, score | `services/claims.js`, `insurer.service`, `domain/insurer-score.js` |
| §5.8 Fraude | `domain/fraud.js`, recalculée à chaque création ou décision de réclamation |
| §5.9 Établissements, commissions, remboursements | `domain/permissions.js`, `governance.service`, `ops.service` |

### Décisions prises sur les points ouverts (§11)

| # | Décision appliquée | Où la changer |
|---|---|---|
| 1 | Frais de livraison de 15 000 GNF (patient, jamais remboursés), gain coursier de 10 000 GNF | `.env` |
| 2 | Le plafond est **réservé à l'émission** (bon) ou **à l'acceptation du devis** (commande), puis **libéré** à l'annulation, l'échec ou l'expiration. Une décision assureur partielle ou un rejet libère la part non payée | `services/order-core.js`, `clinic.service`, `insurer.service` |
| 3 | Vérification des droits dans le portail assureur (pas d'API temps réel) | — |
| 4 | Signature HMAC par assuré (`qrKey`) + nonce à usage unique, gardé 10 min | `QR_SIGNATURE_REQUIRED`, `QR_REPLAY_PROTECTION` |
| 5 | Durée de conservation des images et des scans : non tranchée, rien n'est purgé (seuls les OTP, sessions, clés d'idempotence et nonces le sont) | `jobs › purge` |
| 6 | Pas de portail RH entreprise : les entreprises sont des données du portail assureur | — |
| 7 | Hébergement : voir §9 | — |

Autres choix d'implémentation :
- Une commande assurée exige une pharmacie **du réseau** de l'assureur (`out_of_network` sinon). Sans bénéficiaire, la commande n'est pas prise en charge.
- Un patient ne peut pas annuler une commande **déjà payée** (il passe par le support). L'exploitation le peut (superviseur obligatoire).
- Les commandes refusées, annulées, expirées ou retournées après paiement créent automatiquement un `Refund` système à traiter.
- Un bon de soins devient réclamation quand il est marqué **utilisé** (soins réalisés).
- Une réclamation ne peut être **validée** que si une preuve existe, et n'entre dans un bordereau que si elle a une preuve.

---

## 7. Tâches de fond (§10)

`src/jobs/scheduler.js`, démarré par `server.js` si `JOBS_ENABLED=true`. Les tâches reposent sur des verrous et des mises à jour conditionnelles : plusieurs instances peuvent tourner sans double traitement.

| Tâche | Fréquence | Effet |
|---|---|---|
| `expire-offers` | 30 s | Offres de plus de 90 s → `expiree` ; nouvelle offre si la commande attend toujours un coursier |
| `expire-orders` | 1 min | Devis expirés et commandes sans réponse de la pharmacie (120 min) → `EXPIREE` (libère le plafond) |
| `timeout-payments` | 1 min | Mobile Money non confirmé en 15 min → `ECHEC_PAIEMENT` |
| `expire-rights` | 15 min | Assurés `verifie` dont `validUntil` est dépassé → `expire` |
| `purge` | 1 h | OTP, clés d'idempotence (7 j), nonces QR (10 min), sessions mortes |

La fraude est recalculée de façon événementielle (création ou décision de réclamation). Le score des assureurs est calculé à la demande.

---

## 8. Intégrations externes (§9)

| Intégration | État | Point d'extension |
|---|---|---|
| SMS | **Nimba SMS** branché : `POST /v1/messages` `{ to: ["224XXXXXXXXX"], message, sender_name }`, `Authorization: Basic <clé>`. Message ASCII/GSM-7 (1 SMS facturé). En cas d'échec : code supprimé, réponse `503 sms_unavailable` | `src/integrations/sms.js` |
| Mobile Money | Simulateur + webhook signé ; route de simulation en dev | `src/integrations/mobile-money.js` (`MobileMoneyProvider`) |
| Lecture IA carte / ordonnance | Côté app ; le serveur stocke les champs extraits et la confiance par champ | `Enrolment.confidence` |
| Téléphonie masquée | Numéro proxy unique configurable | `PROXY_PHONE_NUMBER` |
| Notifications push | Non implémentées (à brancher sur les transitions dans `transitionOrder`) | `services/order-core.js` |

**Webhook Mobile Money** : `POST /v1/payments/webhooks/mobile-money`, en-tête `X-Signature: <hex HMAC-SHA256(corps brut, PAYMENT_WEBHOOK_SECRET)>`, corps `{ reference, status: SUCCESS|FAILED, providerRef?, reason? }`.

---

## 9. Mise en production : checklist

1. `NODE_ENV=production`, secrets uniques et forts, `OTP_DEMO_ENABLED=false`, `SMS_PROVIDER=http`, `CORS_ORIGINS` renseigné, `DOCS_ENABLED=false` (ou docs protégées).
2. Utilisateur MySQL **dédié** avec droits limités à la base `doctoli` (pas `root`), connexion TLS, port 3306 fermé à Internet.
3. **API et base dans le même réseau** : la latence vers la base distante actuelle est d'environ 175 ms par aller-retour, et une requête métier en fait 10 à 25.
4. Reverse proxy TLS (nginx, Caddy) avec `TRUST_PROXY=true`.
5. `npm ci && npm run db:deploy && npm start`, sous un superviseur (systemd, pm2, conteneur) avec `/health` (vivacité) et `/ready` (base joignable).
6. Plusieurs instances possibles. Le rate-limit est en mémoire par instance : pour une limite globale, brancher Redis (`@fastify/rate-limit` le permet).
7. Sauvegardes MySQL chiffrées et sauvegarde de `FILE_ENCRYPTION_KEY` (sans elle, les images sont illisibles).
8. Passer `QR_SIGNATURE_REQUIRED=true` quand les apps patient signent leur QR.
9. Changer le mot de passe MySQL actuel, qui a circulé en clair dans le dossier `contexts/`.

---

## 10. Tests

- `test/unit/domain.test.js` : valeurs limites du cahier (arrondis bps, plafond, 30 jours, 120 s et 60 s du QR, 100 m, 30 s, 500 m, 7 jours, plafond de 500 000 GNF de l'agent, 2 500 bps, dernier propriétaire…).
- `test/e2e/flows.test.js` : parcours complets sur la base seedée. Commande assurée avec accord préalable, paiement par webhook, offre exclusive, géorepérage, scans idempotents, réception, wallet, réclamation, bordereau, retrait au comptoir, bon de soins avec rejeu refusé, enrôlement et vérification, cloisonnement entre assureurs, règles d'exploitation et de gouvernance.

---

## 11. Limites connues et suites

- `npm audit` signale 4 vulnérabilités « high » dans le **CLI** Prisma 6 (`@prisma/config` → `effect`, `deepmerge-ts`), un outil de dev et de migration absent du chemin des requêtes HTTP. Le correctif impose Prisma 7 (migration cassante), à planifier.
- Notifications push, vraie téléphonie masquée, connecteurs Orange Money et MTN MoMo réels : interfaces prêtes, implémentations à fournir. (L'envoi des SMS, lui, est branché sur Nimba.)
- Le rate-limit est par instance (voir §9.6).
- La politique de conservation des images reste à décider (§11.5 du cahier).
- Le cahier recommande de consommer `@doctoli/domain` publié en package. Ce dépôt réimplémente les règles dans `src/domain` (mêmes noms de fonctions), en attendant la publication du package : il suffira alors de remplacer les imports.
