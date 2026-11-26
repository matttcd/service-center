-- Llegadas y pedidos anteriores conservan su valor histórico; solo la entrega al
-- técnico determina si la reparación puede continuar. No se reescriben saldos.
ALTER TABLE "OrderSparePart" DROP CONSTRAINT IF EXISTS "OrderSparePart_quantities_check";
ALTER TABLE "OrderSparePart" ADD CONSTRAINT "OrderSparePart_quantities_check" CHECK (
  "quantity" > 0 AND "orderedQty" >= 0 AND "receivedQty" >= 0 AND "localQty" >= 0
  AND "handedQty" >= 0 AND "handedQty" <= "quantity"
);
