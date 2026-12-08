BEGIN;

CREATE TYPE "PaymentProvider" AS ENUM ('SANDBOX', 'ALIPAY_SANDBOX', 'ALIPAY');
ALTER TABLE "Order" ADD COLUMN "paymentProvider" "PaymentProvider" NOT NULL DEFAULT 'SANDBOX';
ALTER TABLE "Payment"
    ADD COLUMN "provider" "PaymentProvider" NOT NULL DEFAULT 'SANDBOX',
    ADD COLUMN "merchantAppId" TEXT,
    ADD COLUMN "merchantSellerId" TEXT,
    ADD COLUMN "reportedAmount" DECIMAL(18,2),
    ADD COLUMN "nextCheck" TIMESTAMP(3),
    ADD COLUMN "closedAt" TIMESTAMP(3);
DROP INDEX "Payment_reference_key";
CREATE UNIQUE INDEX "Payment_provider_reference_key" ON "Payment"("provider", "reference");
CREATE INDEX "Payment_provider_nextCheck_idx" ON "Payment"("provider", "nextCheck");

COMMIT;
