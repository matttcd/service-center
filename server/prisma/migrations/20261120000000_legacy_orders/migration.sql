ALTER TABLE "Order"
  ADD COLUMN "isLegacy" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "previousReceivedOn" TEXT,
  ADD COLUMN "previousOrderNumber" TEXT;
