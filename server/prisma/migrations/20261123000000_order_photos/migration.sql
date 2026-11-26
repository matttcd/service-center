CREATE TABLE "OrderPhoto" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "by" TEXT,
  "byName" TEXT NOT NULL DEFAULT '',
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "description" TEXT NOT NULL DEFAULT '',
  "hash" TEXT NOT NULL,
  "image" BYTEA NOT NULL,
  "thumbnail" BYTEA NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "size" INTEGER NOT NULL,
  CONSTRAINT "OrderPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderPhoto_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OrderPhoto_by_fkey" FOREIGN KEY ("by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "OrderPhoto_orderId_at_idx" ON "OrderPhoto"("orderId", "at");
