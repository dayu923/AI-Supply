CREATE TABLE "OperationAudit" (
  "id" TEXT NOT NULL,
  "operator" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "details" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OperationAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OperationAudit_createdAt_idx" ON "OperationAudit"("createdAt");
