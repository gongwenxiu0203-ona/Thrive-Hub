"use server";
import {COMMON_ACCOUNT_CURRENCIES} from '@/lib/accountCurrencies';
import {assertPaymentAccountEligible} from '@/lib/paymentAccountRules';
import {validatedInvoiceReceivingNote} from '@/lib/billingReceivingAccount';

import {archivePaymentProofs} from '@/lib/paymentProofHistory';
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireFeaturePermission } from "@/lib/permissionGuard";
import { requireSession } from "@/lib/session";
import { PARTY_B_COMPANIES } from "@/lib/partyB";
import { isStaff } from "@/lib/permissions";
import { createTwoStageFinanceApproval, normalizeFinanceUrls } from "@/lib/financeApproval";
import { createPayeeSnapshot, isPayeeCategoryAllowed } from "@/lib/financePayee";
import { validateOptionalPaymentReferences } from "@/lib/paymentReferences";
import { linkBillingRequestAttachments } from "@/lib/billingRequestAttachments";
import { linkFinanceRequestAttachments } from '@/lib/financeRequestAttachments';
import { resolveDomesticBillingDetails } from "@/lib/domesticBillingDetails";
import { domesticMetadata } from "@/lib/domesticBilling";
import { captureFinanceRevision, recordFinanceEvent } from '@/lib/financeRequestHistory';

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const refNo = (prefix: string) => `${prefix}-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
const cleanCurrency = (value: string) => value.trim().toUpperCase();
const cleanText = (value: string) => value.trim().replace(/\s+/g, " ");
const billingDescription: Record<ManualBillingItemInput["feeType"], string> = {
  MONTHLY_FEE: "月度服务费",
  SALES_COMMISSION: "销售佣金",
  AFFILIATE_FEE: "联盟商费用",
  SINGLE_CHANNEL_FEE: "单渠道费用",
};

export type ManualBillingItemInput = {
  description: string;
  feeType: "MONTHLY_FEE" | "SALES_COMMISSION" | "AFFILIATE_FEE" | "SINGLE_CHANNEL_FEE";
  currency: string;
  periodType: "MONTH" | "DATE_RANGE";
  periodLabel: string;
  promoPlatform?: string;
  targetSite?: string;
  affiliatePlatform?: string;
  quantity: number;
  unitPrice: number;
  remark?: string;
  serviceMonths?: string[];
  netAmount?: number;
  taxRate?: number;
};

export async function submitManualBillingRequest(input: {
  customerId: string;
  contractId?: string;
  documentType: "INVOICE" | "DOMESTIC";
  reviewerId?: string;
  note?: string;
  attachmentUrls?: string[];
  items: ManualBillingItemInput[];
}) {
  try {
    const session = await requireSession();
    await requireFeaturePermission(session, "finance.billing_requests", "EDIT");
    if (!isStaff(session.role)) return { ok: false, error: "仅内部员工可以提交开票申请。" };
    if (!input.customerId || !["INVOICE", "DOMESTIC"].includes(input.documentType)) return { ok: false, error: "请选择客户和票据类型。" };
    if (input.reviewerId === session.userId && session.role !== "ADMIN") return { ok: false, error: "非管理员申请人不能选择自己作为审核人。" };
    if (!input.items.length || input.items.length > 50) return { ok: false, error: "请填写 1 至 50 条开票明细。" };
    if (input.items.some((item) => (item.remark?.trim().length ?? 0) > 2000)) {
      return { ok: false, error: "每条备注最多 2000 字。" };
    }
    const customer = await prisma.customer.findFirst({ where: { id: input.customerId, deletedAt: null }, select: { id: true, brandName: true } });
    if (!customer) return { ok: false, error: "客户不存在。" };
    if (input.contractId) {
      const contract = await prisma.contract.findFirst({ where: { id: input.contractId, customerId: input.customerId }, select: { id: true } });
      if (!contract) return { ok: false, error: "合同不属于所选客户。" };
    }
    const normalized = input.items.map((item, sortOrder) => {
      if (!["MONTHLY_FEE", "SALES_COMMISSION", "AFFILIATE_FEE", "SINGLE_CHANNEL_FEE"].includes(item.feeType)) throw new Error("请选择费用类型。");
      const quantity = Number(item.quantity); const unitPrice = Number(item.unitPrice);
      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error("数量和单价必须大于 0。");
      const serviceMonths = [...new Set((item.serviceMonths ?? []).map((month) => month.trim()))];
      if (serviceMonths.some((month) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) throw new Error("服务月份格式必须为 YYYY-MM。");
      let netAmount: number | null = null, taxRate: number | null = null, taxAmount: number | null = null, grossAmount: number | null = null;
      if (input.documentType === "DOMESTIC") {
        netAmount = round(Number(item.netAmount)); taxRate = Number(item.taxRate);
        if (!serviceMonths.length || !Number.isFinite(netAmount) || netAmount <= 0 || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) throw new Error("国内发票每行必须填写服务月份、正数未税额和 0 至 1 的税率。");
        taxAmount = round(netAmount * taxRate); grossAmount = round(netAmount + taxAmount);
      }
      return { ...item, description: billingDescription[item.feeType], currency: cleanCurrency(item.currency || "USD"), quantity, unitPrice: round(unitPrice), amount: grossAmount ?? round(quantity * unitPrice), serviceMonths: JSON.stringify(serviceMonths), netAmount, taxRate, taxAmount, grossAmount, sortOrder };
    });
    const currencies = new Set(normalized.map((item) => item.currency));
    if (currencies.size !== 1) return { ok: false, error: "一张普通开票申请的明细币种必须一致。" };
    const requestedAmount = round(normalized.reduce((sum, item) => sum + item.amount, 0));
    let applicantNote=input.note?.trim() || null;
    if(input.documentType==='DOMESTIC') {
      const meta=domesticMetadata(input.note);
      if(!['NORMAL','SPECIAL','VAT_ORDINARY','VAT_SPECIAL'].includes(meta.invoiceKind||''))return {ok:false,error:'请选择普票或专票。'};
      const details=await resolveDomesticBillingDetails(prisma,input.note,input.customerId,true);
      if(!details)return {ok:false,error:'请选择有效的客户开票资料。'};
      applicantNote='DOMESTIC_META:'+JSON.stringify({profileId:meta.profileId,invoiceKind:meta.invoiceKind,snapshot:{...details,source:'SNAPSHOT'}});
    }
    const request = await prisma.$transaction(async (tx) => {
      if(input.documentType==='INVOICE')applicantNote=await validatedInvoiceReceivingNote(tx,input.note,input.contractId,normalized[0].currency);
      const created = await tx.billingRequest.create({ data: {
        requestNo: refNo("BR"), applicantId: session.userId, customerId: customer.id,
        contractId: input.contractId || null, legalEntityKey: customer.brandName,
        documentType: input.documentType, mergeMode: "MERGED", currency: normalized[0].currency,
        requestedAmount, sourceType: "MANUAL", applicantNote,
        manualItems: { create: normalized.map((item) => ({ description: item.description, feeType: item.feeType, currency: item.currency, periodType: item.periodType, periodLabel: item.periodLabel.trim(), promoPlatform: item.promoPlatform?.trim() || null, targetSite: item.targetSite?.trim() || null, affiliatePlatform: item.affiliatePlatform?.trim() || null, quantity: item.quantity, unitPrice: item.unitPrice, amount: item.amount, serviceMonths: item.serviceMonths, netAmount: item.netAmount, taxRate: item.taxRate, taxAmount: item.taxAmount, grossAmount: item.grossAmount, remark: item.remark?.trim() || null, sortOrder: item.sortOrder })) }
      }, select: { id: true, requestNo: true } });
      await linkBillingRequestAttachments(tx, session.userId, created.id, input.attachmentUrls);
      const reviewer = await createTwoStageFinanceApproval(tx, "BILLING_REQUEST", created.id, input.reviewerId);
      if(reviewer.reviewRequired) await tx.reminder.create({ data: {
        title: `待审核开票申请：${created.requestNo}`,
        content: `${customer.brandName}提交了${input.documentType === "DOMESTIC" ? "国内发票" : "Invoice"}申请，请查看明细并审核。\n[[href:/finance/workbench?focusBillingRequest=${created.id}]]`,
        remindDate: new Date(), type: "BILLING_REVIEW", targetId: reviewer.id, createdById: session.userId,
      } });
      await captureFinanceRevision(tx,'BILLING_REQUEST',created.id,session.userId);
      await recordFinanceEvent(tx,'BILLING_REQUEST',created.id,session.userId,'SUBMIT','提交开票申请',undefined,'SUBMITTED');
      return created;
    });
    revalidatePath("/finance/workbench");
    return { ok: true, request };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "提交开票申请失败。" }; }
}

export async function changeBillingRequestReviewer(requestId: string, reviewerId: string) {
  try {
    const session = await requireSession();
    await requireFeaturePermission(session, "finance.billing_requests", "EDIT");
    const reviewer = await prisma.user.findFirst({ where: { id: reviewerId, status: "APPROVED", role: { in: ["ADMIN", "USER"] } }, select: { id: true } });
    if (!reviewer) return { ok: false, error: "所选审核人不存在、未启用或不是内部账号。" };
    const request = await prisma.billingRequest.findUnique({ where: { id: requestId }, select: { requestNo: true, applicantId: true, status: true } });
    if (!request) return { ok: false, error: "开票申请不存在。" };
    if (request.applicantId !== session.userId) return { ok: false, error: "只有申请发起人可以更换审核人。" };
    if (request.status !== "SUBMITTED") return { ok: false, error: "申请已进入后续处理，不能更换审核人。" };
    const updated = await prisma.$transaction(async (tx) => {
      const current = await tx.financeApprovalStep.findUnique({
        where: { entityType_entityId_stepNo: { entityType: "BILLING_REQUEST", entityId: requestId, stepNo: 1 } },
        select: { assigneeId: true, status: true },
      });
      if (!current || current.status !== "PENDING") return { count: 0 };
      const changed = await tx.financeApprovalStep.updateMany({
        where: { entityType: "BILLING_REQUEST", entityId: requestId, stepNo: 1, status: "PENDING", assigneeId: current.assigneeId },
        data: { assigneeId: reviewer.id },
      });
      if (changed.count === 1) {
        await tx.financeAuditLog.create({ data: { entityType: "BILLING_REQUEST", entityId: requestId, action: "CHANGE_REVIEWER", actorId: session.userId, note: "申请人在初审前更换审核人", metadata: JSON.stringify({ fromReviewerId: current.assigneeId, toReviewerId: reviewer.id }) } });
        if (current.assigneeId) await tx.reminder.updateMany({ where: { targetId: current.assigneeId, type: "BILLING_REVIEW", content: { contains: `focusBillingRequest=${requestId}` }, isRead: false, deletedAt: null }, data: { deletedAt: new Date() } });
        await tx.reminder.create({ data: { title: `待审核开票申请：${request.requestNo}`, content: `申请人已将开票申请改派给你，请查看明细并审核。\n[[href:/finance/workbench?focusBillingRequest=${requestId}]]`, remindDate: new Date(), type: "BILLING_REVIEW", targetId: reviewer.id, createdById: session.userId } });
      }
      return changed;
    });
    if (updated.count !== 1) return { ok: false, error: "审核人已处理该申请，不能再更换。" };
    revalidatePath("/finance/workbench");
    return { ok: true };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "更换审核人失败。" }; }
}

export async function changeFinanceRequestReviewer(entityType: "PAYMENT_REQUEST" | "EXPENSE_CLAIM", requestId: string, reviewerId: string) {
  try {
    const session = await requireSession();
    await requireFeaturePermission(session, entityType === "PAYMENT_REQUEST" ? "finance.payment_requests" : "finance.expenses", "EDIT");
    const reviewer = await prisma.user.findFirst({ where: { id: reviewerId, status: "APPROVED", role: { in: ["ADMIN", "USER"] } }, select: { id: true } });
    if (!reviewer) return { ok: false, error: "所选审核人不存在、未启用或不是内部账号。" };
    if (reviewerId === session.userId && session.role !== "ADMIN") return { ok: false, error: "非管理员申请人不能选择自己作为审核人。" };
    const request = entityType === "PAYMENT_REQUEST"
      ? await prisma.paymentRequest.findUnique({ where: { id: requestId }, select: { requestNo: true, applicantId: true, status: true } })
      : await prisma.expenseClaim.findUnique({ where: { id: requestId }, select: { claimNo: true, employeeId: true, status: true } }).then((row) => row ? ({ requestNo: row.claimNo, applicantId: row.employeeId, status: row.status }) : null);
    if (!request) return { ok: false, error: "申请不存在。" };
    if (request.applicantId !== session.userId) return { ok: false, error: "只有申请发起人可以更换审核人。" };
    if (request.status !== "SUBMITTED") return { ok: false, error: "申请已处理，不能更换审核人。" };
    const type = entityType === "PAYMENT_REQUEST" ? "PAYMENT_REVIEW" : "EXPENSE_REVIEW";
    const changed = await prisma.$transaction(async (tx) => {
      const current = await tx.financeApprovalStep.findUnique({ where: { entityType_entityId_stepNo: { entityType, entityId: requestId, stepNo: 1 } }, select: { assigneeId: true, status: true } });
      if (!current || current.status !== "PENDING") return { count: 0 };
      const result = await tx.financeApprovalStep.updateMany({ where: { entityType, entityId: requestId, stepNo: 1, status: "PENDING", assigneeId: current.assigneeId }, data: { assigneeId: reviewer.id } });
      if (result.count === 1) {
        if (current.assigneeId) await tx.reminder.updateMany({ where: { targetId: current.assigneeId, type, content: { contains: requestId }, isRead: false, deletedAt: null }, data: { deletedAt: new Date() } });
        await tx.reminder.create({ data: { title: `待审核财务申请：${request.requestNo}`, content: `申请人已将申请改派给你。\n[[href:/finance/workbench?mainTab=PAYMENT&focusRequest=${requestId}]]`, remindDate: new Date(), type, targetId: reviewer.id, createdById: session.userId } });
        await tx.financeAuditLog.create({ data: { entityType, entityId: requestId, action: "CHANGE_REVIEWER", actorId: session.userId, note: "申请人在审核前更换审核人", metadata: JSON.stringify({ fromReviewerId: current.assigneeId, toReviewerId: reviewer.id }) } });
      }
      return result;
    });
    if (changed.count !== 1) return { ok: false, error: "审核人已处理该申请，不能再更换。" };
    revalidatePath("/finance/workbench");
    return { ok: true };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "更换审核人失败。" }; }
}

export async function saveCustomerBillingProfile(input: { customerId: string; name: string; invoiceTitle: string; taxNumber?: string; registeredAddress?: string; registeredPhone?: string; bankName?: string; bankAccount?: string; deliveryEmail?: string; isDefault?: boolean }) {
  try {
    const session = await requireSession(); await requireFeaturePermission(session, "finance.profiles", "EDIT");
    if (!input.name.trim() || !input.invoiceTitle.trim()) return { ok: false, error: "资料名称和发票抬头必填。" };
    const result = await prisma.$transaction(async (tx) => {
      if (input.isDefault) await tx.customerBillingProfile.updateMany({ where: { customerId: input.customerId }, data: { isDefault: false } });
      const data = { name: cleanText(input.name), invoiceTitle: cleanText(input.invoiceTitle), taxNumber: input.taxNumber?.replace(/\s+/g, "").toUpperCase() || null, registeredAddress: input.registeredAddress ? cleanText(input.registeredAddress) : null, registeredPhone: input.registeredPhone?.replace(/\s+/g, "") || null, bankName: input.bankName ? cleanText(input.bankName) : null, bankAccount: input.bankAccount?.replace(/\s+/g, "") || null, deliveryEmail: input.deliveryEmail?.trim().toLowerCase() || null, isDefault: !!input.isDefault };
      const duplicate = await tx.customerBillingProfile.findFirst({ where: { customerId: input.customerId, invoiceTitle: data.invoiceTitle, taxNumber: data.taxNumber, status: "ACTIVE" }, select: { id: true } });
      return duplicate ? tx.customerBillingProfile.update({ where: { id: duplicate.id }, data }) : tx.customerBillingProfile.create({ data: { customerId: input.customerId, ...data } });
    });
    revalidatePath("/finance/workbench"); return { ok: true, id: result.id };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "保存开票资料失败。" }; }
}

export async function saveFinanceAccountProfile(input: { supportedCurrencies?: string[]; sortCode?: string; iban?: string; bic?: string; beneficiary?: string; id?: string; name: string; accountType: string; legalEntity: string; legalEntityKey?: string; accountName: string; bankName?: string; accountNumber: string; currency?: string; country?: string; swiftCode?: string; bankAddress?: string; payeeAddress?: string; routingNumber?: string; bankAccountType?: string; accountHolderType?: string; accountHolderMobile?: string; accountHolderEmail?: string; note?: string; payerAccountKey?: string; attachmentUrls?: string[]; isDefault?: boolean; canReceive?: boolean; canPay?: boolean }) {
  try {
    const session = await requireSession();
    await requireFeaturePermission(session, "finance.profiles", "MANAGE");
    const accountNumber = input.accountNumber.replace(/\s+/g, "");
    const legalEntity = cleanText(input.legalEntity);
    const legalEntityKey = input.legalEntityKey?.trim() || null;
    if (legalEntityKey && (!["COMPANY_PAYER", "COMPANY_BANK"].includes(input.accountType) || !Object.hasOwn(PARTY_B_COMPANIES, legalEntityKey))) return { ok: false, error: "请选择有效的公司签约主体" };
    if(input.supportedCurrencies!==undefined&&(!Array.isArray(input.supportedCurrencies)||input.supportedCurrencies.length>COMMON_ACCOUNT_CURRENCIES.length||input.supportedCurrencies.some(c=>typeof c!=='string')))throw new Error('支持货币格式无效');
    const supportedCurrencies = input.supportedCurrencies===undefined?undefined:[...new Set(input.supportedCurrencies.map(c=>cleanCurrency(c)==='RMB'?'CNY':cleanCurrency(c)))];
    if(supportedCurrencies?.some(c=>!COMMON_ACCOUNT_CURRENCIES.includes(c)))throw new Error('不支持的币种');
    if(['COMPANY_BANK','COMPANY_PAYER'].includes(input.accountType)&&supportedCurrencies!==undefined&&!supportedCurrencies.length)throw new Error('公司账户至少选择一种可收付款货币');
    const currency = cleanCurrency(supportedCurrencies?.[0] || input.currency || (["CUSTOMER_BILLING", "COMPANY_PAYER", "SUPPLIER_PAYEE", "EMPLOYEE_REIMBURSEMENT"].includes(input.accountType) ? "CNY" : "USD"));
    if (!input.name.trim() || !legalEntity || !input.accountName.trim() || (!accountNumber && input.accountType !== "CUSTOMER_BILLING") || !currency) return { ok: false, error: input.accountType === "CUSTOMER_BILLING" ? "请完整填写资料名称、发票抬头和币种。" : "请完整填写账户名称、主体、户名、账号和币种。" };
    const holderType = input.accountHolderType?.trim().toLowerCase() || null;
    const holderMobile = input.accountHolderMobile?.trim() || null;
    const holderEmail = input.accountHolderEmail?.trim() || null;
    const bankAccountType = input.bankAccountType?.trim() || null;
    if (holderType && !["personal", "business"].includes(holderType)) return { ok: false, error: "银行账户类型请选择个人 personal 或企业 business。" };
    if (holderMobile && holderMobile.length > 80) return { ok: false, error: "账户持有人手机号不能超过 80 个字符。" };
    if (holderEmail && (holderEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(holderEmail))) return { ok: false, error: "请填写有效的账户持有人邮箱。" };
    const saved = await prisma.$transaction(async (tx) => {
      if (input.accountType === "AFFILIATE_PAYEE" && bankAccountType && !["checking", "savings"].includes(bankAccountType.toLowerCase())) {
        const previous = input.id ? await tx.financeAccountProfile.findUnique({ where: { id: input.id }, select: { bankAccountType: true, accountType: true } }) : null;
        if (!previous || previous.accountType !== "AFFILIATE_PAYEE" || previous.bankAccountType !== bankAccountType) throw new Error("账户类型请选择 Checking 或 Savings。");
      }
      const duplicate = accountNumber ? await tx.financeAccountProfile.findFirst({ where: { legalEntity, accountNumber, currency, status: "ACTIVE", ...(input.id ? { id: { not: input.id } } : {}) }, select: { id: true } }) : null;
      if (duplicate) throw new Error("相同付款主体、账号和币种的财务账户已存在，请勿重复创建。");
      if (input.isDefault) await tx.financeAccountProfile.updateMany({ where: { legalEntity, currency, status: "ACTIVE" }, data: { isDefault: false } });
      const normalizedSwiftCode = input.swiftCode
        ?.split("/")
        .map((code) => code.replace(/\s+/g, "").toUpperCase())
        .filter(Boolean)
        .join(" / ") || null;
      const data = { name: cleanText(input.name), accountType: input.accountType || "COMPANY_BANK", legalEntity, accountName: cleanText(input.accountName), bankName: input.bankName ? cleanText(input.bankName) : null, accountNumber, currency, country: input.country?.trim().toUpperCase() || null, swiftCode: normalizedSwiftCode, bankAddress: input.bankAddress ? cleanText(input.bankAddress) : null, payeeAddress: input.payeeAddress ? cleanText(input.payeeAddress) : null, routingNumber: input.routingNumber?.trim() || null, bankAccountType: input.bankAccountType?.trim() || null, note: input.note?.trim() || null, payerAccountKey: input.payerAccountKey?.trim() || null, attachmentUrls: JSON.stringify(normalizeFinanceUrls(input.attachmentUrls)), isDefault: !!input.isDefault };
      if(['COMPANY_PAYER','COMPANY_BANK'].includes(input.accountType)&&input.canReceive===false&&input.canPay===false)throw new Error('公司账户至少启用一种用途');
      const linkedData = { ...data, supportedCurrencies: supportedCurrencies===undefined?undefined:JSON.stringify([...new Set(supportedCurrencies)]), sortCode:input.sortCode?.trim(), iban:input.iban?.trim().toUpperCase(), bic:input.bic?.trim().toUpperCase(), beneficiary:input.beneficiary?.trim(), canReceive: input.canReceive, canPay: input.canPay,
        attachmentUrls: input.attachmentUrls === undefined ? undefined : data.attachmentUrls,
        isDefault: input.isDefault === undefined ? undefined : data.isDefault,
        payerAccountKey: input.payerAccountKey === undefined ? undefined : data.payerAccountKey,
        ...(input.legalEntityKey !== undefined ? { legalEntityKey } : {}),
        ...(input.accountHolderType !== undefined ? { accountHolderType: holderType } : {}),
        ...(input.accountHolderMobile !== undefined ? { accountHolderMobile: holderMobile } : {}),
        ...(input.accountHolderEmail !== undefined ? { accountHolderEmail: holderEmail } : {}) };
      return input.id ? tx.financeAccountProfile.update({ where: { id: input.id }, data: linkedData }) : tx.financeAccountProfile.create({ data: { ...linkedData, profileNo: refNo("ACC"), createdById: session.userId } });
    });
    revalidatePath("/finance/workbench"); return { ok: true, id: saved.id };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "保存财务账户失败。" }; }
}

export async function createSupplierAndPaymentRequest(input: { payeeMode?: 'PROFILE'|'NONE'|'PAYONEER'; reviewerId?: string; supplierName: string; supplierType: string; country?: string; accountName: string; bankName?: string; accountNumber: string; swiftCode?: string; payeeAccountProfileId?: string; payerEntity?: string; payerAccountKey?: string; payerAccountProfileId?: string; reason: string; currency: string; amount: number; scheduledAt?: string; relatedInvoiceId?: string; relatedReceiptId?: string; invoiceUrls?: string | string[]; attachmentUrls?: string[]; note?: string }) {
  try {
    const session = await requireSession(); await requireFeaturePermission(session, "finance.payment_requests", "EDIT");
    const amount = round(Number(input.amount)); if (!input.supplierName.trim() || !input.accountName.trim() || !input.reason.trim() || !Number.isFinite(amount) || amount <= 0) return { ok: false, error: "请完整填写收款对象、付款事由和有效金额。" };
    if (input.reviewerId === session.userId && session.role !== "ADMIN") return { ok: false, error: "非管理员申请人不能选择自己作为审核人。" };
    if (!input.payerAccountProfileId) return { ok: false, error: "付款主体和付款账户必须从统一财务账户目录选择。" };
    const result = await prisma.$transaction(async (tx) => {
      const payer = await tx.financeAccountProfile.findFirst({ where: { id: input.payerAccountProfileId } });
      if (!payer) throw new Error("付款账户不存在，请重新选择。");
      assertPaymentAccountEligible(payer,{currency:input.currency,payerEntity:input.payerEntity});
      if (!["COMPANY_PAYER", "COMPANY_BANK"].includes(payer.accountType)) throw new Error("付款账户必须选择已启用的公司账户。");
      const mode=input.payeeMode??(input.payeeAccountProfileId?'PROFILE':'NONE');
      if(!['PROFILE','NONE','PAYONEER'].includes(mode))throw new Error('请选择有效的收款方式。');
      if(mode==='PROFILE'&&!input.payeeAccountProfileId)throw new Error('请选择系统已有收款账户。');
      if(mode!=='PROFILE'&&input.payeeAccountProfileId)throw new Error('手填收款方式不可同时关联系统账户。');
      const payee = mode==='PROFILE' ? await tx.financeAccountProfile.findFirst({ where: { id: input.payeeAccountProfileId, status: "ACTIVE" } }) : null;
      if (input.payeeAccountProfileId && !payee) throw new Error("所选收款账户不存在或已停用，请重新选择。");
      const accountName = payee?.accountName ?? cleanText(input.accountName);
      const accountNumber = payee?.accountNumber ?? '';
      const bankName = payee?.bankName ?? null;
      const swiftCode = payee?.swiftCode ?? null;
      if (!accountName) throw new Error("请填写收款对象或选择收款账户。");
      const requestType = (input.supplierType || "SUPPLIER").toUpperCase();
      if (payee && !isPayeeCategoryAllowed(requestType, payee.accountType)) throw new Error("所选收款账户分类与付款分类不匹配，请重新选择对应类别的收款账户。");
      if (["CHANNEL", "AFFILIATE"].includes(requestType)) {
        await validateOptionalPaymentReferences(tx, input.relatedInvoiceId, input.relatedReceiptId);
      }
      const supplierName = cleanText(input.supplierName);
      let supplier = await tx.supplier.findFirst({ where: { name: supplierName, type: requestType, status: "ACTIVE" }, select: { id: true } });
      if (!supplier) supplier = await tx.supplier.create({ data: { supplierNo: refNo("SUP"), name: supplierName, type: requestType, country: input.country?.trim().toUpperCase() || null, ...(accountNumber ? { bankAccounts: { create: { accountName, bankName, accountNumber, country: input.country?.trim().toUpperCase() || null, currency: cleanCurrency(input.currency), swiftCode, isDefault: true } } } : {}) }, select: { id: true } });
      const payeeDetails = {...createPayeeSnapshot(payee ?? { name: supplierName, accountName, bankName, accountNumber:mode==='PROFILE'?accountNumber:'', swiftCode, country: input.country?.trim() || null, currency: cleanCurrency(input.currency) }),paymentMethod:mode};
      const created = await tx.paymentRequest.create({ data: { requestNo: refNo("PAY"), applicantId: session.userId, supplierId: supplier.id, requestType, payerEntity: payer.legalEntity, originalPayerSnapshot: JSON.stringify(payer), payerAccountKey: payer.payerAccountKey ?? payer.id, payeeSnapshot: JSON.stringify({ ...payeeDetails, payeeProfileId: payee?.id ?? null, payerProfileId: payer.id, payerAccountName: payer.accountName, payerAccountNumber: payer.accountNumber }), reason: cleanText(input.reason), currency: cleanCurrency(input.currency), amount, scheduledAt: input.scheduledAt ? new Date(`${input.scheduledAt}T00:00:00`) : null, relatedInvoiceId: input.relatedInvoiceId || null, relatedReceiptId: input.relatedReceiptId || null, note: input.note?.trim() || null, items: { create: { description: cleanText(input.reason), amount, currency: cleanCurrency(input.currency), invoiceUrls: JSON.stringify(normalizeFinanceUrls(input.invoiceUrls)) } } }, select: { id: true } });
      const reviewer = await createTwoStageFinanceApproval(tx, "PAYMENT_REQUEST", created.id, input.reviewerId);
      if(reviewer.reviewRequired)await tx.reminder.create({ data: { title: `待审核付款申请：${created.id}`, content: `${supplierName}的付款申请等待你审核。\n[[href:/finance/workbench?mainTab=PAYMENT&focusRequest=${created.id}]]`, remindDate: new Date(), type: "PAYMENT_REVIEW", targetId: reviewer.id, createdById: session.userId } });
      await linkFinanceRequestAttachments(tx,'PAYMENT_REQUEST',created.id,session.userId,input.attachmentUrls,normalizeFinanceUrls(input.invoiceUrls));
      await captureFinanceRevision(tx,'PAYMENT_REQUEST',created.id,session.userId);
      await recordFinanceEvent(tx,'PAYMENT_REQUEST',created.id,session.userId,'SUBMIT','提交付款申请');
      return created;
    });
    revalidatePath("/finance/workbench"); return { ok: true, id: result.id };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "提交付款申请失败。" }; }
}

export async function createExpenseClaim(input: { reviewerId?: string; reimbursementEntity: string; currency: string; accountName: string; accountNumber: string; note?: string; attachmentUrls?: string[]; items: Array<{ description: string; expenseType: string; expenseDate: string; amount: number; invoiceTitle?: string; invoiceNumber?: string; invoiceUrls?: string | string[]; remark?: string }> }) {
  try {
    const session = await requireSession(); await requireFeaturePermission(session, "finance.expenses", "EDIT");
    if (!input.reimbursementEntity.trim() || !input.accountName.trim() || !input.accountNumber.trim() || !input.items.length) return { ok: false, error: "请完整填写报销主体、收款账户和费用明细。" };
    if (input.reviewerId === session.userId && session.role !== "ADMIN") return { ok: false, error: "非管理员申请人不能选择自己作为审核人。" };
    const items = input.items.map((item, sortOrder) => { const amount = round(Number(item.amount)); if (!item.description.trim() || !item.expenseType || !item.expenseDate || amount <= 0) throw new Error("请完整填写每条费用明细。"); return { ...item, amount, sortOrder }; });
    const totalAmount = round(items.reduce((sum, item) => sum + item.amount, 0));
    const claim = await prisma.$transaction(async (tx) => {
      const created = await tx.expenseClaim.create({ data: { claimNo: refNo("EXP"), employeeId: session.userId, reimbursementEntity: cleanText(input.reimbursementEntity), currency: cleanCurrency(input.currency), totalAmount, payeeSnapshot: JSON.stringify({ accountName: cleanText(input.accountName), accountNumber: input.accountNumber.replace(/\s+/g, "") }), note: input.note?.trim() || null, items: { create: items.map((item) => ({ description: cleanText(item.description), expenseType: item.expenseType, expenseDate: new Date(`${item.expenseDate}T00:00:00`), currency: cleanCurrency(input.currency), amount: item.amount, invoiceTitle: item.invoiceTitle ? cleanText(item.invoiceTitle) : null, invoiceNumber: item.invoiceNumber?.replace(/\s+/g, "").toUpperCase() || null, invoiceUrls: JSON.stringify(normalizeFinanceUrls(item.invoiceUrls)), remark: item.remark?.trim() || null, sortOrder: item.sortOrder })) } }, select: { id: true } });
      const reviewer = await createTwoStageFinanceApproval(tx, "EXPENSE_CLAIM", created.id, input.reviewerId);
      if(reviewer.reviewRequired)await tx.reminder.create({ data: { title: `待审核费用报销：${created.id}`, content: `${cleanText(input.reimbursementEntity)}的费用报销等待你审核。\n[[href:/finance/workbench?mainTab=PAYMENT&focusRequest=${created.id}]]`, remindDate: new Date(), type: "EXPENSE_REVIEW", targetId: reviewer.id, createdById: session.userId } });
      await linkFinanceRequestAttachments(tx,'EXPENSE_CLAIM',created.id,session.userId,input.attachmentUrls,items.flatMap(item=>normalizeFinanceUrls(item.invoiceUrls)));
      await captureFinanceRevision(tx,'EXPENSE_CLAIM',created.id,session.userId);
      await recordFinanceEvent(tx,'EXPENSE_CLAIM',created.id,session.userId,'SUBMIT','提交费用报销');
      return created;
    });
    revalidatePath("/finance/workbench"); return { ok: true, id: claim.id };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "提交报销失败。" }; }
}

export async function decideFinanceRequest(entityType: "BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM", id: string, action: "APPROVE" | "REJECT" | "PAID", details?: string | { comment?: string; proofUrls?: string[]; transactionNo?: string; paidAt?: string; actualPayerAccountId?: string; accountCorrectionReason?: string }) {
  try {
    const session = await requireSession();
    const ownPayment = action==='PAID' && entityType==='PAYMENT_REQUEST' && (await prisma.paymentRequest.findUnique({where:{id},select:{applicantId:true}}))?.applicantId===session.userId;
    await requireFeaturePermission(
      session,
      entityType === "BILLING_REQUEST"
        ? "finance.billing_requests"
        : entityType === "EXPENSE_CLAIM"
          ? "finance.expenses"
          : action === "PAID"
            ? ownPayment ? "finance.payment_requests" : "finance.payments"
            : "finance.payment_requests",
      ownPayment ? "EDIT" : action === "PAID" ? "MANAGE" : "EDIT",
    );
    const comment = typeof details === "string" ? details.trim() : details?.comment?.trim() || "";
    if (action === "REJECT" && !comment) return { ok: false, error: "驳回必须填写原因。" };
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const entity = entityType === "BILLING_REQUEST"
        ? await tx.billingRequest.findUnique({ where: { id }, select: { applicantId: true, status: true } })
        : entityType === "PAYMENT_REQUEST"
          ? await tx.paymentRequest.findUnique({ where: { id }, select: { applicantId: true, status: true } })
          : await tx.expenseClaim.findUnique({ where: { id }, select: { employeeId: true, status: true } }).then((row) => row ? ({ applicantId: row.employeeId, status: row.status }) : null);
      if (!entity) throw new Error("申请不存在。");
      if(action === "PAID" && entityType === "PAYMENT_REQUEST" && entity.applicantId !== session.userId) await requireFeaturePermission(session,"finance.payments","MANAGE");
      if (!(action === "PAID" && entityType === "PAYMENT_REQUEST") && entity.applicantId === session.userId && session.role !== "ADMIN") throw new Error("非管理员申请人不得审核或执行自己的申请。");
      if (action === "REJECT" && ["APPROVED", "PROCESSING"].includes(entity.status)) {
        const returned = await tx.financeApprovalStep.updateMany({ where: { entityType, entityId: id, stepNo: 2, status: "PENDING" }, data: { status: "REJECTED", operatorId: session.userId, comment, actedAt: now } });
        if (returned.count !== 1) throw new Error("财务处理步骤已被处理，请刷新后重试。");
        const update = { status: "REJECTED", rejectionReason: comment };
        const changed = entityType === "BILLING_REQUEST"
          ? await tx.billingRequest.updateMany({ where: { id, status: "PROCESSING" }, data: update })
          : entityType === "PAYMENT_REQUEST"
            ? await tx.paymentRequest.updateMany({ where: { id, status: "APPROVED" }, data: update })
            : await tx.expenseClaim.updateMany({ where: { id, status: "APPROVED" }, data: update });
        if (changed.count !== 1) throw new Error("申请状态已变化，退回未写入。");
        await tx.reminder.create({ data: { title: "财务申请已退回", content: `你的申请已由财务退回：${comment}\n[[href:/finance/workbench?${entityType === "BILLING_REQUEST" ? `focusBillingRequest=${id}` : `mainTab=PAYMENT&focusRequest=${id}`}]]`, remindDate: now, type: "FINANCE_RESULT", targetId: entity.applicantId, createdById: session.userId } });
        await recordFinanceEvent(tx,entityType,id,session.userId,'FINANCE_REJECT',comment,entity.status,'REJECTED');
        return;
      }
      if (action === "APPROVE" || action === "REJECT") {
        if (entity.status !== "SUBMITTED") throw new Error("仅待初审申请可以审批，当前状态已变化，请刷新。");
        const assignedStep = await tx.financeApprovalStep.findUnique({
          where: { entityType_entityId_stepNo: { entityType, entityId: id, stepNo: 1 } },
          select: { assigneeId: true },
        });
        if (!assignedStep?.assigneeId) throw new Error("该申请尚未设置审核人。");
        if (session.userId !== assignedStep.assigneeId) throw new Error("仅该申请指定的审核人可以执行初审。");
        const step = await tx.financeApprovalStep.updateMany({ where: { entityType, entityId: id, stepNo: 1, assigneeId: session.userId, status: "PENDING" }, data: { status: action === "REJECT" ? "REJECTED" : "APPROVED", operatorId: session.userId, comment: comment || null, actedAt: now } });
        if (step.count !== 1) throw new Error("初审步骤已被处理，请勿重复提交。");
        const reminderType = entityType === "BILLING_REQUEST" ? "BILLING_REVIEW" : entityType === "PAYMENT_REQUEST" ? "PAYMENT_REVIEW" : "EXPENSE_REVIEW";
        await tx.reminder.updateMany({ where: { targetId: session.userId, type: reminderType, content: { contains: id }, deletedAt: null }, data: { isRead: true } });
        const expected = { id, status: "SUBMITTED" };
        const update = action === "REJECT" ? { status: "REJECTED", rejectionReason: comment } : entityType === "BILLING_REQUEST" ? { status: "SUBMITTED" } : { status: "APPROVED", approvedById: session.userId, approvedAt: now };
        const changed = entityType === "BILLING_REQUEST" ? await tx.billingRequest.updateMany({ where: expected, data: update }) : entityType === "PAYMENT_REQUEST" ? await tx.paymentRequest.updateMany({ where: expected, data: update }) : await tx.expenseClaim.updateMany({ where: expected, data: update });
        if (changed.count !== 1) throw new Error("申请状态已变化，审批未写入。");
        await tx.reminder.create({ data: { title: action === "APPROVE" ? "财务申请审核通过" : "财务申请已退回", content: `${action === "APPROVE" ? "你的申请已审核通过。" : `你的申请已被退回：${comment}`}\n[[href:/finance/workbench?${entityType === "BILLING_REQUEST" ? `focusBillingRequest=${id}` : `mainTab=PAYMENT&focusRequest=${id}`}]]`, remindDate: now, type: "FINANCE_RESULT", targetId: entity.applicantId, createdById: session.userId } });
        await recordFinanceEvent(tx,entityType,id,session.userId,action,comment,entity.status,update.status);
      } else {
        if (entityType === "BILLING_REQUEST") throw new Error("开票申请不能执行付款操作。");
        if (entity.status !== "APPROVED") throw new Error("仅审核通过或按配置免审的待付款申请可以付款。");
        let actualPaymentAmount:number|undefined;
        if(entityType==='PAYMENT_REQUEST') {
          const user=await tx.user.findUnique({where:{id:session.userId},select:{status:true,role:true}});if(!user||user.status!=='APPROVED'||!['ADMIN','USER'].includes(user.role))throw new Error('仅启用内部账号可确认付款');
          const payment=await tx.paymentRequest.findUniqueOrThrow({where:{id}});
          if(await tx.paymentException.count({where:{paymentRequestId:id,status:'PENDING'}}))throw new Error('请先处理待确认付款异常');
          actualPaymentAmount=payment.returnedAmount>0?payment.returnedAmount:payment.amount;
          await archivePaymentProofs(tx,id,payment.paymentProofUrls,session.userId,'SUPERSEDED_PAYMENT_PROOF',normalizeFinanceUrls(typeof details==='string'?details:details?.proofUrls));
          const old=JSON.parse(payment.payeeSnapshot||'{}');
          const actualSnapshot=JSON.parse(payment.actualPayerSnapshot||'{}'),originalSnapshot=JSON.parse(payment.originalPayerSnapshot||'{}');
          let baselinePayerId=[actualSnapshot.id,originalSnapshot.id,old.payerProfileId].find(value=>typeof value==='string'&&value.trim()) as string|undefined;
          const payerId=typeof details==='string'?undefined:details?.actualPayerAccountId?.trim();
          if(!baselinePayerId&&payment.payerAccountKey){
            const legacyMatches=await tx.financeAccountProfile.findMany({where:{accountType:{in:['COMPANY_BANK','COMPANY_PAYER']},OR:[{id:payment.payerAccountKey},{payerAccountKey:payment.payerAccountKey}]},select:{id:true},take:2});
            if(legacyMatches.length===1)baselinePayerId=legacyMatches[0].id;
            else if(legacyMatches.length>1&&!payerId)throw Error('历史付款账户对应多个公司账户，请明确选择实际付款账户');
          }
          const payer=await tx.financeAccountProfile.findFirst({where:{id:payerId||baselinePayerId||'missing'}});
          assertPaymentAccountEligible(payer,{currency:payment.currency,payerEntity:payment.payerEntity});if(!payer)throw Error('付款账户不存在');
          if(payerId&&baselinePayerId&&payerId!==baselinePayerId&&!(typeof details!=='string'&&details?.accountCorrectionReason?.trim()))throw new Error('修改实际付款账户必须填写原因');
          await tx.financeAuditLog.create({data:{entityType:'PAYMENT_REQUEST',entityId:id,actorId:session.userId,action:payment.returnedAmount>0?'SUPPLEMENT_PAYMENT':'PAYMENT_EXECUTION',note:typeof details==='string'?null:details?.accountCorrectionReason,metadata:JSON.stringify({paidAmount:actualPaymentAmount,currency:payment.currency,originalAmount:payment.amount,actualPayerAccountId:payer.id})}});
          await captureFinanceRevision(tx,'PAYMENT_REQUEST',id,session.userId);
          await tx.paymentRequest.update({where:{id},data:{actualPayerSnapshot:JSON.stringify(payer),returnedAmount:0,version:{increment:1}}});
        }
        const proofUrls = normalizeFinanceUrls(typeof details === "string" ? details : details?.proofUrls);
        const transactionNo = typeof details === "string" ? "" : details?.transactionNo?.trim() || "";
        const paidAtText = typeof details === "string" ? "" : details?.paidAt?.trim() || "";
        if (!proofUrls.length || !transactionNo || !/^\d{4}-\d{2}-\d{2}$/.test(paidAtText)) throw new Error("付款必须填写付款日期、交易流水号并上传至少一份付款凭证。");
        const paidAt = new Date(`${paidAtText}T00:00:00.000Z`);
        const step = await tx.financeApprovalStep.updateMany({ where: { entityType, entityId: id, stepNo: 2, status: "PENDING" }, data: { status: "APPROVED", operatorId: session.userId, comment: comment || null, actedAt: now } });
        if (step.count !== 1) throw new Error("付款步骤已被处理，请勿重复提交。");
        const expected = { id, status: "APPROVED" };
        const changed = entityType === "PAYMENT_REQUEST" ? await tx.paymentRequest.updateMany({ where: expected, data: { status: "PAID", paidById: session.userId, paidAt, transactionNo, paymentProofUrls: JSON.stringify(proofUrls) } }) : await tx.expenseClaim.updateMany({ where: expected, data: { status: "PAID", paidAt, paymentProofUrls: JSON.stringify(proofUrls) } });
        if (changed.count !== 1) throw new Error("申请状态已变化，付款未写入。");
        await tx.financeAttachment.createMany({ data: proofUrls.map(fileUrl => ({ entityType, entityId: id, attachmentType: "PAYMENT_PROOF", fileUrl, uploadedById: session.userId })) });
        await tx.reminder.create({ data: { title: entityType === "PAYMENT_REQUEST" ? "付款已完成" : "报销已完成", content: `你的${entityType === "PAYMENT_REQUEST" ? "付款申请" : "费用报销"}已付款。${actualPaymentAmount!==undefined?`本次实际付款金额：${actualPaymentAmount.toFixed(2)}（币种见申请）。`:""}可在提交记录中查看并下载申请附件及付款凭证。\n[[href:/finance/workbench?tab=flows&${entityType === "PAYMENT_REQUEST" ? "focusPaymentRequest" : "focusExpenseClaim"}=${id}]]`, remindDate: now, type: "FINANCE_RESULT", targetId: entity.applicantId, createdById: session.userId } });
        await recordFinanceEvent(tx,entityType,id,session.userId,'PAID',comment,entity.status,'PAID');
      }
    });
    revalidatePath("/finance/workbench"); return { ok: true };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "操作失败。" }; }
}

export async function batchDecideFinanceRequests(input: { entityType: "BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM"; ids: string[]; action: "APPROVE" | "REJECT"; comment?: string }) {
  const ids = [...new Set(input.ids.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return { ok: false, error: "请先选择申请记录。" };
  if (ids.length > 100) return { ok: false, error: "单次最多处理 100 条申请。" };
  if (input.action === "REJECT" && !input.comment?.trim()) return { ok: false, error: "批量退回必须填写原因。" };
  for (const id of ids) {
    const result = await decideFinanceRequest(input.entityType, id, input.action, input.comment);
    if (!result.ok) return { ok: false, error: `处理到第 ${ids.indexOf(id) + 1} 条时失败：${result.error}` };
  }
  return { ok: true, count: ids.length };
}

export async function cancelFinanceRequests(input: { records: Array<{ id: string; entityType: "PAYMENT_REQUEST" | "EXPENSE_CLAIM" }>; reason: string }) {
  try {
    const session = await requireSession();
    if (session.role !== "ADMIN") return { ok: false, error: "仅管理员可以删除申请。" };
    const records = input.records.filter((row) => row.id);
    const reason = input.reason.trim();
    if (!records.length) return { ok: false, error: "请先选择申请记录。" };
    if (reason.length < 2) return { ok: false, error: "请填写删除原因。" };
    await prisma.$transaction(async (tx) => {
      for (const record of records) {
        const row = record.entityType === "PAYMENT_REQUEST"
          ? await tx.paymentRequest.findUnique({ where: { id: record.id }, select: { status: true, applicantId: true, paymentProofUrls: true } })
          : await tx.expenseClaim.findUnique({ where: { id: record.id }, select: { status: true, employeeId: true, paymentProofUrls: true } }).then((item) => item ? ({ status: item.status, applicantId: item.employeeId, paymentProofUrls: item.paymentProofUrls }) : null);
        if (!row) throw new Error("申请不存在。");
        if (!["SUBMITTED", "REJECTED"].includes(row.status)) throw new Error("只有待审核或已退回且未产生付款事实的申请可以删除。");
        if (normalizeFinanceUrls(row.paymentProofUrls).length) throw new Error("已有付款凭证的申请不能删除。");
        if (record.entityType === "PAYMENT_REQUEST") await tx.paymentRequest.update({ where: { id: record.id }, data: { status: "CANCELLED", rejectionReason: reason } });
        else await tx.expenseClaim.update({ where: { id: record.id }, data: { status: "CANCELLED", rejectionReason: reason } });
        await tx.financeApprovalStep.updateMany({ where: { entityType: record.entityType, entityId: record.id, status: "PENDING" }, data: { status: "SKIPPED", operatorId: session.userId, comment: reason, actedAt: new Date() } });
        await tx.financeAuditLog.create({ data: { entityType: record.entityType, entityId: record.id, action: "ADMIN_DELETE", fromStatus: row.status, toStatus: "CANCELLED", actorId: session.userId, note: reason } });
        await tx.reminder.create({ data: { title: "财务申请已删除", content: `你的申请已由管理员删除：${reason}\n[[href:/finance/workbench?mainTab=PAYMENT&focusRequest=${record.id}]]`, remindDate: new Date(), type: "FINANCE_RESULT", targetId: row.applicantId, createdById: session.userId } });
      }
    });
    revalidatePath("/finance/workbench");
    return { ok: true, count: records.length };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "删除申请失败。" }; }
}
