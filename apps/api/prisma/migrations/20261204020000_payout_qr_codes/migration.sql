CREATE TYPE "PayoutChannel" AS ENUM ('ALIPAY', 'WECHAT');

ALTER TABLE "PayoutAccount"
    ADD COLUMN "channel" "PayoutChannel",
    ALTER COLUMN "suffix" DROP NOT NULL;

ALTER TABLE "Withdrawal"
    ADD COLUMN "channel" "PayoutChannel",
    ALTER COLUMN "suffix" DROP NOT NULL;
