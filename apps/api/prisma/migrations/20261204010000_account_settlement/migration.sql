-- CreateEnum
CREATE TYPE "WithdrawalStatus" AS ENUM ('REQUESTED', 'PROCESSING', 'PAID', 'RETURNED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "promoCode" TEXT,
ADD COLUMN     "referrerId" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "beneficiaryId" TEXT,
ADD COLUMN     "holdDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "mainPrice" DECIMAL(18,2),
ADD COLUMN     "rewardAmount" DECIMAL(18,2),
ADD COLUMN     "rewardKind" TEXT,
ADD COLUMN     "ruleVersion" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "settlesAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Earning" (
    "orderId" TEXT NOT NULL,
    "beneficiaryId" TEXT NOT NULL,
    "firstBuyerId" TEXT,
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reversed" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Earning_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "OrderRefund" (
    "reference" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reversal" DECIMAL(18,2) NOT NULL,
    "operator" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderRefund_pkey" PRIMARY KEY ("reference")
);

-- CreateTable
CREATE TABLE "PayoutAccount" (
    "userId" TEXT NOT NULL,
    "encrypted" TEXT NOT NULL,
    "suffix" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "revision" TEXT NOT NULL,

    CONSTRAINT "PayoutAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Withdrawal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "suffix" TEXT NOT NULL,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'REQUESTED',
    "receipt" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialIdentity" (
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "subject" TEXT NOT NULL,

    CONSTRAINT "SocialIdentity_pkey" PRIMARY KEY ("userId","provider")
);

-- CreateTable
CREATE TABLE "SocialChallenge" (
    "sessionHash" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialChallenge_pkey" PRIMARY KEY ("sessionHash","provider")
);

-- CreateIndex
CREATE UNIQUE INDEX "Earning_firstBuyerId_key" ON "Earning"("firstBuyerId");

-- CreateIndex
CREATE INDEX "Earning_beneficiaryId_currency_createdAt_idx" ON "Earning"("beneficiaryId", "currency", "createdAt");

-- CreateIndex
CREATE INDEX "OrderRefund_orderId_idx" ON "OrderRefund"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_receipt_key" ON "Withdrawal"("receipt");

-- CreateIndex
CREATE INDEX "Withdrawal_userId_currency_status_idx" ON "Withdrawal"("userId", "currency", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_userId_key_key" ON "Withdrawal"("userId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "SocialIdentity_provider_subject_key" ON "SocialIdentity"("provider", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "SocialChallenge_stateHash_key" ON "SocialChallenge"("stateHash");

-- CreateIndex
CREATE UNIQUE INDEX "User_promoCode_key" ON "User"("promoCode");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Earning" ADD CONSTRAINT "Earning_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Earning" ADD CONSTRAINT "Earning_beneficiaryId_fkey" FOREIGN KEY ("beneficiaryId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderRefund" ADD CONSTRAINT "OrderRefund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayoutAccount" ADD CONSTRAINT "PayoutAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialIdentity" ADD CONSTRAINT "SocialIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "User" ADD CONSTRAINT "direct_referral" CHECK (
    "referrerId" IS NULL OR ("referrerId" <> id AND "agentId" IS NULL)
);
ALTER TABLE "Earning" ADD CONSTRAINT "earning_amounts" CHECK (amount >= 0 AND reversed >= 0 AND reversed <= amount);
ALTER TABLE "Earning" ADD CONSTRAINT "earning_source" CHECK (
    (kind = 'PROMO' AND "firstBuyerId" IS NOT NULL) OR (kind = 'AGENT' AND "firstBuyerId" IS NULL)
);
ALTER TABLE "Withdrawal" ADD CONSTRAINT "positive_withdrawal" CHECK (amount > 0);
ALTER TABLE "OrderRefund" ADD CONSTRAINT "positive_refund" CHECK (quantity > 0 AND reversal >= 0);
