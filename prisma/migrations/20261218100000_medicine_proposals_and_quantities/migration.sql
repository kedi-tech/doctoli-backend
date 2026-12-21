-- AlterTable
ALTER TABLE `PharmacyStock` ADD COLUMN `quantity` INTEGER NULL;

-- AlterTable
ALTER TABLE `QuoteLine` ADD COLUMN `stockTaken` INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `MedicineProposal` (
    `id` VARCHAR(191) NOT NULL,
    `pharmacyId` VARCHAR(191) NOT NULL,
    `proposedById` VARCHAR(191) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `form` VARCHAR(80) NOT NULL,
    `dispensingClass` ENUM('libre', 'sur_ordonnance') NOT NULL,
    `unitPrice` INTEGER NOT NULL,
    `quantity` INTEGER NOT NULL,
    `status` ENUM('en_attente', 'approuve', 'refuse') NOT NULL DEFAULT 'en_attente',
    `reason` VARCHAR(255) NULL,
    `decidedById` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `catalogueItemId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MedicineProposal_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `MedicineProposal_pharmacyId_createdAt_idx`(`pharmacyId`, `createdAt`),
    INDEX `MedicineProposal_catalogueItemId_idx`(`catalogueItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MedicineProposal` ADD CONSTRAINT `MedicineProposal_pharmacyId_fkey` FOREIGN KEY (`pharmacyId`) REFERENCES `Establishment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MedicineProposal` ADD CONSTRAINT `MedicineProposal_catalogueItemId_fkey` FOREIGN KEY (`catalogueItemId`) REFERENCES `CatalogueItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

