import type { Prisma } from "@prisma/client";

export function containsExactPaymentProof(serialized: string, fileUrl: string) {
  try {
    const parsed: unknown = JSON.parse(serialized);
    return Array.isArray(parsed) && parsed.some(value => value === fileUrl);
  } catch { return false; }
}

/** Read-only compatibility for receipts saved before FinanceAttachment linking. */
export async function findLegacyPaymentProof(
  db: Pick<Prisma.TransactionClient, "paymentRequest" | "expenseClaim">,
  fileUrl: string,
): Promise<{ entityType: "PAYMENT_REQUEST" | "EXPENSE_CLAIM"; entityId: string; uploadedById: string } | null> {
  if (!/^\/uploads\/[^/\\]+$/.test(fileUrl)) return null;
  const payments = await db.paymentRequest.findMany({ where: { status: "PAID", paymentProofUrls: { contains: fileUrl } }, select: { id: true, applicantId: true, paymentProofUrls: true } });
  const payment = payments.find(row => containsExactPaymentProof(row.paymentProofUrls, fileUrl));
  if (payment) return { entityType: "PAYMENT_REQUEST", entityId: payment.id, uploadedById: payment.applicantId };
  const expenses = await db.expenseClaim.findMany({ where: { status: "PAID", paymentProofUrls: { contains: fileUrl } }, select: { id: true, employeeId: true, paymentProofUrls: true } });
  const expense = expenses.find(row => containsExactPaymentProof(row.paymentProofUrls, fileUrl));
  return expense ? { entityType: "EXPENSE_CLAIM", entityId: expense.id, uploadedById: expense.employeeId } : null;
}

/** Resolve legacy item attachments by exact JSON membership, then use parent request authorization. */
export async function findLegacyFinanceItemAttachment(
  db: Pick<Prisma.TransactionClient, "paymentRequestItem" | "expenseClaimItem">,
  fileUrl: string,
): Promise<{ entityType: "PAYMENT_REQUEST" | "EXPENSE_CLAIM"; entityId: string; uploadedById: string } | null> {
  if (!/^\/uploads\/[^/\\]+$/.test(fileUrl)) return null;
  const payments = await db.paymentRequestItem.findMany({where:{invoiceUrls:{contains:fileUrl}},select:{invoiceUrls:true,paymentRequest:{select:{id:true,applicantId:true}}}});
  const payment = payments.find(row=>containsExactPaymentProof(row.invoiceUrls,fileUrl));
  if(payment)return {entityType:"PAYMENT_REQUEST",entityId:payment.paymentRequest.id,uploadedById:payment.paymentRequest.applicantId};
  const expenses = await db.expenseClaimItem.findMany({where:{invoiceUrls:{contains:fileUrl}},select:{invoiceUrls:true,expenseClaim:{select:{id:true,employeeId:true}}}});
  const expense = expenses.find(row=>containsExactPaymentProof(row.invoiceUrls,fileUrl));
  return expense?{entityType:"EXPENSE_CLAIM",entityId:expense.expenseClaim.id,uploadedById:expense.expenseClaim.employeeId}:null;
}
