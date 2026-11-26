WITH returned AS (
  UPDATE "Order" o
  SET status = 'devuelto_externo'
  WHERE o."deletedAt" IS NULL AND o.status = 'recibido'
    AND o."assignedTo" IS NULL AND o."externalReturnAt" IS NOT NULL
    AND o."warrantyReturn" = false
    AND (SELECT h.note FROM "OrderHistory" h WHERE h."orderId" = o.id ORDER BY h.at DESC, h.id DESC LIMIT 1) LIKE 'Equipo devuelto por %'
  RETURNING o.id
)
INSERT INTO "OrderHistory" (id, "orderId", status, at, note)
SELECT gen_random_uuid()::text, id, 'devuelto_externo', CURRENT_TIMESTAMP,
  'Regreso de externo pendiente de recepción'
FROM returned;
