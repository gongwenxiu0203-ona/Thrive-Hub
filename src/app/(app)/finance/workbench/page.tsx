import { receivableFxSnapshot } from "@/lib/receivableFxSnapshot";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { hasPermissionLevel } from "@/lib/permissionGuard";
import { resolveUserPermission } from "@/lib/permissionResolver";
import { isStaff } from "@/lib/permissions";
import { financePayeeDetails } from "@/lib/financePayee";
import { paymentTypeLabel } from "@/lib/financePaymentLabels";
import { companyAccountChoices, companyAccountEntityKey } from "@/lib/companyAccounts";
import { FinanceWorkbenchClient } from "./FinanceWorkbenchClient";
import { resolveDomesticBillingDetails } from "@/lib/domesticBillingDetails";
import { FinanceFlowHub, type ProfileCategory } from "./FinanceFlowHub";
import { resolveFinancePoliciesForDisplay } from "@/lib/financeApproval";
import { UnifiedFinancePanel } from "./UnifiedFinancePanel";
import { FinanceWorkspaceSections } from "./FinanceWorkspaceSections";
import {
  INVOICE_BANK_ACCOUNTS,
  invoiceBankAccountForKey,
} from "@/lib/invoiceBankAccounts";

export const dynamic = "force-dynamic";
export const metadata = { title: "财务工作台 · Thraive" };

const BILLING_PAGE_SIZE = 50;
const BILLING_PAGE_SIZE_MAX = 100;
const BILLING_SCOPES = ["all", "related", "applied", "reviewed", "to_review"] as const;
const BILLING_STATUSES = ["ALL", "SUBMITTED", "PROCESSING", "PARTIAL", "COMPLETED", "REJECTED", "WITHDRAWN", "CANCELLED"] as const;
type BillingScope = (typeof BILLING_SCOPES)[number];

function positiveInteger(value: string | undefined, fallback: number, max: number) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

function billingScope(value: string | undefined, fallback: BillingScope): BillingScope {
  return BILLING_SCOPES.includes(value as BillingScope)
    ? (value as BillingScope)
    : fallback;
}

function dateAtStart(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  if (
    year < 1000 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate()
  ) return undefined;
  const date = new Date(`${value}T00:00:00+08:00`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function dateAfterEnd(value: string | undefined) {
  const date = dateAtStart(value);
  if (!date) return undefined;
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

function auditMetadata(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseStringList(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed))
      return parsed
        .map(String)
        .map((item) => item.trim())
        .filter(Boolean);
  } catch {
    // Legacy contract values are commonly comma-separated strings.
  }
  return value
    .split(/[,，、;；\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function contractInvoiceAccounts(value: string | null | undefined) {
  const linked = parseStringList(value)
    .map(invoiceBankAccountForKey)
    .filter(
      (account): account is NonNullable<typeof account> => Boolean(account),
    );
  return linked.length ? linked : Object.values(INVOICE_BANK_ACCOUNTS);
}

export default async function FinanceWorkbenchPage({
  searchParams,
}: {
  searchParams: Promise<{
    focusBillingRequest?: string;
    billingPage?: string;
    billingPageSize?: string;
    billingStatus?: string;
    billingFrom?: string;
    billingTo?: string;
    billingApplicant?: string;
    billingReviewer?: string;
    billingScope?: string;
    arStatus?: string;
    arPage?: string;
    arPageSize?: string;
    arMonth?: string;
    arCustomer?: string;
    arScope?: string;
  }>;
}) {
  const session = await requireSession();
  const receivingAccounts = await companyAccountChoices();
  const params = await searchParams;
  const focusedBillingRequestId = params.focusBillingRequest;
  if (!isStaff(session.role)) redirect("/finance");
  const [invoicePermission, receivablePermission, channelPermission, paymentPermission, expensePermission, profilePermission, paymentProcessingPermission] =
    await Promise.all([
      resolveUserPermission(session.userId, "finance.billing_requests"),
      resolveUserPermission(session.userId, "finance.receivables"),
      resolveUserPermission(session.userId, "finance.channel_reconciliation"),
      resolveUserPermission(session.userId, "finance.payment_requests"),
      resolveUserPermission(session.userId, "finance.expenses"),
      resolveUserPermission(session.userId, "finance.profiles"),
      resolveUserPermission(session.userId, "finance.payments"),
    ]);
  const canViewBilling =
    hasPermissionLevel(invoicePermission, "READ") ||
    hasPermissionLevel(receivablePermission, "READ");
  const canViewChannel = hasPermissionLevel(channelPermission, "READ") || hasPermissionLevel(paymentPermission, "READ") || hasPermissionLevel(expensePermission, "READ");
  const canManageBilling = hasPermissionLevel(invoicePermission, "MANAGE");
  if (!canViewBilling && !canViewChannel) redirect("/finance");
  const requestedBillingPage = positiveInteger(params.billingPage, 1, Number.MAX_SAFE_INTEGER);
  const billingPageSize = positiveInteger(
    params.billingPageSize,
    BILLING_PAGE_SIZE,
    BILLING_PAGE_SIZE_MAX,
  );
  const selectedBillingScope = billingScope(
    params.billingScope,
    "all",
  );
  const submittedFrom = dateAtStart(params.billingFrom);
  const submittedBefore = dateAfterEnd(params.billingTo);

  const scopeStepWhere: Prisma.FinanceApprovalStepWhereInput | null =
    selectedBillingScope === "related"
      ? {
          entityType: "BILLING_REQUEST",
          OR: [{ assigneeId: session.userId }, { operatorId: session.userId }],
        }
      : selectedBillingScope === "reviewed"
        ? {
            entityType: "BILLING_REQUEST",
            stepNo: 1,
            operatorId: session.userId,
            actedAt: { not: null },
          }
        : selectedBillingScope === "to_review"
          ? {
              entityType: "BILLING_REQUEST",
              stepNo: 1,
              assigneeId: session.userId,
              status: "PENDING",
            }
          : null;
  const [scopeSteps, reviewerSteps, readyBillingSteps] = await Promise.all([
    scopeStepWhere
      ? prisma.financeApprovalStep.findMany({
          where: scopeStepWhere,
          select: { entityId: true },
          distinct: ["entityId"],
        })
      : Promise.resolve([]),
    params.billingReviewer
      ? prisma.financeApprovalStep.findMany({
          where: {
            entityType: "BILLING_REQUEST",
            stepNo: 1,
            assigneeId: params.billingReviewer,
          },
          select: { entityId: true },
          distinct: ["entityId"],
        })
      : Promise.resolve([]),
    canViewBilling
      ? prisma.financeApprovalStep.findMany({
          where: {
            entityType: "BILLING_REQUEST",
            stepNo: 1,
            status: { in: ["APPROVED", "SKIPPED"] },
          },
          select: { entityId: true },
          distinct: ["entityId"],
        })
      : Promise.resolve([]),
  ]);
  const scopeEntityIds = scopeSteps.map((step) => step.entityId);
  const reviewerEntityIds = reviewerSteps.map((step) => step.entityId);
  const readyBillingEntityIds = readyBillingSteps.map((step) => step.entityId);
  const effectiveBillingStatus = focusedBillingRequestId
    ? "ALL"
    : BILLING_STATUSES.includes(
          params.billingStatus as (typeof BILLING_STATUSES)[number],
        )
      ? params.billingStatus!
      : "SUBMITTED";
  const statusWhereFor = (status: string): Prisma.BillingRequestWhereInput =>
    status === "PARTIAL"
      ? {
          status: "PROCESSING",
          invoices: { some: { deletedAt: null, status: "ISSUED" } },
        }
      : status === "PROCESSING"
        ? {
            OR: [
              { status: "SUBMITTED", id: { in: readyBillingEntityIds } },
              {
                status: "PROCESSING",
                invoices: { none: { deletedAt: null, status: "ISSUED" } },
              },
            ],
          }
        : status === "SUBMITTED"
          ? { status: "SUBMITTED", id: { notIn: readyBillingEntityIds } }
        : status !== "ALL"
          ? { status }
          : {};
  const billingBaseFilters: Prisma.BillingRequestWhereInput[] = [
    params.billingApplicant ? { applicantId: params.billingApplicant } : {},
    submittedFrom || submittedBefore
      ? {
          submittedAt: {
            ...(submittedFrom ? { gte: submittedFrom } : {}),
            ...(submittedBefore ? { lt: submittedBefore } : {}),
          },
        }
      : {},
    params.billingReviewer ? { id: { in: reviewerEntityIds } } : {},
    selectedBillingScope === "applied"
      ? { applicantId: session.userId }
      : selectedBillingScope === "related"
        ? {
            OR: [
              { applicantId: session.userId },
              { id: { in: scopeEntityIds } },
            ],
          }
        : selectedBillingScope === "reviewed" || selectedBillingScope === "to_review"
          ? { id: { in: scopeEntityIds } }
          : {},
  ];
  const billingWhere: Prisma.BillingRequestWhereInput = focusedBillingRequestId
    ? { id: focusedBillingRequestId }
    : {
        AND: [
          statusWhereFor(effectiveBillingStatus),
          ...billingBaseFilters,
        ],
      };
  const countStatuses = ["SUBMITTED", "PROCESSING", "PARTIAL", "COMPLETED", "REJECTED", "WITHDRAWN", "ALL"] as const;
  const focusedBillingTotal = canViewBilling && focusedBillingRequestId
    ? await prisma.billingRequest.count({ where: billingWhere })
    : 0;
  const billingStatusCountValues = canViewBilling && !focusedBillingRequestId
    ? await Promise.all(countStatuses.map((status) => prisma.billingRequest.count({
        where: { AND: [statusWhereFor(status), ...billingBaseFilters] },
      })))
    : countStatuses.map((status) => status === effectiveBillingStatus ? focusedBillingTotal : 0);
  const billingStatusCounts = Object.fromEntries(
    countStatuses.map((status, index) => [status, billingStatusCountValues[index]]),
  );
  const billingTotal = billingStatusCounts[effectiveBillingStatus] ?? 0;
  const billingPageCount = Math.max(1, Math.ceil(billingTotal / billingPageSize));
  const billingPage = Math.min(requestedBillingPage, billingPageCount);
  const arStatus = params.arStatus === "paid" ? "paid" : "open";
  const arMonth = /^\d{4}-\d{2}$/.test(params.arMonth ?? "")
    ? params.arMonth!
    : "";
  const arMonthStart = arMonth ? dateAtStart(`${arMonth}-01`) : undefined;
  const arMonthEnd = arMonth
    ? (() => {
        const [year, month] = arMonth.split("-").map(Number);
        const nextYear = month === 12 ? year + 1 : year;
        const nextMonth = month === 12 ? 1 : month + 1;
        return dateAtStart(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`);
      })()
    : undefined;
  const requestedArPage = positiveInteger(params.arPage, 1, Number.MAX_SAFE_INTEGER);
  const arPageSize = positiveInteger(params.arPageSize, 50, BILLING_PAGE_SIZE_MAX);
  const arScope = params.arScope === "mine" ? "mine" : "all";
  const arCustomer = params.arCustomer?.trim() || "";
  const receivableWhere: Prisma.AccountsReceivableWhereInput = {
    status: arStatus === "paid"
      ? "PAID"
      : { in: ["NOT_DUE", "PARTIAL", "OVERDUE"] },
    invoices: { some: { deletedAt: null, status: "ISSUED" } },
    ...(arCustomer ? { customerId: arCustomer } : {}),
    ...(arScope === "mine" ? { invoices: {
      some: { deletedAt: null, status: "ISSUED", billingRequest: { applicantId: session.userId } },
      none: { deletedAt: null, status: "ISSUED", OR: [{ billingRequestId: null }, { billingRequest: { applicantId: { not: session.userId } } }] },
    } } : {}),
    ...(arMonthStart && arMonthEnd
      ? { dueDate: { gte: arMonthStart, lt: arMonthEnd } }
      : {}),
  };
  const receivableTotal = canViewBilling
    ? await prisma.accountsReceivable.count({ where: receivableWhere })
    : 0;
  const arPageCount = Math.max(1, Math.ceil(receivableTotal / arPageSize));
  const arPage = Math.min(requestedArPage, arPageCount);
  const [
    billingRequests,
    receivables,
    receipts,
    channelPeriods,
    payableExceptions,
  ] = await Promise.all([
    canViewBilling
      ? prisma.billingRequest.findMany({
          where: billingWhere,
          include: {
            customer: { select: { brandName: true } },
            applicant: { select: { id: true, name: true } },
            lines: {
              select: {
                id: true,
                requestedAmount: true,
                feeType: true,
                currency: true,
                reconciliation: {
                  select: {
                    contract: { select: { contractNo: true } },
                  },
                },
              },
            },
            manualItems: { select: { id: true, description: true, periodLabel: true, quantity: true, unitPrice: true, amount: true, remark: true, taxRate: true, taxAmount: true } },
            invoices: {
              where: { deletedAt: null },
              select: {
                id: true,
                invoiceNo: true,
                status: true,
                totalAmount: true,
                billingAllocations: { select: { amount: true } },
                domesticDocument: {
                  select: { invoiceNumber: true, originalFileUrl: true },
                },
              },
              orderBy: { createdAt: "desc" },
            },
          },
          orderBy: { submittedAt: "desc" },
          skip: focusedBillingRequestId ? 0 : (billingPage - 1) * billingPageSize,
          take: focusedBillingRequestId ? 1 : billingPageSize,
        })
      : Promise.resolve([]),
    canViewBilling
      ? prisma.accountsReceivable.findMany({
          where: receivableWhere,
          include: {
            customer: { select: { brandName: true } },
            invoices: {
              where: { deletedAt: null,status:'ISSUED' },
              select: {
                id: true,
                invoiceNo: true,
                domesticDocument: {
                  select: { invoiceNumber: true, originalFileUrl: true },
                },
              },
              take: 1,
            },
            receiptAllocations: {
              where: { status: "ACTIVE" },
              select: {
                allocatedAmount: true,
                receipt: { select: { receiptNo: true, receivedAt: true } },
              },
              orderBy: { createdAt: "desc" },
            },
          },
          orderBy: arStatus === "paid"
            ? [{ actualReceivedDate: "desc" }, { updatedAt: "desc" }]
            : { dueDate: "asc" },
          skip: (arPage - 1) * arPageSize,
          take: arPageSize,
        })
      : Promise.resolve([]),
    canViewBilling
      ? prisma.customerReceipt.findMany({
          where: { status: { in: ["UNALLOCATED", "PARTIAL"] } },
          include: {
            customer: { select: { brandName: true } },
            allocations: {
              where: { status: "ACTIVE" },
              select: { allocatedAmount: true },
            },
          },
          orderBy: { receivedAt: "asc" },
          take: 100,
        })
      : Promise.resolve([]),
    canViewChannel
      ? prisma.channelReconciliationPeriod.findMany({
          where: {
            payableStatus: {
              in: [
                "ELIGIBLE",
                "WAITING_FINANCE_REVIEW",
                "DOCUMENT_REJECTED",
                "WAITING_PAYMENT",
                "PARTIALLY_PAID",
              ],
            },
          },
          include: {
            reconciliation: {
              include: {
                customer: { select: { brandName: true } },
                channelUser: { select: { name: true } },
              },
            },
            payments: { where: { status: "PAID" } },
          },
          orderBy: { updatedAt: "asc" },
          take: 200,
        })
      : Promise.resolve([]),
    canViewChannel
      ? prisma.financeAuditLog.findMany({
          where: {
            entityType: "CHANNEL_PAYABLE_EXCEPTION",
            action: "AUTO_RELEASE_FAILED",
          },
          select: {
            id: true,
            entityId: true,
            note: true,
            metadata: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : Promise.resolve([]),
  ]);
  const exceptionMetadata = payableExceptions.map((row) => ({
    row,
    metadata: auditMetadata(row.metadata),
  }));
  const exceptionReconciliationIds = [
    ...new Set(
      exceptionMetadata
        .map(({ row, metadata }) =>
          String(
            metadata.reconciliationId ??
              metadata.customerReconciliationId ??
              row.entityId,
          ),
        )
        .filter(Boolean),
    ),
  ];
  const exceptionReconciliations = exceptionReconciliationIds.length
    ? await prisma.customerReconciliation.findMany({
        where: { id: { in: exceptionReconciliationIds } },
        select: {
          id: true,
          customerId: true,
          periodStart: true,
          periodEnd: true,
          customer: { select: { brandName: true } },
        },
      })
    : [];
  const exceptionReconciliationMap = new Map(
    exceptionReconciliations.map((row) => [row.id, row]),
  );
  const [financeCustomers, paymentRequests, expenseClaims, financeUsers, financeAffiliates] =
    await Promise.all([
      prisma.customer.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          brandName: true,
          billingProfiles: {
            where: { status: "ACTIVE" },
            orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
            select: {
              id: true,
              name: true,
              invoiceTitle: true,
              taxNumber: true,
              registeredAddress: true,
              registeredPhone: true,
              bankName: true,
              bankAccount: true,
              deliveryEmail: true,
              isDefault: true,
            },
          },
          contracts: {
            where: { deletedAt: null },
            select: {
              id: true,
              contractNo: true,
              partyAAddress: true,
              promoPlatform: true,
              targetSite: true,
              coopChannels: true,
              partyBBankAccounts: true,
              partyBCompany: true,
            },
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { brandName: "asc" },
      }),
      prisma.paymentRequest.findMany({
        where: {},
        include: { supplier: { select: { name: true } }, items: { orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.expenseClaim.findMany({
        where: {},
        include: { items: { orderBy: { sortOrder: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.user.findMany({ where: { status: "APPROVED", role: { in: ["ADMIN", "USER"] } }, select: { id: true, name: true, email: true, role: true }, orderBy: { name: "asc" } }),
      prisma.affiliate.findMany({
        where: { deletedAt: null },
        select: { id: true, platformAffiliateName: true, internalAffiliateName: true },
        orderBy: { platformAffiliateName: "asc" },
        take: 1000,
      }),
    ]);
  const financeUserMap = new Map(financeUsers.map((row) => [row.id, row.name]));
  const approvalPolicies = await resolveFinancePoliciesForDisplay(prisma);
  const receivableFxEvents = receivables.length ? await prisma.financeAuditLog.findMany({where:{entityType:'ACCOUNTS_RECEIVABLE',entityId:{in:receivables.map(row=>row.id)},action:'CREATE_FROM_ARCHIVED_INVOICE'},select:{entityId:true,metadata:true}}) : [];
  const domesticDetailsById = new Map(await Promise.all(billingRequests.filter(row=>row.documentType==='DOMESTIC').map(async row=>[row.id,await resolveDomesticBillingDetails(prisma,row.applicantNote,row.customerId)] as const)));
  // Personal submission history is independent of the processing workbench filters/paging.
  const [myBillingRequests,myPaymentRequests,myExpenseClaims] = await Promise.all([
    canViewBilling ? prisma.billingRequest.findMany({where:{applicantId:session.userId},include:{customer:{select:{brandName:true}},applicant:{select:{name:true}},manualItems:true,lines:{include:{reconciliation:{include:{contract:{select:{contractNo:true}}}}}},invoices:{where:{deletedAt:null},include:{domesticDocument:true},orderBy:{createdAt:'desc'}}},orderBy:{submittedAt:'desc'}}) : Promise.resolve([]),
    prisma.paymentRequest.findMany({where:{applicantId:session.userId},include:{supplier:{select:{name:true}},items:{orderBy:{sortOrder:'asc'}}},orderBy:{createdAt:'desc'}}),
    prisma.expenseClaim.findMany({where:{employeeId:session.userId},include:{items:{orderBy:{sortOrder:'asc'}}},orderBy:{createdAt:'desc'}}),
  ]);
  const visibleBillingIds = [...new Set([...billingRequests,...myBillingRequests].map((row) => row.id))];
  const visiblePaymentIds = [...new Set([...paymentRequests,...myPaymentRequests].map((row) => row.id))];
  const paymentExceptions = await prisma.paymentException.findMany({where:{paymentRequestId:{in:visiblePaymentIds}},orderBy:{createdAt:'desc'}});
  const paymentRecoveryFor = (row: {id:string;version:number;returnedAmount:number;actualPayerSnapshot:string;originalPayerSnapshot:string;payerEntity:string;currency:string}) => ({
    version:row.version,returnedAmount:row.returnedAmount,payerEntity:row.payerEntity,
    actualPayerSnapshot:row.actualPayerSnapshot,originalPayerSnapshot:row.originalPayerSnapshot,
    baselinePayerAccountId: (()=>{const record=[...paymentRequests,...myPaymentRequests].find(r=>r.id===row.id);const a=auditMetadata(row.actualPayerSnapshot),o=auditMetadata(row.originalPayerSnapshot),l=auditMetadata(record?.payeeSnapshot??'{}');const direct=[a.id,o.id,l.payerProfileId].find(v=>typeof v==='string'&&v.trim());if(direct)return String(direct);const matches=companyPaymentAccounts.filter(p=>!!record?.payerAccountKey&&(p.id===record.payerAccountKey||p.payerAccountKey===record.payerAccountKey));return matches.length===1?matches[0].id:undefined;})(),
originalPayerLabel: paymentPayerLabel(row.originalPayerSnapshot, row.id),
    actualPayerLabel: paymentPayerLabel(row.actualPayerSnapshot, row.id),
    payerEntityKey:companyAccountEntityKey({legalEntity:row.payerEntity})??undefined,
    originalPayerDetails:paymentPayerDetails(row.originalPayerSnapshot,row.id),
    actualPayerDetails:paymentPayerDetails(row.actualPayerSnapshot,row.id),
    proofHistory:requestAttachments.filter(f=>f.entityType==='PAYMENT_REQUEST'&&f.entityId===row.id&&['SUPERSEDED_PAYMENT_PROOF','VOIDED_PAYMENT_PROOF','REFUNDED_PAYMENT_PROOF'].includes(f.attachmentType)).map(f=>({url:f.fileUrl,label:f.fileUrl.split('/').pop()??'历史凭证',state:f.attachmentType==='VOIDED_PAYMENT_PROOF'?'已作废（付款失败）':f.attachmentType==='REFUNDED_PAYMENT_PROOF'?'已退款关联凭证':'已替换／作废留档'})),
    paymentExceptions:paymentExceptions.filter(e=>e.paymentRequestId===row.id).map(e=>({id:e.id,type:e.type,amount:e.amount,reason:e.reason,proofUrls:parseStringList(e.proofUrls),status:e.status,submittedById:e.submittedById,reviewedById:e.reviewedById,createdAt:e.createdAt.toISOString()})),
  });
  function paymentPayerLabel(snapshot:string,id:string){
    const record=[...paymentRequests,...myPaymentRequests].find(r=>r.id===id);
    const saved=auditMetadata(snapshot);const legacy=auditMetadata(record?.payeeSnapshot??'{}');
    const profile=companyPaymentAccounts.find(a=>a.id===(saved.id??legacy.payerProfileId)||!!record?.payerAccountKey&&(a.payerAccountKey===record.payerAccountKey||a.id===record.payerAccountKey));
    const name=saved.accountName??legacy.payerAccountName??profile?.accountName;
    const bank=saved.bankName??legacy.payerBankName??profile?.bankName;
    const number=saved.accountNumber??legacy.payerAccountNumber??profile?.accountNumber;
    return name?[name,bank,saved.currency??legacy.payerCurrency,number?`尾号 ${String(number).slice(-4)}`:null].filter(Boolean).join(' · '):'未保存原付款账户，请选择实际付款账户';
  }
  function paymentPayerDetails(snapshot:string,id:string){
    const record=[...paymentRequests,...myPaymentRequests].find(r=>r.id===id);
    const saved=auditMetadata(snapshot);const old=auditMetadata(record?.payeeSnapshot??'{}');
    const profile=companyPaymentAccounts.find(a=>a.id===(saved.id??old.payerProfileId)||!!record?.payerAccountKey&&(a.payerAccountKey===record.payerAccountKey||a.id===record.payerAccountKey));
    const hasSnapshot=!!saved.accountName;const hasEmbedded=!!old.payerAccountName;
    const value=(field:string,legacy:string)=>String((hasSnapshot?saved[field]:hasEmbedded?old[legacy]:(profile as unknown as Record<string,unknown>|undefined)?.[field])??'未记录');
    const beneficiary=value('beneficiary','payerBeneficiary');
    return [{label:'付款主体',value:record?.payerEntity??'未记录'},{label:'账户名称',value:hasSnapshot?String(saved.name??'未记录'):hasEmbedded?'原申请付款账户':profile?.name??'未记录'},{label:'户名',value:value('accountName','payerAccountName')},{label:'受益人 BENEFICIARY',value:beneficiary==='未记录'?value('accountName','payerAccountName'):beneficiary},{label:'银行名称 Bank Name',value:value('bankName','payerBankName')},{label:'账号',value:value('accountNumber','payerAccountNumber')},{label:'账户币种',value:value('currency','payerCurrency')},{label:'本单付款币种',value:record?.currency??'未记录'},{label:'SWIFT',value:value('swiftCode','payerSwiftCode')},{label:'Sort code',value:value('sortCode','payerSortCode')},{label:'路由 ABA',value:value('routingNumber','payerRoutingNumber')},{label:'IBAN',value:value('iban','payerIban')},{label:'BIC',value:value('bic','payerBic')},{label:'资料来源',value:hasSnapshot?'原操作保存的账户快照':hasEmbedded?'原申请保存的付款账户信息；未保存字段显示未记录':profile?'原申请仅关联账户，展示当前目录资料，不代表历史快照':'原申请未保存具体付款账户，无法还原，请手动选择实际付款账户'}];
  }
  const visibleExpenseIds = [...new Set([...expenseClaims,...myExpenseClaims].map((row) => row.id))];
  const historyScope = [{entityType:"BILLING_REQUEST",entityId:{in:visibleBillingIds}}, {entityType:"PAYMENT_REQUEST",entityId:{in:visiblePaymentIds}}, {entityType:"EXPENSE_CLAIM",entityId:{in:visibleExpenseIds}}];
  const [auditEvents, revisions] = await Promise.all([
    prisma.financeAuditLog.findMany({where:{OR:historyScope},include:{actor:{select:{name:true}}},orderBy:{createdAt:"asc"}}),
    prisma.financeRequestRevision.findMany({where:{OR:historyScope},select:{id:true,entityType:true,entityId:true,revisionNo:true,createdById:true,createdAt:true},orderBy:{createdAt:"asc"}}),
  ]);
  const timelineFor = (entityType:string,entityId:string) => [
    ...auditEvents.filter(event=>event.entityType===entityType&&event.entityId===entityId).map(event=>({id:event.id,action:event.action,createdAt:event.createdAt.toISOString(),actorName:event.actor.name,note:event.note,fromStatus:event.fromStatus,toStatus:event.toStatus,revisionNo:Number(auditMetadata(event.metadata).revisionNo)||undefined})),
    ...revisions.filter(row=>row.entityType===entityType&&row.entityId===entityId).map(row=>({id:`revision-${row.id}`,action:"REVISION",createdAt:row.createdAt.toISOString(),actorName:financeUserMap.get(row.createdById)??"历史账号",note:"已保留本轮申请内容、附件及审批设置快照。",revisionNo:row.revisionNo,fromStatus:null,toStatus:null})),
  ].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
  const [financeAccounts, approvalSteps, requestAttachments] = await Promise.all([
    prisma.financeAccountProfile.findMany({
      where: { status: "ACTIVE" },
      orderBy: [
        { accountType: "asc" },
        { isDefault: "desc" },
        { createdAt: "desc" },
      ],
    }),
    prisma.financeApprovalStep.findMany({
      where: {
        OR: [
          {
            entityType: "BILLING_REQUEST",
            entityId: { in: visibleBillingIds },
          },
          {
            entityType: "PAYMENT_REQUEST",
            entityId: { in: visiblePaymentIds },
          },
          { entityType: "EXPENSE_CLAIM", entityId: { in: visibleExpenseIds } },
        ],
      },
      orderBy: { stepNo: "asc" },
    }),
    prisma.financeAttachment.findMany({
      where: { OR: [
        { entityType: "BILLING_REQUEST", entityId: { in: visibleBillingIds } },
        { entityType: "PAYMENT_REQUEST", entityId: { in: visiblePaymentIds } },
        { entityType: "EXPENSE_CLAIM", entityId: { in: visibleExpenseIds } },
      ] },
      select: { entityType: true, entityId: true, fileUrl: true, attachmentType:true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const companyPaymentAccounts=await prisma.financeAccountProfile.findMany({where:{accountType:{in:['COMPANY_BANK','COMPANY_PAYER']}},orderBy:[{isDefault:'desc'},{name:'asc'}]});
  const payerAccountOptions=companyPaymentAccounts.map(a=>({id:a.id,label:a.name,accountName:a.accountName,accountNumber:a.accountNumber,bankName:a.bankName??undefined,currency:a.currency,supportedCurrencies:parseStringList(a.supportedCurrencies),sortCode:a.sortCode??undefined,iban:a.iban??undefined,bic:a.bic??undefined,beneficiary:a.beneficiary??undefined,swiftCode:a.swiftCode??undefined,routingNumber:a.routingNumber??undefined,canPay:a.canPay,canReceive:a.canReceive,status:a.status,legalEntity:a.legalEntity,accountType:a.accountType,legalEntityKey:companyAccountEntityKey(a)??undefined,subtitle:a.legalEntity}));
  const stepsFor = (entityType: string, entityId: string) =>
    approvalSteps
      .filter(
        (step) => step.entityType === entityType && step.entityId === entityId,
      )
      .map((step) => ({
        label: step.stepType === "SHALLOW_REVIEW" ? "申请审核" : "财务处理",
        status: step.status as "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED",
        assignee: step.assigneeId
          ? financeUserMap.get(step.assigneeId)
          : undefined,
        assigneeId: step.assigneeId ?? undefined,
      }));
  const accountCategory = (value: string): ProfileCategory => {
    const type = value.toUpperCase();
    if (type.includes("CUSTOMER")) return "CUSTOMER_BILLING";
    if (type.includes("CHANNEL")) return "CHANNEL_PAYEE";
    if (type.includes("AFFILIATE")) return "AFFILIATE_PAYEE";
    if (type.includes("PERSON") || type.includes("EMPLOYEE"))
      return "EMPLOYEE_REIMBURSEMENT";
    if (type.includes("COMPANY")) return "COMPANY_PAYER";
    return "SUPPLIER_PAYEE";
  };
  return (
    <div className="space-y-6">
      <FinanceWorkspaceSections
        workbench={
          <FinanceWorkbenchClient
            currentUserId={session.userId}
            canManagePayment={hasPermissionLevel(paymentProcessingPermission,'MANAGE')}
            payerAccounts={payerAccountOptions}
            canViewBilling={canViewBilling}
            canViewPayment={canViewChannel}
            canEditBilling={hasPermissionLevel(invoicePermission, "EDIT")}
            canEditReceipt={hasPermissionLevel(receivablePermission, "EDIT")}
            canEditPayment={hasPermissionLevel(paymentPermission, "EDIT") || hasPermissionLevel(channelPermission, "EDIT")}
            isAdmin={canManageBilling}
            billingRequests={billingRequests.map((row) => {
              const issuedAmount = row.invoices
                .filter((invoice) => invoice.status === "ISSUED")
                .reduce(
                  (sum, invoice) =>
                    sum +
                    (invoice.billingAllocations.length
                      ? invoice.billingAllocations.reduce(
                          (allocationSum, allocation) =>
                            allocationSum + allocation.amount,
                          0,
                        )
                      : invoice.totalAmount),
                  0,
                );
              return {
                id: row.id,
                requestNo: row.requestNo,
                customerName: row.customer.brandName,
                applicantName: row.applicant.name,
                applicantId: row.applicantId,
                documentType: row.documentType,
                mergeMode: row.mergeMode,
                lineCount: row.lines.length + row.manualItems.length,
                contractNos: Array.from(
                  new Set(
                    row.lines
                      .map((line) => line.reconciliation.contract.contractNo)
                      .filter(Boolean),
                  ),
                ),
                sourceType: row.sourceType,
                applicantNote: row.applicantNote,
                domesticDetails: domesticDetailsById.get(row.id) ?? null,
                attachmentUrls: requestAttachments.filter((file) => file.entityType === "BILLING_REQUEST" && file.entityId === row.id).map((file) => file.fileUrl),
                status:
                  row.status === "PROCESSING" && issuedAmount > 0
                    ? "PARTIAL"
                    : row.status,
                approvalStatus: (approvalSteps.find((step) => step.entityType === "BILLING_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.status as "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED" | null) ?? null,
                reviewerName: (() => {
                  const reviewerId = approvalSteps.find((step) => step.entityType === "BILLING_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.assigneeId;
                  return reviewerId ? financeUserMap.get(reviewerId) ?? null : null;
                })(),
                reviewerId: approvalSteps.find((step) => step.entityType === "BILLING_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.assigneeId ?? null,
                timeline: timelineFor("BILLING_REQUEST", row.id),
                items: row.manualItems.length
                  ? row.manualItems.map((item) => ({ description: item.description, period: item.periodLabel, quantity: item.quantity, unitPrice: item.unitPrice, amount: item.amount, remark: item.remark, taxRate: item.taxRate, taxAmount: item.taxAmount }))
                  : row.lines.map((line) => ({ description: line.feeType === "FIXED_FEE" ? "固定费" : "销售佣金", period: line.reconciliation.contract.contractNo, quantity: 1, unitPrice: line.requestedAmount, amount: line.requestedAmount })),
                currency: row.currency,
                requestedAmount: row.requestedAmount,
                issuedAmount,
                submittedAt: row.submittedAt.toISOString(),
                invoice: row.invoices[0]
                  ? {
                      id: row.invoices[0].id,
                      invoiceNo: row.invoices[0].invoiceNo,
                      status: row.invoices[0].status,
                      totalAmount: row.invoices[0].totalAmount,
                      actualInvoiceNo:
                        row.invoices[0].domesticDocument?.invoiceNumber ?? null,
                      originalFileUrl:
                        row.invoices[0].domesticDocument?.originalFileUrl ??
                        null,
                    }
                  : null,
                documents: row.invoices
                  .filter(
                    (invoice) => invoice.status === "ISSUED"
                      && (row.documentType !== "DOMESTIC"
                        || Boolean(invoice.domesticDocument?.originalFileUrl)),
                  )
                  .map((invoice) => ({
                    id: invoice.id,
                    invoiceNo: invoice.invoiceNo,
                    status: invoice.status,
                    actualInvoiceNo:
                      invoice.domesticDocument?.invoiceNumber ?? null,
                    originalFileUrl:
                      invoice.domesticDocument?.originalFileUrl ?? null,
                  })),
              };
            })}
            billingPagination={{
              page: billingPage,
              pageSize: billingPageSize,
              total: billingTotal,
              pageCount: billingPageCount,
              scope: selectedBillingScope,
              status: effectiveBillingStatus,
              from: params.billingFrom ?? "",
              to: params.billingTo ?? "",
              applicantId: params.billingApplicant ?? "",
              reviewerId: params.billingReviewer ?? "",
            }}
            billingStatusCounts={billingStatusCounts}
            receivablePagination={{
              scope: arScope,
              customerId: arCustomer,
              status: arStatus,
              page: arPage,
              pageSize: arPageSize,
              total: receivableTotal,
              pageCount: arPageCount,
              month: arMonth,
            }}
            receivables={receivables.map((row) => ({
              id: row.id,
              customerId: row.customerId,
              customerName: row.customer?.brandName ?? "未关联客户",
              invoiceNo: row.invoiceNo,
              actualInvoiceNo:
                row.invoices[0]?.domesticDocument?.invoiceNumber ??
                row.invoiceNo,
              invoiceId: row.invoices[0]?.id ?? null,
              originalFileUrl:
                row.invoices[0]?.domesticDocument?.originalFileUrl ?? null,
              currency: row.currency,
              invoiceAmount: row.invoiceAmount,
              fxSnapshotRate: receivableFxSnapshot(row,receivableFxEvents.filter(event=>event.entityId===row.id)),
              receivedAmount: row.receivedAmount,
              allocatedAmount: row.receiptAllocations.reduce(
                (sum, allocation) => sum + allocation.allocatedAmount,
                0,
              ),
              lastReceiptNo: row.receiptAllocations[0]?.receipt.receiptNo ?? null,
              lastReceivedAt:
                row.receiptAllocations[0]?.receipt.receivedAt.toISOString() ??
                row.actualReceivedDate?.toISOString() ??
                null,
              balance: Math.max(0, row.invoiceAmount - row.receivedAmount),
              dueDate: row.dueDate.toISOString(),
              status: row.status,
            }))}
            unallocatedReceipts={receipts.map((row) => ({
              id: row.id,
              receiptNo: row.receiptNo,
              customerName: row.customer.brandName,
              currency: row.currency,
              amount: row.amount,
              allocated: row.allocations.reduce(
                (sum, item) => sum + item.allocatedAmount,
                0,
              ),
              receivedAt: row.receivedAt.toISOString(),
            }))}
            channelPeriods={channelPeriods.map((row) => ({
              id: row.id,
              reconciliationId: row.reconciliationId,
              customerName: row.reconciliation.customer?.brandName ?? "—",
              channelName: row.reconciliation.channelUser.name,
              periodLabel: row.periodLabel ?? `第 ${row.periodIndex} 期`,
              status: row.payableStatus,
              currency:
                row.fixedFeeReceivedCurrency ??
                row.commissionReceivedCurrency ??
                "USD",
              balance: Math.max(
                0,
                (row.fixedFeeShareAmount ?? 0) +
                  (row.commissionShareAmount ?? 0) -
                  row.payments.reduce((sum, item) => sum + item.amount, 0),
              ),
            }))}
            payableExceptions={exceptionMetadata.map(({ row, metadata }) => {
              const reconciliationId = String(
                metadata.reconciliationId ??
                  metadata.customerReconciliationId ??
                  row.entityId,
              );
              const reconciliation =
                exceptionReconciliationMap.get(reconciliationId);
              return {
                id: row.id,
                customerId:
                  reconciliation?.customerId ??
                  (typeof metadata.customerId === "string"
                    ? metadata.customerId
                    : null),
                customerName:
                  reconciliation?.customer.brandName ??
                  (typeof metadata.customerName === "string"
                    ? metadata.customerName
                    : "未识别客户"),
                reconciliationId:
                  reconciliation?.id ??
                  (typeof metadata.reconciliationId === "string"
                    ? metadata.reconciliationId
                    : null),
                reconciliationLabel: reconciliation
                  ? `${reconciliation.periodStart.toISOString().slice(0, 10)} ～ ${reconciliation.periodEnd.toISOString().slice(0, 10)}`
                  : typeof metadata.periodLabel === "string"
                    ? metadata.periodLabel
                    : row.entityId,
                reason:
                  row.note ??
                  (typeof metadata.reason === "string"
                    ? metadata.reason
                    : typeof metadata.exceptionReason === "string"
                      ? metadata.exceptionReason
                      : "渠道应付释放失败，请检查渠道规则与对账关联。"),
                createdAt: row.createdAt.toISOString(),
              };
            })}
            outgoingRequests={[
              ...paymentRequests.map((row) => ({
                ...paymentRecoveryFor(row),
                id: row.id,
                requestNo: row.requestNo,
                category: (
                  ["CHANNEL", "AFFILIATE", "SUPPLIER"] as const
                ).includes(
                  row.requestType as "CHANNEL" | "AFFILIATE" | "SUPPLIER",
                )
                  ? (row.requestType as "CHANNEL" | "AFFILIATE" | "SUPPLIER")
                  : ("OTHER" as const),
                objectName: row.supplier?.name ?? row.reason,
                currency: row.currency,
                amount: row.amount,
                status: row.status,
                applicantId: row.applicantId,
                applicantName: financeUserMap.get(row.applicantId) ?? "—",
                detail: row.reason,
                note: row.note,
                requestType: row.requestType,
                payerEntity: row.payerEntity,
                payeeSnapshot: row.payeeSnapshot,
                scheduledAt: row.scheduledAt?.toISOString() ?? null,
                relatedInvoiceId: row.relatedInvoiceId,
                relatedReceiptId: row.relatedReceiptId,
                items: row.items.map((item) => ({ description: item.description, amount: item.amount, currency: item.currency, invoiceUrls: parseStringList(item.invoiceUrls) })),
                attachmentUrls: requestAttachments.filter((file) => file.entityType === "PAYMENT_REQUEST" && file.entityId === row.id).map((file) => file.fileUrl),
                details: [
                  { label: "付款类型", value: paymentTypeLabel(row.requestType) },
                  { label: "实际付款账户", value: (()=>{const a=auditMetadata(row.actualPayerSnapshot);return [a.accountName,a.bankName,a.accountNumber].filter(Boolean).join(' · ')||'尚未确认实际账户';})() },
                  { label: "待补付金额", value: `${row.currency} ${row.returnedAmount.toFixed(2)}` },
                  { label: "付款主体", value: row.payerEntity },
                  { label: "付款账户", value: (() => { try { const account = JSON.parse(row.payeeSnapshot || "{}"); return `${account.payerAccountName ?? "—"} · ${account.payerAccountNumber ?? "—"}`; } catch { return "—"; } })() },
                  ...financePayeeDetails(row.payeeSnapshot),
                  { label: "计划付款日期", value: row.scheduledAt?.toISOString().slice(0, 10) ?? "—" },
                  { label: "关联票据", value: row.relatedInvoiceId ?? "—" },
                  { label: "关联到账", value: row.relatedReceiptId ?? "—" },
                ],
                reviewerId: approvalSteps.find((step) => step.entityType === "PAYMENT_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.assigneeId ?? null,
                timeline: timelineFor("PAYMENT_REQUEST", row.id),
                reviewerName: (() => { const id = approvalSteps.find((step) => step.entityType === "PAYMENT_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.assigneeId; return id ? financeUserMap.get(id) ?? null : null; })(),
                approvalStatus: approvalSteps.find((step) => step.entityType === "PAYMENT_REQUEST" && step.entityId === row.id && step.stepNo === 1)?.status ?? null,
                paymentProofUrls: parseStringList(row.paymentProofUrls),
                paidAt: row.paidAt?.toISOString()??null,
                createdAt: row.createdAt.toISOString(),
                kind: "PAYMENT" as const,
              })),
              ...expenseClaims.map((row) => ({
                id: row.id,
                requestNo: row.claimNo,
                category: "OTHER" as const,
                objectName:
                  financeUserMap.get(row.employeeId) ?? "员工费用报销",
                currency: row.currency,
                amount: row.totalAmount,
                status: row.status,
                applicantId: row.employeeId,
                applicantName: financeUserMap.get(row.employeeId) ?? "—",
                detail: row.reimbursementEntity,
                note: row.note,
                payeeSnapshot: row.payeeSnapshot,
                items: row.items.map((item) => ({ description: item.description, expenseType: item.expenseType, expenseDate: item.expenseDate.toISOString(), amount: item.amount, invoiceTitle: item.invoiceTitle, invoiceNumber: item.invoiceNumber, invoiceUrls: parseStringList(item.invoiceUrls), remark: item.remark })),
                attachmentUrls: requestAttachments.filter((file) => file.entityType === "EXPENSE_CLAIM" && file.entityId === row.id).map((file) => file.fileUrl),
                details: [
                  { label: "报销主体", value: row.reimbursementEntity },
                  { label: "收款账户", value: (() => { try { const account = JSON.parse(row.payeeSnapshot || "{}"); return `${account.accountName ?? "—"} · ${account.accountNumber ?? "—"}`; } catch { return "—"; } })() },
                ],
                reviewerId: approvalSteps.find((step) => step.entityType === "EXPENSE_CLAIM" && step.entityId === row.id && step.stepNo === 1)?.assigneeId ?? null,
                timeline: timelineFor("EXPENSE_CLAIM", row.id),
                reviewerName: (() => { const id = approvalSteps.find((step) => step.entityType === "EXPENSE_CLAIM" && step.entityId === row.id && step.stepNo === 1)?.assigneeId; return id ? financeUserMap.get(id) ?? null : null; })(),
                approvalStatus: approvalSteps.find((step) => step.entityType === "EXPENSE_CLAIM" && step.entityId === row.id && step.stepNo === 1)?.status ?? null,
                paymentProofUrls: parseStringList(row.paymentProofUrls),
                createdAt: row.createdAt.toISOString(),
                kind: "EXPENSE" as const,
              })),
            ]}
            billingFilterUsers={financeUsers.map((user) => ({
              id: user.id,
              label: user.name,
              email: user.email,
            }))}
            reviewerOptions={financeUsers
              .filter((user) => session.role === "ADMIN" || user.id !== session.userId)
              .map((user) => ({ id: user.id, label: user.name, email: user.email }))}
          />
        }
        flows={
          <>
            <FinanceFlowHub
              canEdit={
                hasPermissionLevel(invoicePermission, "EDIT") ||
                hasPermissionLevel(receivablePermission, "EDIT") ||
                hasPermissionLevel(channelPermission, "EDIT") ||
                hasPermissionLevel(paymentPermission, "EDIT") ||
                hasPermissionLevel(expensePermission, "EDIT") ||
                hasPermissionLevel(profilePermission, "EDIT")
              }
              data={{
                approvalPolicies,
                currentUserId: session.userId,
                currentUserIsAdmin: session.role === "ADMIN",
                canManagePayments: hasPermissionLevel(paymentProcessingPermission,'MANAGE'),
                customers: financeCustomers.map((customer) => ({
                  id: customer.id,
                  label: customer.brandName,
                })),
                customerOptions: financeCustomers.map((customer) => ({
                  id: customer.id,
                  label: customer.brandName,
                })),
                channelAccountOptions: financeUsers
                  .filter((user) => user.role === "CHANNEL")
                  .map((user) => ({ id: user.id, label: user.name })),
                employeeAccountOptions: financeUsers
                  .filter((user) => user.role !== "CHANNEL")
                  .map((user) => ({ id: user.id, label: user.name })),
                affiliateOptions: financeAffiliates.map((affiliate) => ({
                  id: affiliate.id,
                  label:
                    affiliate.internalAffiliateName?.trim() ||
                    affiliate.platformAffiliateName,
                  subtitle: affiliate.platformAffiliateName,
                })),
                contracts: financeCustomers.flatMap((customer) =>
                  customer.contracts.map((contract) => ({
                    id: contract.id,
                    label: contract.contractNo,
                    legalEntityKey: contract.partyBCompany??undefined,
                    customerId: customer.id,
                    subtitle: customer.brandName,
                    address: contract.partyAAddress ?? undefined,
                    promoPlatforms: parseStringList(contract.promoPlatform),
                    targetSites: parseStringList(contract.targetSite),
                    affiliatePlatforms: parseStringList(contract.coopChannels),
                    receivingAccounts: [...receivingAccounts].sort((a,b)=>Number(parseStringList(contract.partyBBankAccounts).some(k=>(invoiceBankAccountForKey(k)?.key??k)===b.key))-Number(parseStringList(contract.partyBBankAccounts).some(k=>(invoiceBankAccountForKey(k)?.key??k)===a.key)))
                      .map((account) => ({
                        ...account,
                        key: account.key,
                        label: account.label,
                        currency: account.currency,
                        legalEntityKey: account.legalEntityKey,
                        isContractAccount:parseStringList(contract.partyBBankAccounts).some(k=>(invoiceBankAccountForKey(k)?.key??k)===account.key),
                      })),
                  })),
                ),
                companyEntities: [
                  { id: "FOSHAN_LINGYUE", label: "佛山灵跃" },
                  { id: "THRAIVE_HK", label: "Thraive 势来" },
                ],
                payerAccounts: payerAccountOptions,
                payeeAccounts: financeAccounts
                  .filter(
                    (account) =>
                      !account.accountType.toUpperCase().includes("COMPANY"),
                  )
                  .map((account) => ({
                    accountType: account.accountType,
                    country: account.country ?? undefined,
                    accountHolderType: account.accountHolderType ?? undefined,
                    accountHolderMobile: account.accountHolderMobile ?? undefined,
                    accountHolderEmail: account.accountHolderEmail ?? undefined,
                    bankAddress: account.bankAddress ?? undefined,
                    payeeAddress: account.payeeAddress ?? undefined,
                    routingNumber: account.routingNumber ?? undefined,
                    bankAccountType: account.bankAccountType ?? undefined,
                    note: account.note ?? undefined,
                    swiftCode: account.swiftCode ?? undefined,
                    id: account.id,
                    label: account.name,
                    subtitle: `${account.accountName} · ${account.currency}`,
                    accountName: account.accountName,
                    accountNumber: account.accountNumber,
                    bankName: account.bankName ?? undefined,
                    currency: account.currency,
                  })),
                billingRequests: billingRequests.flatMap((request) =>
                  request.invoices
                    .filter((invoice) => invoice.status === "ISSUED")
                    .map((invoice) => ({
                      id: invoice.id,
                      label:
                        invoice.domesticDocument?.invoiceNumber ??
                        invoice.invoiceNo,
                      subtitle: `${request.customer.brandName} · ${request.currency} ${invoice.totalAmount.toFixed(2)}`,
                    })),
                ),
                receipts: receipts.map((receipt) => ({
                  id: receipt.id,
                  label: receipt.receiptNo,
                  subtitle: `${receipt.customer.brandName} · ${receipt.currency} ${receipt.amount.toFixed(2)}`,
                })),
                financeProfiles: [
                  ...financeCustomers.flatMap((customer) =>
                    customer.billingProfiles.map((profile) => ({
                      id: profile.id,
                      label: profile.name,
                      subtitle: customer.brandName,
                      customerId: customer.id,
                      category: "CUSTOMER_BILLING" as const,
                      accountName: profile.invoiceTitle,
                      accountNumber: profile.bankAccount ?? undefined,
                      bankName: profile.bankName ?? undefined,
                      taxNumber: profile.taxNumber ?? undefined,
                      address: profile.registeredAddress ?? undefined,
                      phone: profile.registeredPhone ?? undefined,
                      email: profile.deliveryEmail ?? undefined,
                      editable: false,
                    })),
                  ),
                  ...financeAccounts.map((account) => ({
                    supportedCurrencies:parseStringList(account.supportedCurrencies),
                    sortCode:account.sortCode??undefined,
                    iban:account.iban??undefined,
                    bic:account.bic??undefined,
                    beneficiary:account.beneficiary??undefined,
                    canReceive: account.canReceive,
                    canPay: account.canPay,
                    ownerObjectId: account.payerAccountKey ?? undefined,
                    accountType: account.accountType,
                    country: account.country ?? undefined,
                    accountHolderType: account.accountHolderType ?? undefined,
                    accountHolderMobile: account.accountHolderMobile ?? undefined,
                    accountHolderEmail: account.accountHolderEmail ?? undefined,
                    id: account.id,
                    label: account.name,
                    subtitle: account.legalEntity,
                    category: accountCategory(account.accountType),
                    legalEntityKey: account.legalEntityKey ?? undefined,
                    accountName: account.accountName,
                    accountNumber: account.accountNumber,
                    bankName: account.bankName ?? undefined,
                    currency: account.currency,
                    bankAddress: account.bankAddress ?? undefined,
                    payeeAddress: account.payeeAddress ?? undefined,
                    routingNumber: account.routingNumber ?? undefined,
                    bankAccountType: account.bankAccountType ?? undefined,
                    note: account.note ?? undefined,
                    swiftCode: account.swiftCode ?? undefined,
                    editable: true,
                  })),
                ],
                billingProgress: myBillingRequests
                  .map((row) => ({
                    id: row.id,
                    applicantId: row.applicantId,
                    requestNo: row.requestNo,
                    objectName: row.customer.brandName,
                    detail:
                      row.documentType === "DOMESTIC" ? "国内发票" : "Invoice",
                    currency: row.currency,
                    amount: row.requestedAmount,
                    status: row.status,
                    rejectionReason: row.rejectionReason,
                    applicant: row.applicant.name,
                    submittedAt: row.submittedAt.toISOString(),
                    note: row.applicantNote,
                    attachmentUrls: requestAttachments.filter((file) => file.entityType === "BILLING_REQUEST" && file.entityId === row.id).map((file) => file.fileUrl),
                    documents: row.invoices
                      .filter(
                        (invoice) =>
                          invoice.status === "ISSUED" &&
                          (row.documentType !== "DOMESTIC" ||
                            Boolean(invoice.domesticDocument?.originalFileUrl)),
                      )
                      .map((invoice, index, issuedInvoices) => ({
                        id: invoice.id,
                        label:
                          row.documentType === "DOMESTIC"
                            ? `下载国内发票${issuedInvoices.length > 1 ? ` ${index + 1}` : ""}`
                            : `下载 Invoice${issuedInvoices.length > 1 ? ` ${index + 1}` : ""}`,
                        downloadUrl:
                          row.documentType === "DOMESTIC"
                            ? `/api/finance/domestic-invoices/${invoice.id}/original`
                            : `/api/invoices/${invoice.id}/pdf`,
                      })),
                    items: row.manualItems.length
                      ? row.manualItems.map((item) => ({ description: item.description, period: item.periodLabel, quantity: item.quantity, unitPrice: item.unitPrice, amount: item.amount, remark: item.remark, taxRate: item.taxRate, taxAmount: item.taxAmount }))
                      : row.lines.map((line) => ({ description: line.feeType === "FIXED_FEE" ? "固定费" : "销售佣金", period: line.reconciliation?.contract.contractNo ?? "对账申请", quantity: 1, unitPrice: line.requestedAmount, amount: line.requestedAmount })),
                    steps: stepsFor("BILLING_REQUEST", row.id),
                    timeline: timelineFor("BILLING_REQUEST", row.id),
                  })),
                reviewerOptions: financeUsers
                  .filter((user) => session.role === "ADMIN" || user.id !== session.userId)
                  .map((user) => ({ id: user.id, label: user.name, subtitle: user.email })),
                paymentProgress: myPaymentRequests.map((row) => ({
                  ...paymentRecoveryFor(row),
                  id: row.id,
                  applicantId: row.applicantId,
                  requestNo: row.requestNo,
                  objectName: row.supplier?.name ?? "未关联收款对象",
                  detail: row.reason,
                  details: [...financePayeeDetails(row.payeeSnapshot),{label:'实际付款账户',value:(()=>{const a=auditMetadata(row.actualPayerSnapshot);return [a.accountName,a.bankName,a.accountNumber].filter(Boolean).join(' · ')||'尚未确认实际账户';})()},{label:'待补付金额',value:`${row.currency} ${row.returnedAmount.toFixed(2)}`}],
                  currency: row.currency,
                  amount: row.amount,
                  status: row.status,
                  rejectionReason: row.rejectionReason,
                  note: row.note,
                  attachmentUrls: requestAttachments.filter(file => file.entityType === "PAYMENT_REQUEST" && file.entityId === row.id && !parseStringList(row.paymentProofUrls).includes(file.fileUrl)).map(file => file.fileUrl),
                  invoiceUrls: [...new Set(row.items.flatMap(item=>parseStringList(item.invoiceUrls)))],
                  paymentProofUrls: parseStringList(row.paymentProofUrls),
                  paidAt: row.paidAt?.toISOString(),
                  transactionNo: row.transactionNo ?? undefined,
                  items: row.items.map(item => ({description:item.description,period:row.scheduledAt?.toISOString().slice(0,10)??"—",quantity:1,unitPrice:item.amount,amount:item.amount})),
                    steps: stepsFor("PAYMENT_REQUEST", row.id),
                    timeline: timelineFor("PAYMENT_REQUEST", row.id),
                })),
                expenseProgress: myExpenseClaims.map((row) => ({
                  id: row.id,
                  applicantId: row.employeeId,
                  requestNo: row.claimNo,
                  objectName: financeUserMap.get(row.employeeId) ?? "员工",
                  detail: row.reimbursementEntity,
                  currency: row.currency,
                  amount: row.totalAmount,
                  status: row.status,
                  rejectionReason: row.rejectionReason,
                  note: row.note,
                  details: financePayeeDetails(row.payeeSnapshot),
                  attachmentUrls: requestAttachments.filter(file => file.entityType === "EXPENSE_CLAIM" && file.entityId === row.id && !parseStringList(row.paymentProofUrls).includes(file.fileUrl)).map(file => file.fileUrl),
                  invoiceUrls: [...new Set(row.items.flatMap(item=>parseStringList(item.invoiceUrls)))],
                  paymentProofUrls: parseStringList(row.paymentProofUrls),
                  paidAt: row.paidAt?.toISOString(),
                  items: row.items.map(item => ({description:item.description,period:item.expenseDate.toISOString().slice(0,10),quantity:1,unitPrice:item.amount,amount:item.amount,remark:item.remark})),
                    steps: stepsFor("EXPENSE_CLAIM", row.id),
                    timeline: timelineFor("EXPENSE_CLAIM", row.id),
                })),
              }}
            />
            <div className="hidden">
              <UnifiedFinancePanel
                customers={financeCustomers.map((customer) => ({
                  ...customer,
                  contracts: customer.contracts.map((contract) => ({
                    id: contract.id,
                    contractNo: contract.contractNo,
                    promoPlatforms: parseStringList(contract.promoPlatform),
                    targetSites: parseStringList(contract.targetSite),
                    affiliatePlatforms: parseStringList(contract.coopChannels),
                    receivingAccounts: parseStringList(
                      contract.partyBBankAccounts,
                    )
                      .map(invoiceBankAccountForKey)
                      .filter(
                        (account): account is NonNullable<typeof account> =>
                          Boolean(account),
                      ),
                  })),
                }))}
                canEdit={
                  hasPermissionLevel(invoicePermission, "EDIT") ||
                  hasPermissionLevel(receivablePermission, "EDIT") ||
                  hasPermissionLevel(channelPermission, "EDIT") ||
                  hasPermissionLevel(paymentPermission, "EDIT") ||
                  hasPermissionLevel(expensePermission, "EDIT") ||
                  hasPermissionLevel(profilePermission, "EDIT")
                }
                isAdmin={canManageBilling}
                billingFlows={billingRequests.map((row) => ({
                    id: row.id,
                    requestNo: row.requestNo,
                    customerName: row.customer.brandName,
                    documentType: row.documentType,
                    currency: row.currency,
                    amount: row.requestedAmount,
                    status: row.status,
                    rejectionReason: row.rejectionReason,
                    createdAt: row.submittedAt.toISOString(),
                  }))}
                payments={paymentRequests.map((row) => ({
                  id: row.id,
                  requestNo: row.requestNo,
                  supplierName: row.supplier?.name ?? "未关联供应商",
                  reason: row.reason,
                  currency: row.currency,
                  amount: row.amount,
                  status: row.status,
                  rejectionReason: row.rejectionReason,
                  createdAt: row.createdAt.toISOString(),
                }))}
                expenses={expenseClaims.map((row) => ({
                  id: row.id,
                  claimNo: row.claimNo,
                  employeeName:
                    financeUserMap.get(row.employeeId) ?? "未知员工",
                  entity: row.reimbursementEntity,
                  currency: row.currency,
                  amount: row.totalAmount,
                  status: row.status,
                  rejectionReason: row.rejectionReason,
                  createdAt: row.createdAt.toISOString(),
                }))}
              />
            </div>
          </>
        }
      />
    </div>
  );
}
