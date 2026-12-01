-- CreateTable
CREATE TABLE `Account` (
    `id` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(9) NOT NULL,
    `app` ENUM('patient', 'pharmacy', 'courier', 'clinic', 'ops', 'governance', 'insurer') NOT NULL,
    `role` ENUM('patient', 'pharmacien', 'coursier', 'medecin', 'accueil', 'AGENT', 'SUPERVISEUR', 'owner', 'administrator', 'reader', 'agent_sinistres', 'admin_assureur') NOT NULL,
    `fullName` VARCHAR(120) NULL,
    `establishmentId` VARCHAR(191) NULL,
    `insurerId` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Account_establishmentId_idx`(`establishmentId`),
    INDEX `Account_insurerId_idx`(`insurerId`),
    UNIQUE INDEX `Account_phone_app_key`(`phone`, `app`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OtpChallenge` (
    `id` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(9) NOT NULL,
    `app` ENUM('patient', 'pharmacy', 'courier', 'clinic', 'ops', 'governance', 'insurer') NOT NULL,
    `codeHash` VARCHAR(128) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `expiresAt` DATETIME(3) NOT NULL,
    `consumedAt` DATETIME(3) NULL,
    `ip` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OtpChallenge_phone_app_createdAt_idx`(`phone`, `app`, `createdAt`),
    INDEX `OtpChallenge_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Session` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `app` ENUM('patient', 'pharmacy', 'courier', 'clinic', 'ops', 'governance', 'insurer') NOT NULL,
    `refreshTokenHash` VARCHAR(128) NOT NULL,
    `previousTokenHash` VARCHAR(128) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `revokedReason` VARCHAR(64) NULL,
    `userAgent` VARCHAR(255) NULL,
    `ip` VARCHAR(64) NULL,

    UNIQUE INDEX `Session_refreshTokenHash_key`(`refreshTokenHash`),
    INDEX `Session_accountId_idx`(`accountId`),
    INDEX `Session_previousTokenHash_idx`(`previousTokenHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `IdempotencyKey` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(128) NOT NULL,
    `route` VARCHAR(191) NOT NULL,
    `requestHash` VARCHAR(64) NOT NULL,
    `statusCode` INTEGER NULL,
    `response` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `IdempotencyKey_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `IdempotencyKey_accountId_key_key`(`accountId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AuditEntry` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `actorRole` VARCHAR(32) NOT NULL,
    `actorApp` VARCHAR(16) NULL,
    `action` VARCHAR(64) NOT NULL,
    `subjectType` VARCHAR(32) NOT NULL,
    `subjectId` VARCHAR(64) NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `ip` VARCHAR(64) NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditEntry_subjectType_subjectId_idx`(`subjectType`, `subjectId`),
    INDEX `AuditEntry_actorId_idx`(`actorId`),
    INDEX `AuditEntry_at_idx`(`at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StoredFile` (
    `id` VARCHAR(191) NOT NULL,
    `purpose` VARCHAR(32) NOT NULL,
    `ownerAccountId` VARCHAR(191) NULL,
    `mime` VARCHAR(64) NOT NULL,
    `size` INTEGER NOT NULL,
    `iv` VARBINARY(12) NOT NULL,
    `tag` VARBINARY(16) NOT NULL,
    `data` LONGBLOB NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Insurer` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `defaultAnnualCeiling` BIGINT NOT NULL DEFAULT 5000000,
    `defaultCoverageRateBps` INTEGER NOT NULL DEFAULT 8000,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Company` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `insurerId` VARCHAR(191) NOT NULL,

    INDEX `Company_insurerId_idx`(`insurerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InsuredMember` (
    `id` VARCHAR(191) NOT NULL,
    `insurerId` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NULL,
    `policyNumber` VARCHAR(64) NOT NULL,
    `memberNumber` VARCHAR(64) NOT NULL,
    `holderName` VARCHAR(120) NOT NULL,
    `validUntil` DATETIME(3) NOT NULL,
    `status` ENUM('en_attente', 'verifie', 'refuse', 'expire') NOT NULL DEFAULT 'en_attente',
    `annualCeiling` BIGINT NOT NULL,
    `consumed` BIGINT NOT NULL DEFAULT 0,
    `qrKey` VARCHAR(64) NOT NULL,
    `patientId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `InsuredMember_patientId_key`(`patientId`),
    INDEX `InsuredMember_status_idx`(`status`),
    UNIQUE INDEX `InsuredMember_insurerId_memberNumber_key`(`insurerId`, `memberNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Beneficiary` (
    `id` VARCHAR(191) NOT NULL,
    `memberId` VARCHAR(191) NOT NULL,
    `fullName` VARCHAR(120) NOT NULL,
    `relation` ENUM('titulaire', 'conjoint', 'enfant') NOT NULL,
    `coverageRateBps` INTEGER NOT NULL,

    INDEX `Beneficiary_memberId_idx`(`memberId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Enrolment` (
    `id` VARCHAR(191) NOT NULL,
    `memberId` VARCHAR(191) NOT NULL,
    `source` ENUM('photo', 'manual') NOT NULL,
    `cardFrontFileId` VARCHAR(191) NULL,
    `cardBackFileId` VARCHAR(191) NULL,
    `extractedFields` JSON NOT NULL,
    `confidence` JSON NOT NULL,
    `decision` ENUM('verifie', 'refuse') NULL,
    `decidedById` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `reason` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Enrolment_memberId_idx`(`memberId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QrNonce` (
    `memberId` VARCHAR(191) NOT NULL,
    `nonce` VARCHAR(64) NOT NULL,
    `usedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `QrNonce_usedAt_idx`(`usedAt`),
    PRIMARY KEY (`memberId`, `nonce`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Patient` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `firstName` VARCHAR(80) NULL,
    `lastName` VARCHAR(80) NULL,
    `birthDate` DATETIME(3) NULL,
    `commune` VARCHAR(80) NULL,
    `insuranceSkipped` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Patient_accountId_key`(`accountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Consent` (
    `id` VARCHAR(191) NOT NULL,
    `patientId` VARCHAR(191) NOT NULL,
    `textVersion` VARCHAR(32) NOT NULL,
    `consentedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ip` VARCHAR(64) NULL,

    INDEX `Consent_patientId_idx`(`patientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Establishment` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('hopital', 'clinique', 'pharmacie') NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `commune` VARCHAR(80) NOT NULL,
    `address` VARCHAR(255) NOT NULL,
    `lat` DOUBLE NOT NULL,
    `lng` DOUBLE NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `specialties` JSON NOT NULL,
    `weeklyHours` JSON NOT NULL,
    `onDutyUntil` DATETIME(3) NULL,
    `status` ENUM('en_attente', 'actif', 'suspendu', 'refuse', 'resilie') NOT NULL DEFAULT 'en_attente',
    `commissionBps` INTEGER NOT NULL DEFAULT 1200,
    `counterStatus` ENUM('ouverte', 'en_garde', 'fermee') NOT NULL DEFAULT 'fermee',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Establishment_kind_status_idx`(`kind`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InsurerNetwork` (
    `insurerId` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `InsurerNetwork_establishmentId_idx`(`establishmentId`),
    PRIMARY KEY (`insurerId`, `establishmentId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EstablishmentDocument` (
    `id` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `type` VARCHAR(64) NOT NULL,
    `fileId` VARCHAR(191) NULL,
    `status` ENUM('soumis', 'verifie', 'rejete') NOT NULL DEFAULT 'soumis',
    `verifiedById` VARCHAR(191) NULL,
    `verifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `EstablishmentDocument_establishmentId_idx`(`establishmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ActTariff` (
    `id` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `act` VARCHAR(64) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `tariff` INTEGER NOT NULL,

    UNIQUE INDEX `ActTariff_establishmentId_act_key`(`establishmentId`, `act`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogueItem` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `form` VARCHAR(80) NULL,
    `dispensingClass` ENUM('libre', 'sur_ordonnance') NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PharmacyStock` (
    `pharmacyId` VARCHAR(191) NOT NULL,
    `catalogueItemId` VARCHAR(191) NOT NULL,
    `unitPrice` INTEGER NOT NULL,
    `inStock` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PharmacyStock_catalogueItemId_idx`(`catalogueItemId`),
    PRIMARY KEY (`pharmacyId`, `catalogueItemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FormularyEntry` (
    `insurerId` VARCHAR(191) NOT NULL,
    `catalogueItemId` VARCHAR(191) NOT NULL,
    `covered` BOOLEAN NOT NULL,
    `rateBps` INTEGER NULL,
    `requiresPriorAuthorisation` BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (`insurerId`, `catalogueItemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Prescription` (
    `id` VARCHAR(191) NOT NULL,
    `source` ENUM('photo', 'electronic') NOT NULL,
    `prescriberEstablishmentId` VARCHAR(191) NULL,
    `prescriberName` VARCHAR(120) NOT NULL,
    `issuedAt` DATETIME(3) NOT NULL,
    `lines` JSON NOT NULL,
    `fingerprint` VARCHAR(255) NOT NULL,
    `voucherId` VARCHAR(191) NULL,
    `patientId` VARCHAR(191) NULL,
    `beneficiaryId` VARCHAR(191) NULL,
    `imageFileId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Prescription_patientId_idx`(`patientId`),
    INDEX `Prescription_fingerprint_idx`(`fingerprint`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PrescriptionFingerprint` (
    `id` VARCHAR(191) NOT NULL,
    `fingerprint` VARCHAR(255) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `pharmacyId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `PrescriptionFingerprint_orderId_key`(`orderId`),
    INDEX `PrescriptionFingerprint_fingerprint_idx`(`fingerprint`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Order` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('ORDONNANCE', 'DIRECT') NOT NULL,
    `fulfilment` ENUM('retrait', 'livraison') NOT NULL,
    `status` ENUM('EN_ATTENTE', 'EN_ATTENTE_ACCORD', 'PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRE', 'LIVRAISON_ECHOUEE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT', 'RETOURNEE') NOT NULL DEFAULT 'EN_ATTENTE',
    `patientId` VARCHAR(191) NOT NULL,
    `memberId` VARCHAR(191) NULL,
    `beneficiaryId` VARCHAR(191) NULL,
    `pharmacyId` VARCHAR(191) NOT NULL,
    `prescriptionId` VARCHAR(191) NULL,
    `requestedItems` JSON NULL,
    `paymentMethod` ENUM('mobile_money', 'especes') NOT NULL,
    `deliveryAddress` JSON NULL,
    `courierId` VARCHAR(191) NULL,
    `quoteStatus` ENUM('aucun', 'brouillon', 'envoye', 'accepte') NOT NULL DEFAULT 'aucun',
    `quoteSentAt` DATETIME(3) NULL,
    `quoteExpiresAt` DATETIME(3) NULL,
    `quoteApprovedAt` DATETIME(3) NULL,
    `deliveryFee` INTEGER NOT NULL DEFAULT 0,
    `totalAmount` INTEGER NOT NULL DEFAULT 0,
    `insurerShare` INTEGER NOT NULL DEFAULT 0,
    `patientShare` INTEGER NOT NULL DEFAULT 0,
    `paymentStatus` ENUM('aucun', 'en_attente', 'confirme', 'echoue', 'a_encaisser', 'encaisse') NOT NULL DEFAULT 'aucun',
    `checks` JSON NULL,
    `retraitCode` VARCHAR(6) NULL,
    `handoverProof` JSON NULL,
    `pharmacistHandoverAt` DATETIME(3) NULL,
    `pharmacistHandoverBy` VARCHAR(191) NULL,
    `deliveryProof` JSON NULL,
    `rejectionReason` VARCHAR(255) NULL,
    `cancelReason` VARCHAR(255) NULL,
    `lastRelaunchAt` DATETIME(3) NULL,
    `preparedAt` DATETIME(3) NULL,
    `pickedUpAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Order_prescriptionId_key`(`prescriptionId`),
    INDEX `Order_pharmacyId_status_idx`(`pharmacyId`, `status`),
    INDEX `Order_patientId_createdAt_idx`(`patientId`, `createdAt`),
    INDEX `Order_courierId_status_idx`(`courierId`, `status`),
    INDEX `Order_status_updatedAt_idx`(`status`, `updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QuoteLine` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `catalogueItemId` VARCHAR(191) NULL,
    `name` VARCHAR(160) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPrice` INTEGER NOT NULL,
    `amount` INTEGER NOT NULL,
    `covered` BOOLEAN NOT NULL DEFAULT false,
    `coverageRateBps` INTEGER NOT NULL DEFAULT 0,
    `requiresPriorAuthorisation` BOOLEAN NOT NULL DEFAULT false,
    `authorisationStatus` ENUM('non_requise', 'en_attente', 'accordee', 'refusee') NOT NULL DEFAULT 'non_requise',
    `authorisationNumber` VARCHAR(64) NULL,
    `authorisationReason` VARCHAR(255) NULL,
    `authorisationDecidedBy` VARCHAR(191) NULL,
    `authorisationDecidedAt` DATETIME(3) NULL,
    `refused` BOOLEAN NOT NULL DEFAULT false,
    `insurerShare` INTEGER NOT NULL DEFAULT 0,
    `patientShare` INTEGER NOT NULL DEFAULT 0,

    INDEX `QuoteLine_orderId_idx`(`orderId`),
    INDEX `QuoteLine_authorisationStatus_idx`(`authorisationStatus`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderEvent` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `fromState` ENUM('EN_ATTENTE', 'EN_ATTENTE_ACCORD', 'PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRE', 'LIVRAISON_ECHOUEE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT', 'RETOURNEE') NULL,
    `toState` ENUM('EN_ATTENTE', 'EN_ATTENTE_ACCORD', 'PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRE', 'LIVRAISON_ECHOUEE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT', 'RETOURNEE') NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `actorRole` VARCHAR(32) NULL,
    `note` VARCHAR(255) NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderEvent_orderId_at_idx`(`orderId`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ClinicAttestation` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `clinicId` VARCHAR(191) NOT NULL,
    `status` ENUM('demandee', 'accordee', 'refusee') NOT NULL DEFAULT 'demandee',
    `requestedById` VARCHAR(191) NOT NULL,
    `decidedById` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ClinicAttestation_clinicId_status_idx`(`clinicId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CheckpointScan` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `checkpoint` ENUM('pickup', 'reception') NOT NULL,
    `scannedAt` DATETIME(3) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `courierId` VARCHAR(191) NOT NULL,
    `lat` DOUBLE NULL,
    `lng` DOUBLE NULL,
    `capturedOffline` BOOLEAN NOT NULL DEFAULT false,
    `accepted` BOOLEAN NOT NULL,
    `rejection` VARCHAR(64) NULL,
    `varianceMetres` INTEGER NULL,
    `flagged` BOOLEAN NOT NULL DEFAULT false,

    INDEX `CheckpointScan_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ReceptionToken` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(6) NOT NULL,
    `issuedAt` DATETIME(3) NOT NULL,
    `rotatedAt` DATETIME(3) NULL,

    INDEX `ReceptionToken_orderId_issuedAt_idx`(`orderId`, `issuedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Courier` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `fullName` VARCHAR(120) NOT NULL,
    `badgeCode` VARCHAR(16) NOT NULL,
    `online` BOOLEAN NOT NULL DEFAULT false,
    `lastLat` DOUBLE NULL,
    `lastLng` DOUBLE NULL,
    `walletBalance` BIGINT NOT NULL DEFAULT 0,

    UNIQUE INDEX `Courier_accountId_key`(`accountId`),
    UNIQUE INDEX `Courier_badgeCode_key`(`badgeCode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CourierOffer` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `zone` VARCHAR(80) NOT NULL,
    `distanceMetres` INTEGER NOT NULL,
    `fee` INTEGER NOT NULL,
    `status` ENUM('ouverte', 'acceptee', 'expiree', 'annulee') NOT NULL DEFAULT 'ouverte',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,
    `acceptedById` VARCHAR(191) NULL,
    `acceptedAt` DATETIME(3) NULL,

    INDEX `CourierOffer_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `CourierOffer_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfferDecline` (
    `offerId` VARCHAR(191) NOT NULL,
    `courierId` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`offerId`, `courierId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WalletEntry` (
    `id` VARCHAR(191) NOT NULL,
    `courierId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `payoutId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `WalletEntry_orderId_key`(`orderId`),
    UNIQUE INDEX `WalletEntry_payoutId_key`(`payoutId`),
    INDEX `WalletEntry_courierId_createdAt_idx`(`courierId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Payout` (
    `id` VARCHAR(191) NOT NULL,
    `courierId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Payout_courierId_idx`(`courierId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Payment` (
    `reference` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `method` ENUM('mobile_money', 'especes') NOT NULL,
    `provider` VARCHAR(32) NULL,
    `status` ENUM('en_attente', 'confirme', 'echoue') NOT NULL DEFAULT 'en_attente',
    `providerRef` VARCHAR(128) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `confirmedAt` DATETIME(3) NULL,
    `failedAt` DATETIME(3) NULL,

    INDEX `Payment_orderId_idx`(`orderId`),
    INDEX `Payment_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CareVoucher` (
    `id` VARCHAR(191) NOT NULL,
    `memberId` VARCHAR(191) NOT NULL,
    `beneficiaryId` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `act` VARCHAR(64) NOT NULL,
    `actLabel` VARCHAR(120) NOT NULL,
    `tariff` INTEGER NOT NULL,
    `insurerShare` INTEGER NOT NULL,
    `patientShare` INTEGER NOT NULL,
    `status` ENUM('emis', 'utilise', 'annule') NOT NULL DEFAULT 'emis',
    `issuedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `issuedById` VARCHAR(191) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,

    INDEX `CareVoucher_memberId_idx`(`memberId`),
    INDEX `CareVoucher_establishmentId_issuedAt_idx`(`establishmentId`, `issuedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Claim` (
    `id` VARCHAR(191) NOT NULL,
    `source` ENUM('pharmacie', 'etablissement') NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `voucherId` VARCHAR(191) NULL,
    `insurerId` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `memberId` VARCHAR(191) NOT NULL,
    `beneficiaryId` VARCHAR(191) NULL,
    `lines` JSON NOT NULL,
    `claimedAmount` INTEGER NOT NULL,
    `patientShare` INTEGER NOT NULL,
    `approvedAmount` INTEGER NULL,
    `proof` JSON NULL,
    `fingerprint` VARCHAR(255) NULL,
    `varianceMetres` INTEGER NULL,
    `status` ENUM('a_soumettre', 'soumise', 'validee', 'rejetee', 'payee') NOT NULL DEFAULT 'soumise',
    `submittedAt` DATETIME(3) NULL,
    `decidedAt` DATETIME(3) NULL,
    `decidedById` VARCHAR(191) NULL,
    `paidAt` DATETIME(3) NULL,
    `rejectionCode` VARCHAR(64) NULL,
    `batchId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Claim_orderId_key`(`orderId`),
    UNIQUE INDEX `Claim_voucherId_key`(`voucherId`),
    INDEX `Claim_insurerId_status_idx`(`insurerId`, `status`),
    INDEX `Claim_establishmentId_status_idx`(`establishmentId`, `status`),
    INDEX `Claim_memberId_idx`(`memberId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ReimbursementBatch` (
    `id` VARCHAR(191) NOT NULL,
    `insurerId` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `total` BIGINT NOT NULL,
    `claimCount` INTEGER NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReimbursementBatch_insurerId_idx`(`insurerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FraudSignal` (
    `id` VARCHAR(191) NOT NULL,
    `insurerId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(32) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `claimIds` JSON NOT NULL,
    `memberId` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `reviewedById` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FraudSignal_key_key`(`key`),
    INDEX `FraudSignal_insurerId_kind_active_idx`(`insurerId`, `kind`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Consultation` (
    `id` VARCHAR(191) NOT NULL,
    `patientId` VARCHAR(191) NOT NULL,
    `beneficiaryId` VARCHAR(191) NULL,
    `clinicId` VARCHAR(191) NULL,
    `motive` VARCHAR(255) NOT NULL,
    `symptoms` TEXT NOT NULL,
    `status` ENUM('en_attente', 'en_cours', 'repondue', 'cloturee') NOT NULL DEFAULT 'en_attente',
    `triageFlags` JSON NULL,
    `priority` VARCHAR(16) NULL,
    `doctorId` VARCHAR(191) NULL,
    `reply` TEXT NULL,
    `prescriptionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `repliedAt` DATETIME(3) NULL,

    INDEX `Consultation_clinicId_status_idx`(`clinicId`, `status`),
    INDEX `Consultation_patientId_idx`(`patientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Refund` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `requestedById` VARCHAR(191) NOT NULL,
    `role` VARCHAR(32) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Refund_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Incident` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `kind` VARCHAR(48) NOT NULL,
    `description` VARCHAR(1000) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ouvert',
    `createdById` VARCHAR(191) NOT NULL,
    `resolvedById` VARCHAR(191) NULL,
    `resolution` VARCHAR(1000) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,

    INDEX `Incident_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Settlement` (
    `id` VARCHAR(191) NOT NULL,
    `establishmentId` VARCHAR(191) NOT NULL,
    `period` VARCHAR(7) NOT NULL,
    `volume` BIGINT NOT NULL,
    `commissionBps` INTEGER NOT NULL,
    `commission` BIGINT NOT NULL,
    `net` BIGINT NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'calcule',
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Settlement_establishmentId_period_key`(`establishmentId`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Account` ADD CONSTRAINT `Account_establishmentId_fkey` FOREIGN KEY (`establishmentId`) REFERENCES `Establishment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Account` ADD CONSTRAINT `Account_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Session` ADD CONSTRAINT `Session_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Company` ADD CONSTRAINT `Company_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InsuredMember` ADD CONSTRAINT `InsuredMember_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InsuredMember` ADD CONSTRAINT `InsuredMember_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InsuredMember` ADD CONSTRAINT `InsuredMember_patientId_fkey` FOREIGN KEY (`patientId`) REFERENCES `Patient`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Beneficiary` ADD CONSTRAINT `Beneficiary_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `InsuredMember`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Enrolment` ADD CONSTRAINT `Enrolment_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `InsuredMember`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Patient` ADD CONSTRAINT `Patient_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Consent` ADD CONSTRAINT `Consent_patientId_fkey` FOREIGN KEY (`patientId`) REFERENCES `Patient`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InsurerNetwork` ADD CONSTRAINT `InsurerNetwork_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InsurerNetwork` ADD CONSTRAINT `InsurerNetwork_establishmentId_fkey` FOREIGN KEY (`establishmentId`) REFERENCES `Establishment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EstablishmentDocument` ADD CONSTRAINT `EstablishmentDocument_establishmentId_fkey` FOREIGN KEY (`establishmentId`) REFERENCES `Establishment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ActTariff` ADD CONSTRAINT `ActTariff_establishmentId_fkey` FOREIGN KEY (`establishmentId`) REFERENCES `Establishment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PharmacyStock` ADD CONSTRAINT `PharmacyStock_pharmacyId_fkey` FOREIGN KEY (`pharmacyId`) REFERENCES `Establishment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PharmacyStock` ADD CONSTRAINT `PharmacyStock_catalogueItemId_fkey` FOREIGN KEY (`catalogueItemId`) REFERENCES `CatalogueItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FormularyEntry` ADD CONSTRAINT `FormularyEntry_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FormularyEntry` ADD CONSTRAINT `FormularyEntry_catalogueItemId_fkey` FOREIGN KEY (`catalogueItemId`) REFERENCES `CatalogueItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_patientId_fkey` FOREIGN KEY (`patientId`) REFERENCES `Patient`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QuoteLine` ADD CONSTRAINT `QuoteLine_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderEvent` ADD CONSTRAINT `OrderEvent_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ClinicAttestation` ADD CONSTRAINT `ClinicAttestation_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CheckpointScan` ADD CONSTRAINT `CheckpointScan_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ReceptionToken` ADD CONSTRAINT `ReceptionToken_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Courier` ADD CONSTRAINT `Courier_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CourierOffer` ADD CONSTRAINT `CourierOffer_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OfferDecline` ADD CONSTRAINT `OfferDecline_offerId_fkey` FOREIGN KEY (`offerId`) REFERENCES `CourierOffer`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WalletEntry` ADD CONSTRAINT `WalletEntry_courierId_fkey` FOREIGN KEY (`courierId`) REFERENCES `Courier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payout` ADD CONSTRAINT `Payout_courierId_fkey` FOREIGN KEY (`courierId`) REFERENCES `Courier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CareVoucher` ADD CONSTRAINT `CareVoucher_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `InsuredMember`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Claim` ADD CONSTRAINT `Claim_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Claim` ADD CONSTRAINT `Claim_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `InsuredMember`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Claim` ADD CONSTRAINT `Claim_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `ReimbursementBatch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ReimbursementBatch` ADD CONSTRAINT `ReimbursementBatch_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FraudSignal` ADD CONSTRAINT `FraudSignal_insurerId_fkey` FOREIGN KEY (`insurerId`) REFERENCES `Insurer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Consultation` ADD CONSTRAINT `Consultation_patientId_fkey` FOREIGN KEY (`patientId`) REFERENCES `Patient`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
