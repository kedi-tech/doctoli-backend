-- AlterTable: couriers created before self-signup are already approved.
ALTER TABLE `Courier` ADD COLUMN `status` ENUM('en_attente', 'approuve', 'refuse') NOT NULL DEFAULT 'approuve';
