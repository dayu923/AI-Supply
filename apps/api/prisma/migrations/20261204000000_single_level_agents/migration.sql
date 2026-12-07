BEGIN;

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'AGENT', 'SUPER_ADMIN');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "agentId" TEXT,
ADD COLUMN     "inviteCode" TEXT,
ADD COLUMN     "role" "Role" NOT NULL DEFAULT 'CUSTOMER';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "agentId" TEXT,
ADD COLUMN     "agentPricing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "unitPrice" DECIMAL(18,2);

UPDATE "Quote" SET "unitPrice" = "total" / "quantity";
ALTER TABLE "Quote" ALTER COLUMN "unitPrice" SET NOT NULL;
ALTER TABLE "User" ADD CONSTRAINT "User_agent_constraints" CHECK (
    ("agentId" IS NULL OR ("role" = 'CUSTOMER' AND "agentId" <> "id"))
    AND (("role" = 'AGENT') = ("inviteCode" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "AgentProductPrice" (
    "agentId" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "price" DECIMAL(18,2) NOT NULL,
    "revision" TEXT NOT NULL,

    CONSTRAINT "AgentProductPrice_pkey" PRIMARY KEY ("agentId","productId")
);

-- CreateTable
CREATE TABLE "PriceChangeNotification" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "productName" TEXT NOT NULL,
    "upstreamCode" TEXT NOT NULL,
    "oldPrice" DECIMAL(18,2) NOT NULL,
    "newPrice" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "PriceChangeNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentProductPrice_productId_idx" ON "AgentProductPrice"("productId");

-- CreateIndex
CREATE INDEX "PriceChangeNotification_recipientId_createdAt_id_idx" ON "PriceChangeNotification"("recipientId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PriceChangeNotification_auditId_recipientId_key" ON "PriceChangeNotification"("auditId", "recipientId");

-- CreateIndex
CREATE UNIQUE INDEX "User_inviteCode_key" ON "User"("inviteCode");

-- CreateIndex
CREATE INDEX "User_agentId_idx" ON "User"("agentId");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "Quote_productId_expiresAt_idx" ON "Quote"("productId", "expiresAt");

-- CreateIndex
CREATE INDEX "Quote_agentId_expiresAt_idx" ON "Quote"("agentId", "expiresAt");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentProductPrice" ADD CONSTRAINT "AgentProductPrice_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentProductPrice" ADD CONSTRAINT "AgentProductPrice_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceChangeNotification" ADD CONSTRAINT "PriceChangeNotification_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "OperationAudit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceChangeNotification" ADD CONSTRAINT "PriceChangeNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
