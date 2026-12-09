ALTER TABLE "FinanceAccountProfile" ADD COLUMN "supportedCurrencies" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "FinanceAccountProfile" ADD COLUMN "sortCode" TEXT;
ALTER TABLE "FinanceAccountProfile" ADD COLUMN "iban" TEXT;
ALTER TABLE "FinanceAccountProfile" ADD COLUMN "bic" TEXT;
ALTER TABLE "FinanceAccountProfile" ADD COLUMN "beneficiary" TEXT;
