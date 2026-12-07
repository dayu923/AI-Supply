BEGIN;

ALTER TABLE "Product" ADD COLUMN "storefrontCost" DECIMAL(18,6);
UPDATE "Product" SET "storefrontCost" = "upstreamCost" WHERE published;

CREATE INDEX "Withdrawal_status_createdAt_id_idx" ON "Withdrawal"("status", "createdAt", "id");

WITH refunds AS (
    SELECT "orderId", SUM(quantity) AS quantity FROM "OrderRefund" GROUP BY "orderId"
)
UPDATE "Order" AS o
SET status = CASE
    WHEN o.status IN ('PAID', 'DELIVERED') AND r.quantity = s.quantity THEN 'REFUNDED'::"OrderStatus"
    ELSE 'REVIEW'::"OrderStatus"
END
FROM refunds AS r, "OrderSnapshot" AS s
WHERE o.id = r."orderId" AND s.id = o."quoteId"
AND (o.status IN ('PAID', 'RECONCILING') OR (o.status = 'DELIVERED' AND r.quantity = s.quantity));

COMMIT;
