BEGIN;

ALTER TABLE "Order" ADD COLUMN "procurementDispatchedAt" TIMESTAMP(3),
    ADD COLUMN "procurementNeedsReview" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "reviewReason" TEXT;

UPDATE "Order"
SET "procurementDispatchedAt" = "createdAt"
WHERE status IN ('RECONCILING', 'DELIVERED') OR "tradeNo" IS NOT NULL OR "procurementAmount" IS NOT NULL;

UPDATE "Order" SET "reviewReason" = 'LEGACY_REVIEW' WHERE status = 'REVIEW';

UPDATE "Order" AS o
SET "procurementNeedsReview" = true
FROM "OrderSnapshot" AS s
WHERE s.id = o."quoteId" AND (
    o."procurementAmount" > s.cost
    OR o."procurementAmount" > s.total - CASE WHEN s."rewardKind" = 'AGENT' THEN COALESCE(s."rewardAmount", 0) ELSE 0 END
    OR (o.status = 'DELIVERED' AND o."procurementAmount" IS NULL)
);

ALTER TABLE "OrderRefund" ADD COLUMN "amount" DECIMAL(18,2);
WITH refunds AS (
    SELECT r.reference, r."orderId", r.quantity,
        SUM(r.quantity) OVER (PARTITION BY r."orderId" ORDER BY r."createdAt", r.reference) AS cumulative
    FROM "OrderRefund" AS r
)
UPDATE "OrderRefund" AS r
SET amount = ROUND(s.total * refunded.cumulative / s.quantity, 2)
    - ROUND(s.total * (refunded.cumulative - refunded.quantity) / s.quantity, 2)
FROM refunds AS refunded
JOIN "Order" AS o ON o.id = refunded."orderId"
JOIN "OrderSnapshot" AS s ON s.id = o."quoteId"
WHERE refunded.reference = r.reference;
ALTER TABLE "OrderRefund" ALTER COLUMN "amount" SET NOT NULL;
ALTER TABLE "OrderRefund" ADD CONSTRAINT "positive_refund_amount" CHECK (amount > 0);

ALTER TABLE "Withdrawal" ADD COLUMN "handlerId" TEXT;
UPDATE "Withdrawal" AS w
SET "handlerId" = (
    SELECT a.operator FROM "OperationAudit" AS a
    WHERE a.action = 'payout.PROCESSING' AND a.details ->> 'id' = w.id
    ORDER BY a."createdAt" DESC, a.id DESC LIMIT 1
)
WHERE w.status = 'PROCESSING';

COMMIT;
