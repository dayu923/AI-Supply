ALTER TABLE "User"
ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN "verifyHash" TEXT,
ADD COLUMN "verifyUntil" TIMESTAMP(3),
ADD COLUMN "resetHash" TEXT,
ADD COLUMN "resetUntil" TIMESTAMP(3);

CREATE UNIQUE INDEX "User_verifyHash_key" ON "User"("verifyHash");
CREATE UNIQUE INDEX "User_resetHash_key" ON "User"("resetHash");
