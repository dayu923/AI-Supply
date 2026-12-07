BEGIN;

ALTER TABLE "Quote" RENAME TO "OrderSnapshot";
ALTER TABLE "OrderSnapshot" RENAME CONSTRAINT "Quote_pkey" TO "OrderSnapshot_pkey";
ALTER TABLE "OrderSnapshot" RENAME CONSTRAINT "Quote_userId_fkey" TO "OrderSnapshot_userId_fkey";
ALTER TABLE "OrderSnapshot" RENAME CONSTRAINT "Quote_productId_fkey" TO "OrderSnapshot_productId_fkey";

CREATE TABLE "Quote" (
    "userId" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Quote_pkey" PRIMARY KEY ("userId", "productId"),
    CONSTRAINT "Quote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Quote_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Legacy quotes have no creation time. Keep the one with the latest validity timestamp per customer and SKU.
INSERT INTO "Quote" ("userId", "productId", "unitPrice", "currency")
SELECT DISTINCT ON ("userId", "productId") "userId", "productId", "unitPrice", "currency"
FROM "OrderSnapshot"
ORDER BY "userId", "productId", "expiresAt" DESC, "id";

DELETE FROM "OrderSnapshot" AS snapshot
WHERE NOT EXISTS (SELECT 1 FROM "Order" WHERE "quoteId" = snapshot.id);

DROP INDEX "Quote_productId_expiresAt_idx";
DROP INDEX "Quote_agentId_expiresAt_idx";
CREATE INDEX "OrderSnapshot_agentId_idx" ON "OrderSnapshot"("agentId");
CREATE INDEX "Quote_productId_idx" ON "Quote"("productId");

COMMIT;
