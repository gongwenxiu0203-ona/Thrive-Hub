ALTER TABLE "FinanceAccountProfile" ADD COLUMN "canReceive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FinanceAccountProfile" ADD COLUMN "canPay" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "PaymentRequest" ADD COLUMN "originalPayerSnapshot" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "PaymentRequest" ADD COLUMN "actualPayerSnapshot" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "PaymentRequest" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentRequest" ADD COLUMN "returnedAmount" REAL NOT NULL DEFAULT 0;
CREATE TABLE "PaymentException" (
"id" TEXT NOT NULL PRIMARY KEY, "paymentRequestId" TEXT NOT NULL, "type" TEXT NOT NULL,
"amount" REAL NOT NULL DEFAULT 0, "reason" TEXT NOT NULL, "proofUrls" TEXT NOT NULL DEFAULT '[]',
"status" TEXT NOT NULL DEFAULT 'PENDING', "submittedById" TEXT NOT NULL, "reviewedById" TEXT,
"reviewedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
"beforeSnapshot" TEXT NOT NULL DEFAULT '{}', "revision" INTEGER NOT NULL DEFAULT 0);
CREATE INDEX "PaymentException_paymentRequestId_status_idx" ON "PaymentException"("paymentRequestId", "status");
