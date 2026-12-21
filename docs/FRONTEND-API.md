# DÔCTÔLI — Guide d'intégration de l'API pour le frontend

Ce document explique comment brancher les sept applications sur le vrai backend à la place des mocks.
Il complète la référence interactive (Swagger, `/docs`) et la collection Postman (`collection/doctoli.postman_collection.json`).

---

## 1. Démarrer en 5 minutes

| Élément | Valeur |
|---|---|
| URL locale | `http://localhost:3000` |
| Préfixe de l'API | `/v1` |
| Référence interactive | `http://localhost:3000/docs` (Swagger UI) — JSON brut : `/docs/json` |
| Collection | `collection/doctoli.postman_collection.json` (Postman, Bruno ou Insomnia) |
| OTP en démo | `000000` (désactivé en production). Les vrais SMS partent par Nimba ; en dev, seulement vers les numéros de `SMS_DEV_ALLOWLIST` |

Variables d'environnement côté apps, comme prévu au §13 du cahier :

| Apps | Variable |
|---|---|
| Expo : patient, pharmacy, courier | `EXPO_PUBLIC_API_URL=http://<ip-du-poste>:3000` |
| Next : clinic, ops, governance, insurer | `NEXT_PUBLIC_API_URL=http://localhost:3000` |

Si la variable est absente, l'app garde son mock.

> Sur un téléphone ou un émulateur Android, `localhost` désigne l'appareil lui-même. Utilisez l'IP du poste (par exemple `http://192.168.1.20:3000`) ou `10.0.2.2` pour l'émulateur Android.

### Comptes de démonstration (après `npm run db:seed`)

| App (`app`) | Téléphone | Rôle | Rattachement |
|---|---|---|---|
| `patient` | `620000001` | patient assuré (Mariama Camara, 3 bénéficiaires) | Mutuelle Démo Conakry |
| `patient` | `620000002` | patient non assuré (Thierno Sow) | — |
| `pharmacy` | `621000001` | `pharmacien` | Pharmacie du Port (`pha-kaloum`) |
| `pharmacy` | `621000002` | `pharmacien` | Pharmacie de Dixinn (`pha-dixinn`) |
| `pharmacy` | `621000003` | `pharmacien` | Pharmacie de Matoto (`pha-matoto`, hors réseau Mutuelle Démo) |
| `courier` | `622000001` / `622000002` | `coursier` | badges `C1000001` / `C1000002` |
| `clinic` | `623000001` | `medecin` | Clinique Démo de Dixinn (`cli-demo`) |
| `clinic` | `623000002` | `accueil` | Clinique Démo de Dixinn |
| `clinic` | `623000003` | `medecin` | Hôpital Démo de Conakry (`hop-demo`) |
| `ops` | `624000001` / `624000002` | `AGENT` / `SUPERVISEUR` | — |
| `governance` | `625000001` / `625000002` / `625000003` | `owner` / `administrator` / `reader` | — |
| `insurer` | `626000001` | `agent_sinistres` (Ansoumane Djiguinee) | Mutuelle Démo Conakry (`ins-demo`) |
| `insurer` | `626000002` | `admin_assureur` (Jean Claude Kolie) | Mutuelle Démo Conakry |
| `insurer` | `626000003` | `agent_sinistres` | Assurances Kaloum Démo (`ins-kaloum`) |

Un numéro de patient inconnu crée un compte au premier OTP. Un numéro inconnu dans une app du personnel est refusé (§2.2).

---

## 2. Conventions

- **JSON partout**, en UTF-8. Envoyez `Content-Type: application/json` quand il y a un corps. Un `POST` d'action sans corps est accepté, même avec cet en-tête.
- **Dates** en ISO-8601 UTC (`2026-11-26T10:42:33.491Z`). Conakry est en UTC+0, sans heure d'été.
- **Montants** en GNF **entiers** (`41600`, jamais `41600.0`). Les taux sont en points de base (`8000` = 80 %).
- **Identifiants publics** : commandes `DOC-482913`, factures `FAC-<orderId>` ou `FAC-<voucherId>`, bons `BON-…`, bordereaux `BRD-…`, paiements `PAY-…`.
- **Identité** : elle vient **toujours** du jeton. Les champs comme `scannedByCourierId` ou `patientId` dans un corps sont ignorés ou refusés par la validation.
- **Champs absents** : un champ interdit à un rôle n'est **pas** renvoyé du tout, pas même à `null`. Par exemple, la vue pharmacien n'a jamais `deliveryAddress`. Ne testez pas `=== null`, testez la présence de la clé.
- **Heure serveur** : expiration des QR, devis, offres et jetons de réception. N'envoyez jamais d'`expiresAt` : le serveur l'ignore.

### 2.1 Erreurs

Toute erreur renvoie un statut 4xx ou 5xx et ce corps :

```json
{ "code": "rights_not_verified", "message": "Droits non vérifiés : prise en charge impossible." }
```

- `message` est en français et **peut être affiché tel quel**.
- Branchez votre logique sur `code`, qui est stable.
- `details` est présent pour les erreurs de validation (`[{ path, message }]`) et pour certaines erreurs métier (par exemple `details.missing` sur `documents_missing`).

| HTTP | `code` | Message (extrait) | Quand |
|---|---|---|---|
| 400 | `validation_error` | Requête invalide. Vérifiez les champs saisis. | Corps, paramètres ou query invalides |
| 400 | `invalid_phone` | Numéro invalide : 9 chiffres commençant par 6. | |
| 400 | `invalid_json` | Corps JSON invalide. | |
| 400 | `idempotency_key_required` | En-tête Idempotency-Key obligatoire… | Voir §2.2 |
| 400 | `wrong_order_code` | Ce code ne correspond pas à cette commande. / … à cette course. | Code comptoir, QR d'un autre assuré, badge d'un autre coursier |
| 400 | `amount_exceeds_claim` | Le montant validé ne peut pas dépasser le montant réclamé. | |
| 400 | `rejection_code_required` | Un motif de rejet est obligatoire. | |
| 400 | `reason_required` / `authorisation_number_required` | | Refus sans motif, accord sans numéro |
| 400 | `qr_malformed` / `qr_expired` / `qr_bad_signature` / `qr_replayed` | messages de `memberQrRejectionMessage` | QR assuré |
| 401 | `unauthenticated` | Session absente ou invalide. Reconnectez-vous. | Jeton absent, invalide ou révoqué |
| 401 | `session_expired` | Session expirée. Reconnectez-vous. | Jeton expiré **ou** inactivité (§3) |
| 401 | `wrong_otp` / `otp_expired` | Code incorrect. / Code expiré… | |
| 403 | `forbidden` | Vous n'avez pas accès à cette ressource. | Mauvaise app ou mauvais rôle |
| 403 | `consent_required` | Votre consentement est requis avant de continuer. | Patient sans consentement |
| 403 | `rights_not_verified` | Droits non vérifiés : prise en charge impossible. | |
| 403 | `out_of_network` | Cet établissement n'est pas dans le réseau de <assureur>. | |
| 403 | `admin_only` | Réservé à l'administrateur assureur. | |
| 403 | `supervisor_only` | Remboursement supérieur à 500 000 GNF : validation du superviseur requise. | |
| 404 | `not_found` / `unknown_account` / `unknown_beneficiary` | … introuvable. / Ce numéro n'est pas enregistré comme coursier. | Ressource absente **ou** d'un autre périmètre |
| 409 | `invalid_transition` | Cette action n'est pas possible dans l'état actuel de la commande. | Machine à états |
| 409 | `offer_unavailable` | Cette course n'est plus disponible. | Offre déjà prise ou expirée |
| 409 | `nothing_to_settle` / `nothing_to_withdraw` | Aucune réclamation validée à régler. / Aucun gain à retirer. | |
| 409 | `concurrent_update` / `idempotency_in_progress` | | Réessayez |
| 422 | `idempotency_key_reused` | Cette clé Idempotency-Key a déjà servi pour une autre requête. | |
| 422 | erreurs métier | `awaiting_authorisation`, `quote_expired`, `payment_pending`, `prescription_expired`, `prescription_required`, `out_of_stock`, `pharmacy_closed`, `wrong_handover`, `documents_missing`, `last_owner`, … | |
| 413 / 415 | `payload_too_large` / `unsupported_media_type` | | |
| 503 | `sms_unavailable` | Envoi du SMS impossible pour le moment. Réessayez dans un instant. | Fournisseur SMS indisponible : proposez « Renvoyer le code » immédiatement |
| 429 | `too_many_requests` / `otp_locked` | Trop de requêtes… / Patientez 42 s… | En-tête `Retry-After` |
| 500 | `internal_error` | Une erreur interne est survenue. Réessayez plus tard. | Donnez le `X-Request-Id` au support |

Chaque réponse porte un en-tête `X-Request-Id`. Joignez-le à tout signalement de bug.

### 2.2 Idempotence

Ces opérations exigent l'en-tête `Idempotency-Key` (8 à 128 caractères ; un **UUID** est recommandé) :

`POST /patient/orders`, `POST /patient/orders/direct`, `POST /patient/orders/:id/approve-quote`, `POST /pharmacy/orders/:id/handover/courier`, `POST /pharmacy/orders/:id/handover/retrait`, `POST /courier/scans`, `POST /courier/scans/sync`, `POST /courier/payouts`, `POST /clinic/vouchers`, `POST /insurer/claims/:id/decision`, `POST /insurer/batches`, `POST /ops/orders/:id/refund`.

Règles :
- **Générez la clé une fois par intention utilisateur** (au tap sur « Payer »), pas à chaque tentative réseau. Gardez-la tant que l'opération n'a pas réussi.
- Même clé et même corps : le serveur renvoie la **première réponse réussie**, avec l'en-tête `Idempotent-Replayed: true`. Un double tap ne paie donc jamais deux fois.
- Même clé et autre corps : `422 idempotency_key_reused`.
- En cas d'erreur 4xx ou 5xx, la clé est libérée : corrigez puis réessayez avec la même clé.

---

## 3. Authentification et sessions

Connexion par SMS OTP, sans mot de passe. Un compte correspond à une app et un rôle.

```
POST /v1/auth/otp/request   { "phone": "620000001", "app": "patient" }
→ 200 { "sent": true, "to": "+224 620 •• •• 01", "expiresInSec": 300, "retryAfterSec": 60 }

POST /v1/auth/otp/verify    { "phone": "620000001", "app": "patient", "code": "000000" }
→ 200 {
    "tokenType": "Bearer",
    "accessToken": "<JWT, 15 min>",
    "expiresIn": 900,
    "refreshToken": "<opaque, 30 jours, rotatif>",
    "session": {
      "accountId": "...", "app": "patient", "role": "patient",
      "phone": "+224 620 •• •• 01", "fullName": "Mariama Camara",
      "establishmentId": null, "insurerId": null, "patientId": "pat-demo1", "courierId": null,
      "idleTimeoutSec": null,
      "needsConsent": false, "needsProfile": false, "insurance": "verifie"   // patient uniquement
    }
  }
```

- `phone` accepte `620000001`, `+224 620 00 00 01` ou `00224620000001`.
- Appels authentifiés : en-tête `Authorization: Bearer <accessToken>`.
- **`restoreSession`** : au lancement, `POST /v1/auth/refresh { refreshToken }` rend une nouvelle paire **sans OTP**. **Remplacez toujours le refresh token stocké par le nouveau** : l'ancien devient invalide, et le rejouer révoque la session (protection contre le vol).
- Sur `401 session_expired` avec un refresh token en stock : appelez `/auth/refresh` une fois. S'il échoue, renvoyez vers l'écran OTP.
- **Inactivité** (gérée aussi côté serveur) : clinic, ops, governance et insurer 15 min ; pharmacy 60 min ; patient et courier sans limite. `session.idleTimeoutSec` donne la valeur.
- `POST /v1/auth/logout` (`signOut`) révoque la session côté serveur. `GET /v1/auth/me` renvoie le profil courant.
- **Stockez les jetons** dans `expo-secure-store` (Expo) et en mémoire avec un refresh au chargement (Next). Jamais dans `localStorage` si vous pouvez l'éviter.
- Les deux appels OTP sont limités (`requestOtp` : 5/min par IP et 1 code par minute par numéro ; `verifyOtp` : 5 essais par code).

**Patient** : avant tout autre appel du dossier patient, enregistrez le consentement (`POST /v1/patient/consent { "textVersion": "v1.0" }`). Sinon : `403 consent_required`.

---

## 4. Correspondance contrat → endpoints

Les noms de méthode sont ceux de `packages/domain/src/contract.ts` et des interfaces locales listées au §6 du cahier. Tous les chemins commencent par `/v1`.

### 4.1 `PatientAuthApi` / `CounterAuthApi` / `CourierAuthApi`

| Méthode | Endpoint |
|---|---|
| requestOtp | `POST /auth/otp/request` (`app` : `patient`, `pharmacy`, `courier`…) |
| verifyOtp | `POST /auth/otp/verify` |
| restoreSession | `POST /auth/refresh` |
| signOut | `POST /auth/logout` |
| recordConsent | `POST /patient/consent` |
| completeProfile | `PUT /patient/profile` `{ firstName, lastName, birthDate?, commune? }` |
| attachInsurance / submitEnrolment | `POST /patient/enrolment` (voir §5.1) |
| skipInsurance | `POST /patient/insurance/skip` |
| deleteAccount | `DELETE /patient/account` → `{ deleted: true }`. Définitif, sans consentement préalable requis. `409 orders_in_progress` si une commande est en cours |

### 4.2 `PatientApi` et interfaces locales du patient

| Méthode | Endpoint |
|---|---|
| checkEligibility | `GET /patient/eligibility` |
| getMember | `GET /patient/member` |
| QR rotatif | `GET /patient/member/qr-key` (signature locale) ou `POST /patient/member/qr { beneficiaryId }` |
| listNearbyPharmacies (stock par pharmacie) | `GET /patient/pharmacies/nearby?lat=&lng=&radiusKm=10&items=med-a,med-b` |
| stock d'une pharmacie | `GET /patient/pharmacies/:id/stock` |
| listClinics | `GET /patient/clinics` |
| liste réseau (carte) | `GET /network/establishments?kind=&commune=&lat=&lng=` (`inNetwork` selon l'assureur du patient) |
| formulaire par assureur | `GET /patient/formulary` |
| listCatalogue | `GET /catalogue?query=&dispensingClass=libre` |
| contrôles d'ordonnance | `POST /patient/prescriptions/check` |
| e-ordonnances reçues | `GET /patient/prescriptions` |
| submitOrder | `POST /patient/orders` **[Idempotency-Key]** |
| submitDirectOrder | `POST /patient/orders/direct` **[Idempotency-Key]** |
| listOrders / getOrder | `GET /patient/orders?status=` / `GET /patient/orders/:id` |
| refuseLine | `POST /patient/orders/:id/lines/:lineId/refuse` |
| approveQuote | `POST /patient/orders/:id/approve-quote` **[Idempotency-Key]** |
| getPaymentStatus | `GET /patient/orders/:id/payment` |
| cancelOrder | `POST /patient/orders/:id/cancel` |
| QR de réception | `GET /patient/orders/:id/reception-token` · `POST …/reception-token/rotate` |
| code de retrait par commande | `GET /patient/orders/:id/retrait-code` |
| listVouchers / getVoucher | `GET /patient/vouchers` / `GET /patient/vouchers/:id` |
| requestConsultation | `POST /patient/consultations` |
| listConsultations / getConsultation | `GET /patient/consultations` / `GET /patient/consultations/:id` |

### 4.3 `PharmacistApi` et `CounterApi`

| Méthode | Endpoint |
|---|---|
| listQueue | `GET /pharmacy/queue?status=` (par défaut : commandes actives) |
| getOrder | `GET /pharmacy/orders/:id` |
| recordPrescriptionView | `POST /pharmacy/orders/:id/prescription-view` |
| image de l'ordonnance | `GET /pharmacy/orders/:id/prescription-image` (binaire, `Content-Type` image) |
| saveQuoteLines | `PUT /pharmacy/orders/:id/quote` `{ lines: [{ catalogueItemId?, name, quantity, unitPrice }] }` |
| sendQuote | `POST /pharmacy/orders/:id/quote/send` |
| confirmDirectOrder | `POST /pharmacy/orders/:id/confirm` |
| rejectOrder | `POST /pharmacy/orders/:id/reject { reason }` |
| requestAttestation | `POST /pharmacy/orders/:id/attestation { clinicId }` |
| markPrepared | `POST /pharmacy/orders/:id/prepared` |
| handOverToCourier | `POST /pharmacy/orders/:id/handover/courier { badge }` **[Idempotency-Key]** — `badge` = QR `doctoli:courier:<id>` ou code saisi `C1000001` |
| handOverRetrait | `POST /pharmacy/orders/:id/handover/retrait` **[Idempotency-Key]** — `{ method: "qr", qr }` ou `{ method: "otp", code }` |
| listInvoices | `GET /pharmacy/invoices` |
| listCatalogue | `GET /pharmacy/catalogue` |
| setStock / setPrice | `PUT /pharmacy/catalogue/:itemId/stock { inStock }` / `PUT …/price { unitPrice }` |
| setQuantity | `PUT /pharmacy/catalogue/:itemId/quantity { quantity }` — 0 = rupture ; `quantity: null` dans le catalogue = stock non compté. Baisse à `prepared`, revient si la commande préparée est annulée |
| listProposals / proposeMedicine | `GET` / `POST /pharmacy/medicine-proposals { name, form, dispensingClass, unitPrice, quantity }` |
| getCounterStatus / setCounterStatus | `GET` / `PUT /pharmacy/counter-status { status: ouverte \| en_garde \| fermee, onDutyUntil? }` |
| fiabilité des assureurs | `GET /pharmacy/insurers/scores` |

### 4.4 `CourierApi` et `CourierMissionsApi`

| Méthode | Endpoint |
|---|---|
| goOnline / goOffline | `POST /courier/online { location? }` / `POST /courier/offline` |
| listOffers | `GET /courier/offers` (liste vide si hors ligne) |
| acceptOffer / declineOffer | `POST /courier/offers/:id/accept` / `…/decline` |
| listMissions / getMission | `GET /courier/missions` / `GET /courier/missions/:orderId` |
| listCompletedToday | `GET /courier/missions/completed-today` |
| submitScan | `POST /courier/scans` **[Idempotency-Key]** |
| syncQueuedScans | `POST /courier/scans/sync { scans: [...] }` **[Idempotency-Key]** |
| reportArrival | `POST /courier/missions/:orderId/arrival { location }` |
| reportFailedDelivery | `POST /courier/missions/:orderId/failed { reason, location?, note? }` |
| getWalletBalance | `GET /courier/wallet` |
| requestPayout | `POST /courier/payouts` **[Idempotency-Key]** |
| badge | `GET /courier/badge` → `{ badgeCode, qr: "doctoli:courier:<id>" }` |

### 4.5 Clinique (`apps/clinic`)

Les rôles `medecin` et `accueil` ont accès au QR, aux actes et aux bons. Seul `medecin` a accès aux téléconsultations, e-ordonnances et attestations (`accueil` reçoit `403`).

| Fonction | Endpoint |
|---|---|
| vérifier le QR (droits, réseau) | `POST /clinic/front-desk/verify-qr { qr }` |
| tarifs des actes | `GET /clinic/acts` · `PUT /clinic/acts { act, label, tariff }` (médecin) |
| issueCareVoucher | `POST /clinic/vouchers { qr, act }` **[Idempotency-Key]** |
| bons émis / utilisé / annulé | `GET /clinic/vouchers?date=&status=` · `POST /clinic/vouchers/:id/use` · `POST …/cancel` |
| triage / réponse | `GET /clinic/consultations` · `GET …/:id` · `POST …/:id/triage` · `POST …/:id/reply { message, prescription?, close? }` |
| e-ordonnance | `POST /clinic/prescriptions { qr \| consultationId, lines, voucherId? }` |
| attestations | `GET /clinic/attestations` · `POST /clinic/attestations/:id/decision { approved }` |

### 4.6 `InsurerApi` et portail assureur (§6.1)

Tout est borné à l'assureur du jeton. Un enregistrement d'un autre assureur renvoie `404`, même en lecture.

| Fonction | Endpoint | Rôle |
|---|---|---|
| tableau de bord | `GET /insurer/dashboard?month=YYYY-MM` | AG, AD |
| assurés | `GET /insurer/members?query=&status=&limit=&offset=` → `{ total, items }` | AG, AD |
| fiche assuré | `GET /insurer/members/:id` | AG, AD |
| file d'enrôlement | `GET /insurer/enrolments?status=en_attente` | AG, AD |
| image de carte | `GET /insurer/enrolments/:id/card/front` (ou `back`) | AG, AD |
| verifyEnrolment | `POST /insurer/enrolments/:memberId/decision { approved, reason? }` | AG, AD |
| entreprises | `GET /insurer/companies` | AG, AD |
| réseau | `GET /insurer/network` · `PUT /insurer/network/:establishmentId { inNetwork }` | lecture AG, AD ; écriture **AD** |
| listPendingAuthorisations | `GET /insurer/authorisations` | AG, AD |
| decideAuthorisation | `POST /insurer/authorisations/:orderId/:lineId { approved, authorisationNumber?, reason? }` | AG, AD |
| listClaims | `GET /insurer/claims?status=&source=pharmacie\|etablissement&establishmentId=` | AG, AD |
| motifs de rejet | `GET /insurer/claims/rejection-codes` | AG, AD |
| détail / image | `GET /insurer/claims/:id` · `GET /insurer/claims/:id/prescription-image` | AG, AD |
| decideClaim | `POST /insurer/claims/:id/decision { approved, amount?, rejectionCode? }` **[Idempotency-Key]** | AG, AD |
| alertes fraude | `GET /insurer/alerts?kind=&includeReviewed=` · `POST /insurer/alerts/:id/review` | AG, AD |
| generateReimbursementBatch | `GET /insurer/batches` · `POST /insurer/batches { pharmacyId \| establishmentId }` **[Idempotency-Key]** | **AD** |

### 4.7 Exploitation (`apps/ops`)

`GET /ops/orders?status=&query=&pharmacyId=` · `GET /ops/orders/:id` · `POST /ops/orders/:id/relaunch-pharmacy` · `POST …/reassign-pharmacy { pharmacyId }` · `POST …/assign-courier { courierId }` · `POST …/relaunch-delivery` · `POST …/return { reason }` · `POST …/refund { amount, reason }` **[Idempotency-Key]** · `POST …/cancel { reason }` · `GET /ops/deliveries` · `GET /ops/couriers` · `GET`/`POST /ops/incidents` · `POST /ops/incidents/:id/resolve` · `GET /ops/refunds`.

Un agent rembourse jusqu'à 500 000 GNF inclus. Au-delà, ou pour annuler une commande payée, il faut un `SUPERVISEUR`.

### 4.8 Gouvernance (`apps/governance`)

`GET /governance/dashboard?period=` · `GET`/`POST /governance/establishments` · `GET …/:id` · `POST …/:id/documents { type, file? }` · `POST …/:id/documents/:docId/decision { approved }` · `POST …/:id/status { status, reason? }` · `PUT …/:id/commission { commissionBps }` · `GET`/`POST /governance/accounts` · `PATCH /governance/accounts/:id { role?, active?, fullName? }` · `GET /governance/settlements?period=` · `POST /governance/settlements/run { period }` · `POST /governance/settlements/:id/paid` · `GET /governance/medicine-proposals?status=` · `POST /governance/medicine-proposals/:id/decision { approved: true, name, form, dispensingClass }` ou `{ approved: false, reason }` · `GET /governance/audit?subjectType=&subjectId=&actorId=&action=&from=&to=`.

Le rôle `reader` est en lecture seule (`403` sur toute écriture). Un `administrator` ne peut pas nommer un `owner` ni changer la commission, et le dernier `owner` ne peut pas être retiré.

---

## 5. Parcours pas à pas

### 5.1 Enrôlement (patient → assureur)

1. `GET /insurers` (public) pour proposer la liste.
2. `POST /patient/enrolment` :
   ```json
   {
     "source": "photo",
     "insurerId": "ins-demo",
     "policyNumber": "POL-2026-0001",
     "memberNumber": "ADH-000123",
     "holderName": "Mariama Camara",
     "validUntil": "2027-06-30",
     "cardFront": "data:image/jpeg;base64,/9j/4AAQ...",
     "cardBack": "data:image/jpeg;base64,/9j/4AAQ...",
     "confidence": { "memberNumber": "haute", "holderName": "basse" },
     "beneficiaries": [{ "fullName": "Fatoumata Camara", "relation": "enfant" }]
   }
   ```
   Images en data-URL JPEG, PNG ou WebP, 5 Mo maximum chacune, chiffrées au repos. Réponse : la carte avec `status: "en_attente"`.
3. L'assureur décide dans `POST /insurer/enrolments/:memberId/decision`. Le badge passe à `verifie` ou `refuse` dans `GET /patient/member`.

### 5.2 QR assuré rotatif (§5.3)

Format : `doctoli:member:<memberId>:<beneficiaryId>:<issuedAt ms>:<nonce>[:<signature>]`.

- **Option A, recommandée** : `GET /patient/member/qr-key` → `{ qrKey, reissueEveryMs: 60000 }`. Toutes les 60 s, l'app construit la charge utile puis ajoute `:<signature>`, où la signature correspond aux 22 premiers caractères base64url de `HMAC-SHA256(qrKey, payload)`.
- **Option B** : `POST /patient/member/qr { beneficiaryId }` toutes les 60 s ; le serveur renvoie le QR signé.
- Le serveur accepte un QR âgé de 0 à 120 s (jusqu'à 60 s d'avance tolérée). **Un QR ne sert qu'une fois** pour émettre un bon ou remettre une commande (`qr_replayed` sinon) : rafraîchissez après usage.
- Tant que `QR_SIGNATURE_REQUIRED=false`, les QR non signés du mock restent acceptés. Passez en signé avant la production.

### 5.3 Ordonnance assurée livrée (le parcours complet)

```
PATIENT  POST /patient/orders ................................. EN_ATTENTE
PHARMA   PUT  /pharmacy/orders/:id/quote  →  POST …/quote/send
           └─ ligne avec accord préalable ? ....................... EN_ATTENTE_ACCORD
ASSUREUR POST /insurer/authorisations/:orderId/:lineId .......... EN_ATTENTE
PATIENT  (optionnel) POST …/lines/:lineId/refuse
PATIENT  POST /patient/orders/:id/approve-quote ................. paiement lancé
         └─ mobile_money : payment.status = en_attente → webhook opérateur → confirme
            (en dev : POST /payments/dev/:reference/simulate { "status": "SUCCESS" })
PHARMA   POST /pharmacy/orders/:id/prepared ..................... PREPARE (+ offre coursier 90 s)
COURSIER GET /courier/offers → POST /courier/offers/:id/accept
PHARMA   POST /pharmacy/orders/:id/handover/courier { badge }
COURSIER POST /courier/scans  (checkpoint=pickup, à ≤ 100 m) ....... EN_COURS_DE_LIVRAISON
         └─ GET /courier/missions/:id contient maintenant dropoff (adresse, prénom, proxyPhone)
PATIENT  GET /patient/orders/:id/reception-token  → affiche le QR (30 s, à rafraîchir)
COURSIER POST /courier/scans  (checkpoint=reception) ................ LIVRE
         └─ gain crédité au wallet, facture FAC-<orderId> créée chez l'assureur
```

Corps de `submitOrder` (ordonnance photo) :

```json
{
  "pharmacyId": "pha-kaloum",
  "fulfilment": "livraison",
  "paymentMethod": "mobile_money",
  "beneficiaryId": "ben-demo1",
  "deliveryAddress": { "label": "Villa 12, Corniche Nord", "commune": "Dixinn", "lat": 9.552, "lng": -13.676, "instructions": "Portail bleu", "recipientFirstName": "Mariama" },
  "prescription": {
    "source": "photo",
    "prescriberEstablishmentId": "cli-demo",
    "prescriberName": "Dr Kadiatou Sylla",
    "issuedAt": "2026-11-26T09:00:00Z",
    "lines": [{ "catalogueItemId": "med-amoxicilline", "name": "Amoxicilline 500 mg", "quantity": 2 }],
    "image": "data:image/jpeg;base64,..."
  }
}
```

- Pour une **e-ordonnance** reçue d'une clinique : `"prescription": { "prescriptionId": "rx-…" }`.
- `fulfilment` est **obligatoire**, sans valeur par défaut. `deliveryAddress` est obligatoire en `livraison` et ignoré en `retrait`.
- Sans `beneficiaryId`, la commande n'est pas prise en charge : le patient paie tout. Avec `beneficiaryId`, il faut des droits `verifie` et une pharmacie du réseau.
- `checks` dans la réponse liste les avertissements (`prescripteur_non_partenaire`, `doublon`). Une ordonnance de plus de 30 jours est refusée (`422 prescription_expired`).

Réponse type (vue patient, extrait) :

```json
{
  "id": "DOC-482913", "kind": "ORDONNANCE", "fulfilment": "livraison", "status": "EN_ATTENTE",
  "lines": [{ "id": "...", "name": "Amoxicilline 500 mg", "quantity": 2, "unitPrice": 26000, "amount": 52000,
              "covered": true, "coverageRateBps": 8000, "requiresPriorAuthorisation": false,
              "authorisationStatus": "non_requise", "refused": false, "insurerShare": 41600, "patientShare": 10400 }],
  "quote": { "status": "envoye", "expiresAt": "...", "deliveryFee": 15000, "totalAmount": 67000,
             "insurerShare": 41600, "patientShare": 25400, "awaitingAuthorisation": false },
  "paymentMethod": "mobile_money", "paymentStatus": "aucun",
  "deliveryAddress": { "...": "..." }, "hasCounterCode": false, "timeline": [{ "from": null, "to": "EN_ATTENTE", "at": "..." }]
}
```

`paymentStatus` vaut `aucun`, `en_attente`, `confirme`, `echoue`, `a_encaisser` (espèces, à encaisser à la remise) ou `encaisse`.

### 5.4 Scans du coursier (y compris hors ligne)

```json
POST /courier/scans
{
  "scanId": "1f0c3b9e-…",               // UUID créé à la capture : il sert d'identifiant idempotent
  "orderId": "DOC-482913",
  "checkpoint": "pickup",               // ou "reception"
  "payload": "doctoli:pickup:DOC-482913",   // ou "doctoli:reception:DOC-482913:123456"
  "scannedAt": "2026-11-26T10:00:00Z",  // heure de CAPTURE sur l'appareil
  "location": { "lat": 9.5094, "lng": -13.7122 },
  "offline": false
}
→ 200 { "scanId": "...", "accepted": true, "reason": null, "message": null, "capturedOffline": false, "varianceFlagged": false }
```

- Un scan refusé renvoie aussi **200**, avec `accepted: false` et `reason` + `message`. Valeurs de `reason` : `format_invalide`, `mauvaise_commande`, `mauvais_coursier`, `etat_invalide`, `hors_zone`, `code_incorrect`, `code_expire`, `horodatage_invalide`, `position_requise`.
- **Hors ligne** : mettez les scans en file avec leur `scannedAt` d'origine, puis `POST /courier/scans/sync { scans: [...] }`. Chaque scan est jugé à son heure de capture : un code valide au moment de la capture est accepté plus tard, avec `capturedOffline: true`. Renvoyer un scan déjà traité renvoie le même verdict.
- La position est obligatoire au retrait (rayon de 100 m). À la réception, un écart de plus de 500 m est signalé, pas bloqué.

### 5.5 Retrait en pharmacie

1. Le patient affiche son code comptoir (`GET /patient/orders/:id/retrait-code`) ou son QR assuré (commande assurée uniquement).
2. La pharmacie appelle `POST /pharmacy/orders/:id/handover/retrait`, avec `{ "method": "otp", "code": "123456" }` ou `{ "method": "qr", "qr": "doctoli:member:…" }`. La commande passe à `LIVRE` ; `handover` contient `{ kind, at, by }`.
3. La remise au coursier refuse les commandes en retrait, et inversement (`422 wrong_handover`).

### 5.6 Bon de soins (accueil de clinique)

1. `POST /clinic/front-desk/verify-qr { qr }` → droits, bénéficiaire, `inNetwork`, `remainingCeiling`.
2. `GET /clinic/acts` → choix de l'acte.
3. `POST /clinic/vouchers { qr, act }` → `{ id: "BON-…", tariff, insurerShare, patientShare }`. Le patient voit sa part **avant** les soins.
4. Soins réalisés : `POST /clinic/vouchers/:id/use`, qui crée la réclamation `FAC-BON-…`. Annulation : `POST …/cancel`, qui libère le plafond.

### 5.7 Assureur : réclamations et bordereau

1. `GET /insurer/claims?status=soumise` : chaque ligne porte ses badges `fraud[]`. Une alerte ne rejette **jamais** automatiquement.
2. `GET /insurer/claims/:id` : preuve (`proof.kind` : `scan`, `qr`, `otp` ou `bon_de_soins` ; heure, position, `capturedOffline`), `varianceWarning`, ordonnance, bon.
3. `POST /insurer/claims/:id/decision` avec `{ "approved": true, "amount": 30000 }` (`amount` facultatif, 30000 GNF ici, au plus le montant réclamé) ou `{ "approved": false, "rejectionCode": "hors_formulaire" }`.
4. Admin : `POST /insurer/batches { "pharmacyId": "pha-kaloum" }` → bordereau `BRD-…`. Les réclamations `validee` passent à `payee`.

---

## 6. Ce qui change par rapport aux mocks

| Sujet | Mock | Backend réel |
|---|---|---|
| Code de retrait | dérivé de l'id (`retraitCode(orderId)`) | **aléatoire**, stocké côté serveur : lisez-le via `GET /patient/orders/:id/retrait-code` |
| QR assuré | non signé, rejouable | signature HMAC possible et **nonce à usage unique** |
| Expiration (QR, jeton de réception, offres, devis) | horloge de l'appareil | horloge du serveur ; les `expiresAt` envoyés sont ignorés |
| `scannedByCourierId` | contrôlé par le mock | **ignoré** : le coursier vient du jeton |
| Paiement Mobile Money | instantané | asynchrone : interrogez `GET /patient/orders/:id/payment` toutes les 3 à 5 s pendant au plus 15 min (au-delà : `ECHEC_PAIEMENT`) |
| Erreurs | chaînes françaises | `{ code, message }` : affichez `message`, branchez-vous sur `code` |
| Listes paginées (assureur, ops, audit) | tableau | `{ total, items }` avec `limit` et `offset` |
| Images (carte, ordonnance) | URL locales | data-URL à l'envoi ; lecture par endpoint binaire authentifié (ajoutez l'en-tête `Authorization` dans `<Image source={{ uri, headers }}>`) |

---

## 7. Limites et sécurité côté client

- Limite globale : 300 requêtes par minute et par IP. OTP : 5 par minute. Remise au comptoir : 10 par minute. En cas de `429`, respectez `Retry-After`.
- Corps JSON : 1 Mo maximum (16 Mo sur les routes d'envoi d'images, 5 Mo par image).
- CORS : seules les origines listées dans `CORS_ORIGINS` sont acceptées pour les apps web. Les apps Expo n'envoient pas d'`Origin` et ne sont pas concernées.
- Jamais de secret dans une app. L'API est la seule source de vérité pour les montants, les droits et les états.

## 8. Contact et évolution

- Le contrat de référence des endpoints est l'OpenAPI (`/docs/json`, aussi exporté dans `docs/openapi.json`).
- Toute modification d'une vue (`dto.ts`) se fait d'abord côté contrat ; le backend suit (§13 du cahier).
