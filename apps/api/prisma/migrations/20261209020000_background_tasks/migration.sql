CREATE TABLE "BackgroundTask" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "owner" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "lastSucceeded" TIMESTAMP(3),
    "lastFailed" TIMESTAMP(3),
    "failedCount" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "Order_createdAt_id_idx" ON "Order"("createdAt", "id");
