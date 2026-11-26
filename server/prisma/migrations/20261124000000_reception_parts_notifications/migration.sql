ALTER TABLE "OrderSparePart"
  ADD COLUMN "orderedQty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "receivedQty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "localQty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "handedQty" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;
UPDATE "OrderSparePart" SET "orderedQty" = "quantity" WHERE "status" IN ('pedido', 'recibido');
UPDATE "OrderSparePart" SET "receivedQty" = "quantity" WHERE "status" = 'recibido';
-- Las órdenes que ya continuaron no vuelven a generar compras ni entregas históricas ficticias.
UPDATE "OrderSparePart" p SET "archived" = true FROM "Order" o WHERE p."orderId" = o.id AND (o.status <> 'falta_repuestos' OR o."deletedAt" IS NOT NULL);
CREATE TABLE "OrderPartsRequest" (
  "id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "SparePartMovement" (
  "id" TEXT PRIMARY KEY, "partId" TEXT NOT NULL REFERENCES "OrderSparePart"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL, "quantity" INTEGER NOT NULL, "by" TEXT NOT NULL, "byName" TEXT NOT NULL,
  "recipientId" TEXT, "recipientName" TEXT, "reversesId" TEXT UNIQUE, "imported" BOOLEAN NOT NULL DEFAULT false, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Un saldo anterior es corregible sin atribuirle un responsable o una fecha de movimiento inventados.
INSERT INTO "SparePartMovement" ("id", "partId", "kind", "quantity", "by", "byName", "imported")
  SELECT gen_random_uuid()::text, "id", 'pedido', "orderedQty", 'migration', 'Registro anterior · responsable no registrado', true
  FROM "OrderSparePart" WHERE "orderedQty" > 0;
INSERT INTO "SparePartMovement" ("id", "partId", "kind", "quantity", "by", "byName", "imported")
  SELECT gen_random_uuid()::text, "id", 'llegada', "receivedQty", 'migration', 'Registro anterior · responsable no registrado', true
  FROM "OrderSparePart" WHERE "receivedQty" > 0;
CREATE INDEX "SparePartMovement_partId_at_idx" ON "SparePartMovement"("partId", "at");
ALTER TABLE "OrderSparePart" ADD CONSTRAINT "OrderSparePart_quantities_check" CHECK (
  "quantity" > 0 AND "orderedQty" >= 0 AND "receivedQty" >= 0 AND "localQty" >= 0 AND "handedQty" >= 0
  AND "receivedQty" <= "orderedQty" AND "orderedQty" + "localQty" <= "quantity" AND "handedQty" <= "receivedQty" + "localQty"
);
CREATE TABLE "ReceptionTask" (
  "id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL, "kind" TEXT NOT NULL, "revision" TEXT NOT NULL,
  "title" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ReceptionTask_active_orderId_idx" ON "ReceptionTask"("active", "orderId");
CREATE TABLE "ReceptionTaskRead" (
  "taskId" TEXT NOT NULL, "userId" TEXT NOT NULL, "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("taskId", "userId")
);
CREATE TABLE "PushSubscription" (
  "id" TEXT PRIMARY KEY, "endpoint" TEXT NOT NULL UNIQUE, "userId" TEXT NOT NULL,
  "authVersion" TEXT NOT NULL, "subscription" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");
CREATE TABLE "PushDelivery" (
  "id" TEXT PRIMARY KEY, "taskId" TEXT NOT NULL, "subscriptionId" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "done" BOOLEAN NOT NULL DEFAULT false,
  UNIQUE ("taskId", "subscriptionId")
);
CREATE INDEX "PushDelivery_done_nextAttemptAt_idx" ON "PushDelivery"("done", "nextAttemptAt");
