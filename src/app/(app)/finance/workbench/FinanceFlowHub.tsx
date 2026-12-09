"use client";
import {receivingAccountDisabledReasons} from '@/lib/receivingAccountRules';
import { BANK_ACCOUNT_FIELD_LABELS, PaymentAccountSelector, PaymentAccountDetails, paymentAccountReasons, type AccountDetail } from "@/components/finance/PaymentAccountSelector";
import { submitPaymentException, reviewPaymentException } from "@/actions/paymentExceptions";
import { withdrawFinanceRequest, resubmitReconciliationBillingRequest } from "@/actions/financeResubmit";

import { Fragment, useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getFinanceRequestEditData, resubmitManualBillingRequest, resubmitSupplierPaymentRequest, resubmitEmployeeExpenseClaim } from "@/actions/financeResubmit";
import { PARTY_B_COMPANIES } from "@/lib/partyB";
import { COMMON_ACCOUNT_CURRENCIES } from "@/lib/accountCurrencies";
import { financePayeeDetails, isPayeeCategoryAllowed } from "@/lib/financePayee";
import {
  ArrowLeft,
  Building2,
  FileText,
  Link2,
  Paperclip,
  Plus,
  Receipt,
  Trash2,
  Upload,
  WalletCards,
  X,
} from "lucide-react";
import { readApiError } from "@/lib/clientError";
import { domesticMetadata } from "@/lib/domesticBilling";
import { FinanceRequestTimeline, type FinanceTimelineEvent } from "@/components/finance/FinanceRequestTimeline";
import {
  changeBillingRequestReviewer,
  createExpenseClaim,
  createSupplierAndPaymentRequest,
  decideFinanceRequest,
  saveFinanceAccountProfile,
  submitManualBillingRequest,
  type ManualBillingItemInput,
} from "@/actions/financeUnified";

export type FinanceObjectOption = {
  id: string;
  label: string;
  subtitle?: string;
  customerId?: string;
  ownerObjectId?: string;
  accountName?: string;
  accountType?: string;
  country?: string;
  accountHolderType?: string;
  accountHolderMobile?: string;
  accountHolderEmail?: string;
  legalEntityKey?: string;
  accountNumber?: string;
  bankName?: string;
  currency?: string;
  bankAddress?: string;
  payeeAddress?: string;
  routingNumber?: string;
  bankAccountType?: string;
  note?: string;
  swiftCode?: string;
  sortCode?: string; iban?: string; bic?: string; beneficiary?: string; supportedCurrencies?: string[];
  editable?: boolean;
  canReceive?: boolean;
  canPay?: boolean;
  status?: string; legalEntity?: string;
  taxNumber?: string;
  address?: string;
  phone?: string;
  email?: string;
  promoPlatforms?: string[];
  targetSites?: string[];
  affiliatePlatforms?: string[];
  receivingAccounts?: Array<{ key: string; label: string; currency?: string; legalEntityKey?: string | null; isContractAccount?: boolean; supportedCurrencies?:string[]; status?:string; canReceive?:boolean; bankName?:string; beneficiary?:string; accountNo?:string; swiftCode?:string; sortCode?:string; routingNumber?:string; iban?:string; bic?:string; bankAddress?:string }>;
};
export type FinanceProgressRow = {
  version?: number; returnedAmount?: number; paymentExceptions?: Array<{id:string;type:string;status:string;amount:number;reason:string;submittedById?:string}>;
  timeline?: FinanceTimelineEvent[];
  id: string;
  applicantId?: string;
  requestNo: string;
  objectName: string;
  detail: string;
  currency: string;
  amount: number;
  status: string;
  rejectionReason?: string | null;
  applicant?: string;
  submittedAt?: string;
  note?: string | null;
  details?: Array<{ label: string; value: string }>;
  attachmentUrls?: string[];
  items?: Array<{ description: string; period: string; quantity: number; unitPrice: number; amount: number; remark?: string | null; taxRate?: number | null; taxAmount?: number | null }>;
  paymentProofUrls?: string[];
  payerEntityKey?: string | null; originalPayerDetails?: AccountDetail[]; actualPayerDetails?: AccountDetail[];
  originalPayerLabel?: string; actualPayerLabel?: string; proofHistory?: Array<{url:string;label:string;state:string}>;
  invoiceUrls?: string[];
  paidAt?: string | null;
  transactionNo?: string | null;
  documents?: Array<{
    id: string;
    label: string;
    downloadUrl: string;
  }>;
  steps?: Array<{
    label: string;
    status: "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED";
    assignee?: string;
    assigneeId?: string;
  }>;
};
export type FinanceFlowHubData = {
  canManagePayments?: boolean;
  approvalPolicies?: Partial<Record<"BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM", {reviewRequired:boolean;defaultReviewerId:string|null;defaultProcessorId:string|null}>>;
  currentUserId?: string;
  currentUserIsAdmin?: boolean;
  customers: FinanceObjectOption[];
  contracts: FinanceObjectOption[];
  companyEntities: FinanceObjectOption[];
  payerAccounts: FinanceObjectOption[];
  payeeAccounts: FinanceObjectOption[];
  billingRequests: FinanceObjectOption[];
  receipts: FinanceObjectOption[];
  financeProfiles: Array<FinanceObjectOption & { category: ProfileCategory }>;
  customerOptions?: FinanceObjectOption[];
  channelAccountOptions?: FinanceObjectOption[];
  employeeAccountOptions?: FinanceObjectOption[];
  affiliateOptions?: FinanceObjectOption[];
  billingProgress?: FinanceProgressRow[];
  paymentProgress?: FinanceProgressRow[];
  expenseProgress?: FinanceProgressRow[];
  reviewerOptions?: FinanceObjectOption[];
};
export type ProfileCategory =
  | "CUSTOMER_BILLING"
  | "COMPANY_PAYER"
  | "SUPPLIER_PAYEE"
  | "CHANNEL_PAYEE"
  | "AFFILIATE_PAYEE"
  | "EMPLOYEE_REIMBURSEMENT";
type Module = "HOME" | "BILLING" | "PAYMENT" | "EXPENSE" | "PROFILE";
type SubmitKind = "BILLING" | "PAYMENT" | "EXPENSE" | "PROFILE";

const profileLabels: Record<ProfileCategory, string> = {
  CUSTOMER_BILLING: "客户开票资料",
  COMPANY_PAYER: "公司账户",
  SUPPLIER_PAYEE: "供应商收款账户",
  CHANNEL_PAYEE: "渠道商收款账户",
  AFFILIATE_PAYEE: "联盟商收款账户",
  EMPLOYEE_REIMBURSEMENT: "个人报销账户",
};
const ACCOUNT_CURRENCIES: readonly string[] = COMMON_ACCOUNT_CURRENCIES;
const emptyLine = () => ({
  key: crypto.randomUUID(),
  feeType: "MONTHLY_FEE",
  quantity: "1",
  unitPrice: "",
  currency: "USD",
  taxRate: "1",
  months: [] as string[],
  promoPlatform: "",
  targetSite: "",
  affiliatePlatform: "",
  remark: "",
  originalDescription: "",
  originalPeriodType: "MONTH",
  originalId: "",
  projectConfirmationId: "",
});

export function FinanceFlowHub({
  data,
  canEdit,
}: {
  data: FinanceFlowHubData;
  canEdit: boolean;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const editId = searchParams.get("editRequestId");
  const editType = searchParams.get("editRequestType");
  const [editInput, setEditInput] = useState<Record<string, unknown> | null>(null);
  const [editError, setEditError] = useState("");
  const [originalSnapshot, setOriginalSnapshot] = useState<Record<string, unknown>>({});
  useEffect(() => {
    if (!editId || !editType) { setEditInput(null); return; }
    let active = true;
    setEditInput(null); setEditError("");
    void getFinanceRequestEditData(editType as "BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM", editId).then(result => {
      if (!active) return;
      if (!result.ok || !result.data) { setEditError(result.error ?? "无法读取原申请"); return; }
      setEditInput(result.data.input as unknown as Record<string, unknown>);
      setOriginalSnapshot({ requestNo: result.data.requestNo, ...result.data.input });
      setModule(editType === "BILLING_REQUEST" ? "BILLING" : editType === "PAYMENT_REQUEST" ? "PAYMENT" : "EXPENSE");
    }).catch(error => { if (active) setEditError(error instanceof Error ? error.message : "读取失败"); });
    return () => { active = false; };
  }, [editId, editType]);
  const focusedBillingRequestId = searchParams.get("focusBillingRequest");
  const [module, setModule] = useState<Module>(focusedBillingRequestId ? "BILLING" : searchParams.get("focusPaymentRequest") ? "PAYMENT" : searchParams.get("focusExpenseClaim") ? "EXPENSE" : "HOME");
  const focusPaymentId = searchParams.get("focusPaymentRequest");
  const focusExpenseId = searchParams.get("focusExpenseClaim");
  useEffect(() => {
    if (editId) return;
    if (focusedBillingRequestId) setModule("BILLING");
    else if (focusPaymentId) setModule("PAYMENT");
    else if (focusExpenseId) setModule("EXPENSE");
  }, [editId, focusedBillingRequestId, focusPaymentId, focusExpenseId]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [submitFailed, setSubmitFailed] = useState(false);
  async function submit(kind: SubmitKind, payload: Record<string, unknown>) {
    if (editId && !editInput) { setSubmitFailed(true); setMessage("原申请尚未加载，不能提交，请刷新重试。"); return false; }
    if (editInput) payload = { ...editInput, ...payload };
    if (editId && editType !== (kind === "BILLING" ? "BILLING_REQUEST" : kind === "PAYMENT" ? "PAYMENT_REQUEST" : kind === "EXPENSE" ? "EXPENSE_CLAIM" : "")) {
      setSubmitFailed(true); setMessage("原申请类型不匹配，请返回原申请重新打开编辑。"); return false;
    }
    if (editInput && editInput.sourceType !== "RECONCILIATION") {
      const stale = kind === "BILLING" ? !data.customers.some(row => row.id === payload.customerId) || Boolean(payload.contractId && !data.contracts.some(row => row.id === payload.contractId))
        : kind === "PAYMENT" ? !data.payerAccounts.some(row => row.id === payload.payerAccountProfileId) || Boolean(payload.payeeAccountProfileId && !data.payeeAccounts.some(row => row.id === payload.payeeAccountProfileId)) : false;
      if (stale) { setSubmitFailed(true); setMessage("原关联对象或账户已失效，请重新选择有效对象后再提交。原始数据不会自动替换。"); return false; }
    }
    setBusy(true);
    setMessage("");
    setSubmitFailed(false);
    try {
      let result: { ok: boolean; error?: string };
      if (editId && editInput && kind !== "PROFILE") {
        if (kind === "BILLING" && editInput.sourceType === "RECONCILIATION") result = await resubmitReconciliationBillingRequest(editId, payload as Parameters<typeof resubmitReconciliationBillingRequest>[1]);
        else if (kind === "BILLING") result = await resubmitManualBillingRequest(editId, payload as Parameters<typeof resubmitManualBillingRequest>[1]);
        else if (kind === "PAYMENT") result = await resubmitSupplierPaymentRequest(editId, payload as Parameters<typeof resubmitSupplierPaymentRequest>[1]);
        else result = await resubmitEmployeeExpenseClaim(editId, payload as Parameters<typeof resubmitEmployeeExpenseClaim>[1]);
        if (result.ok) {
          router.replace(`/finance/workbench?tab=flows&focus${kind === "BILLING" ? "BillingRequest" : kind === "PAYMENT" ? "PaymentRequest" : "ExpenseClaim"}=${encodeURIComponent(editId)}`);
          router.refresh();
        }
      } else if (kind === "BILLING")
        result = await submitManualBillingRequest(
          payload as Parameters<typeof submitManualBillingRequest>[0],
        );
      else if (kind === "PAYMENT")
        result = await createSupplierAndPaymentRequest(
          payload as Parameters<typeof createSupplierAndPaymentRequest>[0],
        );
      else if (kind === "EXPENSE")
        result = await createExpenseClaim(
          payload as Parameters<typeof createExpenseClaim>[0],
        );
      else
        result = await saveFinanceAccountProfile(
          payload as Parameters<typeof saveFinanceAccountProfile>[0],
        );
      setMessage(
        result.ok ? "已提交到财务流程。" : (result.error ?? "提交失败。"),
      );
      setSubmitFailed(!result.ok);
      return result.ok;
    } catch (error) {
      setSubmitFailed(true);
      setMessage(error instanceof Error ? error.message : "请求中断，请重试；已填写内容仍保留。" );
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (editId && !editInput) return <section className="card p-5" role={editError ? "alert" : "status"}>{editError || "正在读取原申请，请稍候…"}</section>;
  if (editId && editInput?.sourceType === "RECONCILIATION") return <section className="card space-y-4 p-5"><h2 className="font-semibold">修改原对账开票申请</h2><p className="text-sm text-slate-600">单号：{String(originalSnapshot.requestNo || "")}。原对账、合同和金额保持不变；如需改金额，请返回原对账流程核对。</p><label className="block text-sm">申请备注<textarea className="input mt-1 min-h-24" value={String(editInput.note || "")} onChange={event => setEditInput({ ...editInput, note: event.target.value })} /></label><p className="text-xs text-slate-500">原附件继续保留，重新提交沿用原单号并重新进入审核。</p>{message && <p role="status" className={submitFailed ? "text-sm text-rose-700" : "text-sm text-slate-600"}>{message}</p>}<div className="flex gap-2"><button type="button" className="btn-primary" disabled={busy} onClick={() => void submit("BILLING", editInput)}>{busy ? "提交中…" : "保存修改并重新提交"}</button><button type="button" className="btn-secondary" disabled={busy} onClick={() => router.replace("/finance/workbench")}>返回</button></div></section>;
  if (module === "HOME")
    return (
      <section className="card overflow-hidden">
        <div className="border-b border-slate-100 p-5">
          <h2 className="font-semibold text-slate-900">发起财务流程</h2>
          <p className="mt-1 text-sm text-slate-500">
            先选择业务类型，再填写紧凑的财务申请表。
          </p>
        </div>
        <div className="grid md:grid-cols-2">
          <Entry
            icon={<FileText />}
            title="开票申请"
            detail="国内发票或 Invoice"
            onClick={() => setModule("BILLING")}
          />
          <Entry
            icon={<WalletCards />}
            title="付款申请"
            detail="供应商、渠道商、联盟商及其他付款"
            onClick={() => setModule("PAYMENT")}
          />
          <Entry
            icon={<Receipt />}
            title="费用报销"
            detail="费用、票据与员工收款账户"
            onClick={() => setModule("EXPENSE")}
          />
          <Entry
            icon={<Building2 />}
            title="财务资料"
            detail="五类开票及收付款账户资料"
            onClick={() => setModule("PROFILE")}
          />
        </div>
      </section>
    );
  return (
    <section className="card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-slate-100 p-5">
        <button
          className="btn-secondary"
          onClick={() => {
            if (editId) router.replace("/finance/workbench?tab=flows");
            setModule("HOME");
            setMessage("");
          }}
        >
          <ArrowLeft className="h-4 w-4" />
          返回
        </button>
        <div>
          <h2 className="font-semibold text-slate-900">
            {module === "BILLING"
              ? "开票申请"
              : module === "PAYMENT"
                ? "付款申请"
                : module === "EXPENSE"
                  ? "费用报销"
                  : "财务资料"}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            优先选择系统已有对象与账户，找不到时再补充新资料。
          </p>
        </div>
      </div>
      {message && (
        <p role={submitFailed ? "alert" : "status"} className={`mx-5 mt-4 rounded-md px-3 py-2 text-sm ${submitFailed ? "border border-rose-200 bg-rose-50 text-rose-800" : "bg-slate-50 text-slate-700"}`}>
          {message}
        </p>
      )}
      {editId && <p className="mx-5 mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">正在修改已退回或已撤回的原申请，重新提交后保留原单号并开始新一轮审核。请核对原有账户、附件和明细。</p>}
      {editId && <details className="mx-5 mt-3 rounded-lg border border-slate-200 p-3 text-sm"><summary className="cursor-pointer font-medium">原单快照（关联失效时供核对，不自动切换账户）</summary><dl className="mt-3 grid gap-3 md:grid-cols-2">{["requestNo", "supplierName", "payerEntity", "accountName", "accountNumber", "bankName", "reimbursementEntity", "note"].filter(key => originalSnapshot[key]).map(key => <div key={key}><dt className="text-xs text-slate-500">{({requestNo:"原单号",supplierName:"原收款对象",payerEntity:"原付款主体",accountName:"原账户名",accountNumber:"原账号",bankName:"原银行",reimbursementEntity:"原报销主体",note:"原备注与票据元数据"} as Record<string,string>)[key]}</dt><dd className="whitespace-pre-wrap break-all">{String(originalSnapshot[key])}</dd></div>)}</dl></details>}
      {module === "BILLING" && (
        <>
          <BillingForm
            key={editId ?? "new-billing"}
            initial={editInput ?? undefined}
            data={data}
            disabled={!canEdit || busy}
            onSubmit={(payload) => submit("BILLING", payload)}
          />
          <ProgressTable
            kind="BILLING_REQUEST"
            rows={data.billingProgress ?? []}
            currentUserId={data.currentUserId}
            reviewerOptions={data.reviewerOptions}
            focusId={focusedBillingRequestId}
          />
        </>
      )}
      {module === "PAYMENT" && (
        <>
          <PaymentForm
            key={editId ?? "new-payment"}
            initial={editInput ?? undefined}
            data={data}
            disabled={!canEdit || busy}
            onSubmit={(payload) => submit("PAYMENT", payload)}
          />
          <ProgressTable
            kind="PAYMENT_REQUEST"
            currentUserId={data.currentUserId}
            focusId={searchParams.get("focusPaymentRequest")}
            payerAccounts={data.payerAccounts}
            rows={data.paymentProgress ?? []}
          />
        </>
      )}
      {module === "EXPENSE" && (
        <>
          <ExpenseForm
            key={editId ?? "new-expense"}
            initial={editInput ?? undefined}
            data={data}
            disabled={!canEdit || busy}
            onSubmit={(payload) => submit("EXPENSE", payload)}
          />
          <ProgressTable
            kind="EXPENSE_CLAIM"
            currentUserId={data.currentUserId}
            focusId={searchParams.get("focusExpenseClaim")}
            rows={data.expenseProgress ?? []}
          />
        </>
      )}
      {module === "PROFILE" && (
        <ProfileForm
          data={data}
          disabled={!canEdit || busy}
          onSubmit={(payload) => submit("PROFILE", payload)}
        />
      )}
    </section>
  );
}

function BillingForm({ data, disabled, onSubmit, initial }: FormProps) {
  const initialInvoiceDate = new Date().toISOString().slice(0, 10);
  const initialDueDate = new Date(`${initialInvoiceDate}T00:00:00`);
  initialDueDate.setDate(initialDueDate.getDate() + 15);
  const [type, setType] = useState<"DOMESTIC" | "INVOICE" | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [contractId, setContractId] = useState("");
  const [billingProfileId, setBillingProfileId] = useState("");
  const [currency, setCurrency] = useState("CNY");
  const [lines, setLines] = useState([emptyLine()]);
  const [invoiceKind, setInvoiceKind] = useState("NORMAL");
  const [bankAccountKey, setBankAccountKey] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(initialInvoiceDate);
  const [dueDate, setDueDate] = useState(initialDueDate.toISOString().slice(0, 10));
  const [clientName, setClientName] = useState("");
  const [clientAddress, setClientAddress] = useState("");
  const [terms, setTerms] = useState(
    "Terms & Conditions Our Account Information is as follows. Wire transfer only.",
  );
  const [confirmationAttachments, setConfirmationAttachments] = useState("");
  const [invoiceApplicantNote, setInvoiceApplicantNote] = useState("");
  const [uploadingConfirmation, setUploadingConfirmation] = useState(false);
  const invalidConfirmationLinks = splitUrls(confirmationAttachments).some(url => !url.startsWith("/uploads/") && !/^https:\/\//i.test(url));
  const reviewRequired = data.approvalPolicies?.BILLING_REQUEST?.reviewRequired !== false;
  const defaultReviewerId = data.approvalPolicies?.BILLING_REQUEST?.defaultReviewerId ?? "";
  const [reviewerId, setReviewerId] = useState(defaultReviewerId);
  useEffect(() => {
    if (!initial) return;
    setType(initial.documentType === "DOMESTIC" ? "DOMESTIC" : "INVOICE");
    setCustomerId(String(initial.customerId ?? "")); setContractId(String(initial.contractId ?? ""));
    setReviewerId(String(initial.reviewerId ?? ""));
    setConfirmationAttachments(Array.isArray(initial.attachmentUrls) ? initial.attachmentUrls.join("\n") : String(initial.attachmentUrls ?? ""));
    const note = String(initial.note ?? "");
    if (note.startsWith("INVOICE_META:")) {
      try {
        const meta = JSON.parse(note.slice(13));
        setBankAccountKey(meta.bankAccountKey ?? ""); setInvoiceDate(meta.invoiceDate ?? initialInvoiceDate); setDueDate(meta.dueDate ?? "");
        setClientName(meta.clientName ?? ""); setClientAddress(meta.clientAddress ?? ""); setTerms(meta.terms ?? ""); setInvoiceApplicantNote(meta.applicantNote ?? "");
      } catch { /* Keep original metadata in the submission payload until explicitly replaced. */ }
    } else {
      const meta = domesticMetadata(note);
      setBillingProfileId(meta.profileId ?? "");
      setInvoiceKind(meta.invoiceKind ?? "NORMAL");
    }
    const items = (initial.items ?? []) as Array<Record<string, unknown>>;
    if (items.length) {
      setCurrency(String(items[0].currency ?? "CNY"));
      setLines(items.map(item => ({ ...emptyLine(), ...item, key: crypto.randomUUID(),
        originalId: String(item.id ?? ""), projectConfirmationId: String(item.projectConfirmationId ?? ""), originalPeriodType: String(item.periodType ?? "MONTH"), originalDescription: String(item.description ?? ""), feeType: String(item.feeType ?? "MONTHLY_FEE"), quantity: String(item.quantity ?? 1), unitPrice: String(item.unitPrice ?? ""), currency: String(item.currency ?? "CNY"), taxRate: String(Number(item.taxRate ?? 0) * 100),
        months: Array.isArray(item.serviceMonths) && item.serviceMonths.length ? item.serviceMonths as string[] : String(item.periodLabel ?? "").split(/[,、]/).filter(Boolean),
        promoPlatform: String(item.promoPlatform ?? ""), targetSite: String(item.targetSite ?? ""), affiliatePlatform: String(item.affiliatePlatform ?? ""), remark: String(item.remark ?? ""),
      })));
    }
  }, [initial]);
  const customerProfiles = data.financeProfiles.filter(
    (row) =>
      row.category === "CUSTOMER_BILLING" &&
      (!row.customerId || row.customerId === customerId),
  );
  const billingProfile = customerProfiles.find(
    (row) => row.id === billingProfileId,
  );
  const contracts = customerId
    ? data.contracts.filter((row) => row.customerId === customerId)
    : [];
  const selectedContract = contracts.find((row) => row.id === contractId);
  useEffect(()=>{const options=(selectedContract?.receivingAccounts??[]).filter(a=>!receivingAccountDisabledReasons(a,{currency,legalEntityKey:selectedContract?.legalEntityKey}).length);if(!options.some(a=>a.key===bankAccountKey))setBankAccountKey(options.find(a=>a.isContractAccount)?.key??options[0]?.key??"");},[contractId,currency,selectedContract,bankAccountKey]);
  const total = useMemo(
    () =>
      lines.reduce((sum, row) => {
        const untaxed = Number(row.quantity || 0) * Number(row.unitPrice || 0);
        return sum + (type === "DOMESTIC" ? untaxed * (1 + Number(row.taxRate || 0) / 100) : untaxed);
      }, 0),
    [lines, type],
  );
  if (!type)
    return (
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Choice
          title="国内发票"
          detail="填写抬头、税号、开户信息及多条含税明细"
          onClick={() => {
            setType("DOMESTIC");
            setCurrency("CNY");
            setLines((rows) => rows.map((row) => ({ ...row, currency: "CNY" })));
          }}
        />
        <Choice
          title="Invoice"
          detail="填写与正式 Invoice 一致的业务字段，审核后由财务预填开具"
          onClick={() => {
            setType("INVOICE");
            setCurrency("USD");
            setLines((rows) => rows.map((row) => ({ ...row, currency: "USD" })));
          }}
        />
      </div>
    );
  const patchLine = (
    key: string,
    patch: Partial<ReturnType<typeof emptyLine>>,
  ) =>
    setLines((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  return (
    <div className="space-y-5 p-5">
      {initial && type === "INVOICE" && <TextField label="申请备注" value={invoiceApplicantNote} setValue={setInvoiceApplicantNote} />}
      <div className="flex items-center justify-between">
        <button
          className="text-sm font-medium text-brand-700"
          onClick={() => setType(null)}
        >
          ← 重选票据类型
        </button>
        <span className="rounded-full bg-brand-50 px-3 py-1 text-xs text-brand-700">
          {type === "DOMESTIC" ? "国内发票" : "Invoice"}
        </span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {reviewRequired ? <SelectField label="审核人" value={reviewerId} setValue={setReviewerId} options={data.reviewerOptions ?? []} /> : <p className="text-sm text-slate-700">按管理员配置，本申请无需初审，提交后交财务处理。</p>}
        <SelectField
          label="客户"
          value={customerId}
          setValue={(v) => {
            setCustomerId(v);
            setClientName(data.customers.find((row) => row.id === v)?.label ?? "");
            setClientAddress("");
            setContractId("");
            setBankAccountKey("");
            setBillingProfileId("");
          }}
          options={data.customers}
        />
        <SelectField
          label={type === "INVOICE" ? "合同（必填）" : "合同（可选）"}
          value={contractId}
          setValue={(value) => {
            setContractId(value);
            const contract = contracts.find((row) => row.id === value);
            setClientAddress(contract?.address ?? "");
            setBankAccountKey((contract?.receivingAccounts ?? []).find(a=>a.currency===currency&&a.isContractAccount)?.key ?? (contract?.receivingAccounts ?? []).find(a=>a.currency===currency)?.key ?? "");
            setLines((rows) =>
              rows.map((row) => ({
                ...row,
                promoPlatform: contract?.promoPlatforms?.[0] ?? "",
                targetSite: contract?.targetSites?.[0] ?? "",
                affiliatePlatform: contract?.affiliatePlatforms?.[0] ?? "",
              })),
            );
          }}
          options={contracts}
        />
        {type === "INVOICE" ? (
          <Field label="币种">
            <select
              className="input"
              value={currency}
              onChange={(event) => {
                const nextCurrency = event.target.value;
                setCurrency(nextCurrency);
                setLines((rows) =>
                  rows.map((row) => ({ ...row, currency: nextCurrency })),
                );
              }}
            >
              <option value="USD">USD — 美元</option>
              <option value="CNY">CNY — 人民币</option>
              <option value="HKD">HKD — 港币</option>
              <option value="EUR">EUR — 欧元</option>
              <option value="GBP">GBP — 英镑</option>
            </select>
          </Field>
        ) : (
          <TextField label="币种" value={currency} setValue={setCurrency} />
        )}
        {type === "DOMESTIC" && (
          <>
            <SelectField
              label="客户开票资料（必选）"
              value={billingProfileId}
              setValue={setBillingProfileId}
              options={customerProfiles}
            />
            <Field label="发票类型">
              <select
                className="input"
                value={invoiceKind}
                onChange={(e) => setInvoiceKind(e.target.value)}
              >
                <option value="SPECIAL">增值税专用发票</option>
                <option value="NORMAL">增值税普通发票</option>
              </select>
            </Field>
            {billingProfile && (
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 md:col-span-3">
                <strong className="text-slate-800">
                  {billingProfile.accountName ?? billingProfile.label}
                </strong>
                <span className="ml-3">
                  税号 {billingProfile.taxNumber ?? "—"}
                </span>
                <span className="ml-3">
                  开户行 {billingProfile.bankName ?? "—"}
                </span>
                <span className="ml-3">
                  账号 {billingProfile.accountNumber ?? "—"}
                </span>
                <span className="ml-3">
                  地址 {billingProfile.address ?? "—"}
                </span>
              </div>
            )}
          </>
        )}
        {type === "INVOICE" && (
          <><Field label="收款账户（必填）">
            <select
              className="input"
              value={bankAccountKey}
              disabled={!contractId}
              onChange={(event) => setBankAccountKey(event.target.value)}
            >
              <option value="">
                {contractId ? "请选择收款账户" : "请先选择合同"}
              </option>
              {(selectedContract?.receivingAccounts ?? []).map((account) => (
                <option key={account.key} value={account.key} disabled={receivingAccountDisabledReasons(account,{currency,legalEntityKey:selectedContract?.legalEntityKey}).length>0}>
                  {account.label}{account.isContractAccount ? "（合同账户）" : ""}{receivingAccountDisabledReasons(account,{currency,legalEntityKey:selectedContract?.legalEntityKey}).length?`（${receivingAccountDisabledReasons(account,{currency,legalEntityKey:selectedContract?.legalEntityKey}).join('；')}）`:''}
                </option>
              ))}
            </select>
          </Field>{(()=>{const selected=selectedContract?.receivingAccounts?.find(a=>a.key===bankAccountKey);if(!selected)return null;return <PaymentAccountDetails title="所选收款账户" details={[{label:"收款人",value:selected.beneficiary||"未配置"},{label:"开户银行／银行名称 Bank Name",value:selected.bankName||"未配置"},{label:"银行账号",value:selected.accountNo||"未配置"},...(["swiftCode","sortCode","routingNumber","iban","bic","bankAddress"] as const).map(key=>({label:BANK_ACCOUNT_FIELD_LABELS[key],value:selected[key]||"未配置"})),{label:"支持货币",value:selected.supportedCurrencies?.join("、")||selected.currency||"未配置"}]}/>;})()}</>
        )}
      </div>
      {type === "INVOICE" && (
        <div className="grid gap-4 rounded-lg border border-[#e7e0ef] bg-slate-50/40 p-4 md:grid-cols-2 xl:grid-cols-4">
          <TextField label="Invoice 日期" type="date" value={invoiceDate} setValue={setInvoiceDate} />
          <TextField label="付款截止日" type="date" value={dueDate} setValue={setDueDate} />
          <TextField label="BILL TO 客户名称" value={clientName} setValue={setClientName} />
          <TextField label="客户地址（可选）" value={clientAddress} setValue={setClientAddress} />
          <div className="md:col-span-2 xl:col-span-4">
            <TextField label="附加条款" value={terms} setValue={setTerms} />
          </div>
        </div>
      )}
      {type === "DOMESTIC" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-100 bg-brand-50/40 px-4 py-3">
          <div>
            <p className="text-xs font-medium text-slate-600">开票金额汇总</p>
            <p className="mt-1 text-xs text-slate-500">
              自动汇总下方全部明细的含税金额
            </p>
          </div>
          <strong className="text-lg text-slate-900">
            {currency} {total.toFixed(2)}
          </strong>
        </div>
      )}
      <div className="space-y-3">
        {lines.map((line, index) => {
          const untaxed =
            Number(line.quantity || 0) * Number(line.unitPrice || 0);
          const tax =
            type === "DOMESTIC"
              ? (untaxed * Number(line.taxRate || 0)) / 100
              : 0;
          return (
            <div
              key={line.key}
              className="rounded-lg border border-slate-200 p-4"
            >
              {initial && <TextField label="明细描述" value={line.originalDescription} setValue={value => patchLine(line.key, { originalDescription: value })} />}
              {initial && line.originalPeriodType === "DATE_RANGE" && <TextField label="服务日期区间（保留原日期区间类型）" value={line.months.join(",")} setValue={value => patchLine(line.key, { months: value ? [value] : [] })} />}
              <div className="mb-3 flex justify-between">
                <strong className="text-sm">开票明细 {index + 1}</strong>
                <button
                  disabled={lines.length === 1 || lines.some(row => Boolean(row.projectConfirmationId))}
                  onClick={() =>
                    setLines((rows) =>
                      rows.filter((row) => row.key !== line.key),
                    )
                  }
                >
                  <Trash2 className="h-4 w-4 text-rose-600" />
                </button>
              </div>
              <div
                className={`grid gap-3 md:grid-cols-2 ${
                  type === "DOMESTIC"
                    ? "xl:grid-cols-[1.1fr_1.35fr_1fr_0.8fr_0.9fr]"
                    : "xl:grid-cols-4"
                }`}
              >
                <Field label="费用类型">
                  <select
                    className="input"
                    value={line.feeType}
                    onChange={(e) =>
                      patchLine(line.key, { feeType: e.target.value })
                    }
                  >
                    <option value="MONTHLY_FEE">月度服务费</option>
                    <option value="SALES_COMMISSION">销售佣金</option>
                    <option value="AFFILIATE_FEE">联盟商费用</option>
                    <option value="SINGLE_CHANNEL_FEE">单渠道费用</option>
                  </select>
                </Field>
                <Field label="服务所属月份（必填，可多选）">
                  <details className="group relative">
                    <summary className="input flex min-h-10 cursor-pointer list-none items-center justify-between">
                      <span
                        className={
                          line.months.length
                            ? "text-slate-800"
                            : "text-slate-500"
                        }
                      >
                        {line.months.length
                          ? line.months.join("、")
                          : "请选择服务月份"}
                      </span>
                      <span
                        aria-hidden
                        className="text-slate-500 transition-transform group-open:rotate-180"
                      >
                        ⌄
                      </span>
                    </summary>
                    <div className="absolute z-20 mt-1 max-h-60 w-full min-w-44 overflow-y-auto rounded-md border border-[#dcd4e7] bg-white p-2 shadow-lg">
                      {monthOptions().map((month) => (
                        <label
                          key={month}
                          className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-brand-50"
                        >
                          <input
                            type="checkbox"
                            checked={line.months.includes(month)}
                            onChange={(event) =>
                              patchLine(line.key, {
                                months: event.target.checked
                                  ? [...line.months, month].sort()
                                  : line.months.filter(
                                      (value) => value !== month,
                                    ),
                              })
                            }
                          />
                          {month}
                        </label>
                      ))}
                    </div>
                  </details>
                </Field>
                {type === "INVOICE" && (
                  <TextField
                    label="数量"
                    type="number"
                    value={line.quantity}
                    setValue={(v) => patchLine(line.key, { quantity: v })}
                  />
                )}
                {type === "INVOICE" && (
                  <Field label="货币">
                    <select
                      className="input"
                      value={line.currency}
                      onChange={(event) => {
                        const nextCurrency = event.target.value.toUpperCase();
                        setCurrency(nextCurrency);
                        setLines((rows) =>
                          rows.map((row) => ({ ...row, currency: nextCurrency })),
                        );
                      }}
                    >
                      <option value="USD">USD — 美元</option>
                      <option value="CNY">CNY — 人民币</option>
                      <option value="HKD">HKD — 港币</option>
                      <option value="EUR">EUR — 欧元</option>
                      <option value="GBP">GBP — 英镑</option>
                      <option value="JPY">JPY — 日元</option>
                    </select>
                  </Field>
                )}
                <TextField
                  label={
                    type === "DOMESTIC" ? `不含税金额 ${currency}` : "单价"
                  }
                  type="number"
                  value={line.unitPrice}
                  setValue={(v) =>
                    patchLine(
                      line.key,
                      type === "DOMESTIC"
                        ? { unitPrice: v, quantity: "1" }
                        : { unitPrice: v },
                    )
                  }
                />
                {type === "DOMESTIC" && (
                  <TextField
                    label="税率 %"
                    type="number"
                    value={line.taxRate}
                    setValue={(v) => patchLine(line.key, { taxRate: v })}
                  />
                )}
                {type === "INVOICE" && (
                  <>
                    <Field label="推广平台">
                      <select
                        className="input"
                        value={line.promoPlatform}
                        onChange={(event) =>
                          patchLine(line.key, {
                            promoPlatform: event.target.value,
                          })
                        }
                      >
                        <option value="">请选择</option>
                        {(selectedContract?.promoPlatforms ?? []).map(
                          (value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ),
                        )}
                      </select>
                    </Field>
                    <Field label="目标站点">
                      <select
                        className="input"
                        value={line.targetSite}
                        onChange={(event) =>
                          patchLine(line.key, {
                            targetSite: event.target.value,
                          })
                        }
                      >
                        <option value="">请选择</option>
                        {(selectedContract?.targetSites ?? []).map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="联盟平台">
                      <select
                        className="input"
                        value={line.affiliatePlatform}
                        onChange={(event) =>
                          patchLine(line.key, {
                            affiliatePlatform: event.target.value,
                          })
                        }
                      >
                        <option value="">请选择</option>
                        {(selectedContract?.affiliatePlatforms ?? []).map(
                          (value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ),
                        )}
                      </select>
                    </Field>
                    <TextField
                      label="备注"
                      value={line.remark}
                      setValue={(v) => patchLine(line.key, { remark: v })}
                    />
                  </>
                )}
                <div className="rounded-md bg-slate-50 p-2 text-xs text-slate-600">
                  <p>{type === "DOMESTIC" ? "不含税金额" : "明细金额"} {untaxed.toFixed(2)}</p>
                  {type === "DOMESTIC" && (
                    <>
                      <p>税额 {tax.toFixed(2)}</p>
                      <strong className="text-slate-900">
                        开票金额 {(untaxed + tax).toFixed(2)}
                      </strong>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <AttachmentInput label="请上传客户确认金额截图" scope="BILLING" value={confirmationAttachments} onChange={setConfirmationAttachments} disabled={disabled} onUploadingChange={setUploadingConfirmation} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          className="btn-secondary"
          onClick={() =>
            setLines((rows) => [...rows, { ...emptyLine(), currency }])
          }
        >
          <Plus className="h-4 w-4" />
          添加明细
        </button>
        <div className="flex items-center gap-4">
          <strong>
            {type === "DOMESTIC" ? "含税合计" : "合计"} {currency}{" "}
            {total.toFixed(2)}
          </strong>
          <button
            className="btn-primary"
              disabled={
                disabled || uploadingConfirmation || invalidConfirmationLinks ||
              (reviewRequired && !reviewerId) ||
              !customerId ||
              (type === "INVOICE" && !contractId) ||
              (type === "INVOICE" && !bankAccountKey) ||
              (type === "DOMESTIC" && !billingProfileId) ||
              lines.some((row) => !row.months.length) ||
              total <= 0
            }
            onClick={() =>
              onSubmit({
                documentType: type,
                attachmentUrls: splitUrls(confirmationAttachments),
                reviewerId,
                customerId,
                contractId: contractId || undefined,
                note:
                  type === "DOMESTIC"
                    ? `开票资料:${billingProfileId};发票类型:${invoiceKind}`
                    : `INVOICE_META:${JSON.stringify({
                        bankAccountKey,
                        invoiceDate,
                        dueDate,
                        clientName,
                        clientAddress,
                        terms,
                        applicantNote: initial ? invoiceApplicantNote : lines
                          .map((row) => row.remark.trim())
                          .filter(Boolean)
                          .join("\n"),
                      })}`,
                items: lines.map((row) => ({
                  id: row.originalId || undefined,
                  description: row.originalDescription ? row.originalDescription :
                    type === "INVOICE"
                      ? [
                          data.customers.find((item) => item.id === customerId)
                            ?.label,
                          row.promoPlatform,
                          row.targetSite,
                          row.affiliatePlatform,
                          row.months.join("、"),
                          row.feeType === "MONTHLY_FEE"
                            ? "月度服务费"
                            : row.feeType === "SALES_COMMISSION"
                              ? "销售佣金"
                              : row.feeType === "AFFILIATE_FEE"
                                ? "联盟商费用"
                                : "单渠道费用",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : row.feeType,
                  feeType: row.feeType,
                  currency: row.currency,
                  periodType: row.originalPeriodType,
                  periodLabel: row.months.join(","),
                  serviceMonths: row.originalPeriodType === "DATE_RANGE" ? [] : row.months,
                  quantity: Number(row.quantity),
                  unitPrice: Number(row.unitPrice),
                  netAmount: Number(row.quantity) * Number(row.unitPrice),
                  promoPlatform: row.promoPlatform || undefined,
                  targetSite: row.targetSite || undefined,
                  affiliatePlatform: row.affiliatePlatform || undefined,
                  taxRate:
                    type === "DOMESTIC" ? Number(row.taxRate) / 100 : undefined,
                  remark: row.remark,
                })) as ManualBillingItemInput[],
              })
            }
          >
            提交开票申请
          </button>
        </div>
      </div>
    </div>
  );
}

function AttachmentInput({ label, scope, value, onChange, disabled, onUploadingChange }: { label: string; scope: "PAYMENT" | "EXPENSE" | "BILLING"; value: string; onChange: (value: string) => void; disabled?: boolean; onUploadingChange?: (uploading: boolean) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadLock = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const urls = splitUrls(value);
  const setUrls = (next: string[]) => onChange([...new Set(next)].join("\n"));
  async function uploadFiles(files: File[]) {
    if (!files.length || disabled || uploadLock.current) return;
    uploadLock.current = true;
    setUploading(true); onUploadingChange?.(true); setError("");
    const uploaded: string[] = [];
    const failures: string[] = [];
    for (const file of files) {
      try {
        const form = new FormData(); form.set("file", file); form.set("scope", scope);
        const response = await fetch("/api/finance/attachments/stage", { method: "POST", body: form });
        if (!response.ok) throw new Error(await readApiError(response, `${file.name} 上传失败`));
        const body = await response.json() as { fileUrl?: string };
        if (!body.fileUrl) throw new Error(`${file.name} 上传失败`);
        uploaded.push(body.fileUrl);
      } catch (uploadError) {
        failures.push(uploadError instanceof Error ? uploadError.message : `${file.name} 上传失败`);
      }
    }
    if (uploaded.length) setUrls([...urls, ...uploaded]);
    if (failures.length) setError(failures.join("；"));
    uploadLock.current = false;
    setUploading(false); onUploadingChange?.(false);
    if (inputRef.current) inputRef.current.value = "";
  }
  function pasteFiles(event: ClipboardEvent<HTMLDivElement>) {
    const files = Array.from(event.clipboardData.items).filter(item => item.kind === "file").map(item => item.getAsFile()).filter((file): file is File => Boolean(file));
    if (files.length) { event.preventDefault(); void uploadFiles(files); }
  }
  return <Field label={label} wide>
    <div onPaste={pasteFiles} tabIndex={0} className="rounded-lg border border-dashed border-[#dcd4e7] bg-[#faf8ff] p-3 outline-none transition focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-100">
      <input ref={inputRef} hidden type="file" multiple disabled={disabled || uploading} onChange={event => void uploadFiles(Array.from(event.target.files || []))} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary btn-sm" disabled={disabled || uploading} onClick={() => inputRef.current?.click()}><Upload className="h-3.5 w-3.5" />{uploading ? "上传中…" : "选择本地文件（可多选）"}</button>
        <span className="inline-flex items-center gap-1 text-xs text-slate-600"><Paperclip className="h-3.5 w-3.5" />也可复制文件后直接粘贴到此区域</span>
      </div>
      <div className="mt-3 flex items-start gap-2"><Link2 className="mt-2.5 h-4 w-4 shrink-0 text-slate-500" /><textarea aria-label={`${label}外部链接`} disabled={disabled || uploading} className="input min-h-16" value={urls.filter(url => !url.startsWith("/uploads/")).join("\n")} onChange={event => setUrls([...urls.filter(url => url.startsWith("/uploads/")), ...splitUrls(event.target.value)])} placeholder="也可填写 HTTPS 附件链接，每行一条或用逗号分隔" /></div>
      {urls.some(url => !url.startsWith("/uploads/") && !/^https:\/\//i.test(url)) && <p role="alert" className="mt-2 text-xs text-rose-700">外部附件请使用 HTTPS 链接。</p>}
      {urls.length > 0 && <ul className="mt-3 space-y-1.5" aria-label={`${label}清单`}>{urls.map((url, index) => <li key={`${url}-${index}`} className="flex min-w-0 items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs"><FileText className="h-4 w-4 shrink-0 text-slate-400" /><a href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-brand-700 hover:underline">{url.startsWith("/uploads/") ? decodeURIComponent(url.split("/").pop() || `本地附件 ${index + 1}`) : url}</a><button type="button" aria-label={`移除附件 ${index + 1}`} disabled={disabled || uploading} className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300" onClick={() => setUrls(urls.filter((_, itemIndex) => itemIndex !== index))}><X className="h-3.5 w-3.5" /></button></li>)}</ul>}
      {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      <p className="mt-2 text-xs text-slate-500">单个本地文件不超过 20MB；支持 PDF、图片、Office、CSV、TXT 和 ZIP。</p>
    </div>
  </Field>;
}

function PaymentForm({ data, disabled, onSubmit, initial }: FormProps) {
  const [paymentItems, setPaymentItems] = useState<Array<{description: string; amount: number; currency?: string; invoiceUrls?: string | string[]}>>(() => (initial?.items ?? []) as Array<{description: string; amount: number; currency?: string; invoiceUrls?: string | string[]}>);
  const itemTotal = paymentItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const currencies = ACCOUNT_CURRENCIES;
  const currencySymbol: Record<string, string> = { CNY: "¥", USD: "$", HKD: "HK$", EUR: "€", GBP: "£", JPY: "¥", CAD: "C$", AUD: "A$", SGD: "S$", CHF: "CHF", AED: "د.إ", INR: "₹", KRW: "₩", THB: "฿", MYR: "RM", PHP: "₱", IDR: "Rp", TWD: "NT$" };
  const reviewRequired = data.approvalPolicies?.PAYMENT_REQUEST?.reviewRequired !== false;
  const defaultReviewerId = data.approvalPolicies?.PAYMENT_REQUEST?.defaultReviewerId ?? "";
  const [form, setForm] = useState({
    category: "SUPPLIER",
    payerEntityId: "",
    payerAccountId: "",
    payeeAccountId: "",
    payeeName: "",
    reason: "",
    currency: "CNY",
    amount: "",
    scheduledAt: new Date().toISOString().slice(0, 10),
    billingRequestId: "",
    receiptId: "",
    attachmentUrls: "",
    note: "",
    reviewerId: defaultReviewerId,
  });
  const [showErrors, setShowErrors] = useState(false);
  useEffect(() => {
    if (!initial) return;
    const mapped = { ...initial, category: initial.supplierType, payeeName: initial.supplierName,
      payerEntityId: data.companyEntities.find(row => row.label === initial.payerEntity)?.id ?? initial.payerEntity,
      payerAccountId: initial.payerAccountProfileId, payeeAccountId: initial.payeeAccountProfileId ?? initial.payeeMode,
      billingRequestId: initial.relatedInvoiceId, receiptId: initial.relatedReceiptId };
    setForm(current => Object.fromEntries(Object.entries(current).map(([key, value]) => [key, key === "attachmentUrls" && Array.isArray(initial[key]) ? initial[key].join("\n") : mapped[key as keyof typeof mapped] == null ? value : String(mapped[key as keyof typeof mapped])])) as typeof current);
  }, [initial]);
  const payeeAccounts = data.payeeAccounts.filter((row) => isPayeeCategoryAllowed(form.category, row.accountType ?? ""));
  const selectedPayee = payeeAccounts.find((row) => row.id === form.payeeAccountId);
  const payerAccounts = data.payerAccounts;
  useEffect(()=>{const selected=data.payerAccounts.find(a=>a.id===form.payerAccountId);if(selected&&paymentAccountReasons(selected,form.currency,form.payerEntityId).length)setForm(current=>({...current,payerAccountId:""}));},[form.currency,form.payerEntityId,form.payerAccountId,data.payerAccounts]);
  const errors = [!form.payerEntityId && "请选择付款主体", !form.payerAccountId && "请选择付款账户", reviewRequired && !form.reviewerId && "请选择审核人", !form.payeeName.trim() && "请填写收款对象", (!Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0) && "请填写大于 0 的金额"].filter(Boolean) as string[];
  const patch = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const chooseEntity = (entityId: string) => {
    const matching=data.payerAccounts.filter(account=>paymentAccountReasons(account,form.currency,entityId).length===0);
    setForm(current=>({...current,payerEntityId:entityId,payerAccountId:matching[0]?.id??""}));
  };
  return (
    <FormGrid>
      <Field label="付款分类">
        <select
          className="input"
          value={form.category}
          onChange={(e) => {
            const category = e.target.value;
            setForm((current) => {
              const selected = data.payeeAccounts.find((row) => row.id === current.payeeAccountId);
              const keepAccount = !selected || isPayeeCategoryAllowed(category, selected.accountType ?? "");
              return { ...current, category, payeeAccountId: keepAccount ? current.payeeAccountId : "", payeeName: keepAccount ? current.payeeName : "" };
            });
          }}
        >
          <option value="SUPPLIER">公司采购付款</option>
          <option value="CHANNEL">渠道商付款</option>
          <option value="AFFILIATE">联盟商固费付款</option>
          <option value="TAX">税费</option>
          <option value="PAYROLL">薪酬</option>
          <option value="OTHER">其他</option>
        </select>
      </Field>
      <SelectField
        label={reviewRequired ? "审核人" : "无需初审（按管理员配置）"}
        disabled={!reviewRequired}
        value={form.reviewerId}
        setValue={(v) => patch("reviewerId", v)}
        options={data.reviewerOptions ?? []}
      />
      <SelectField
        label="付款主体"
        value={form.payerEntityId}
        setValue={chooseEntity}
        options={data.companyEntities}
      />
<Field label="付款账户"><PaymentAccountSelector accounts={payerAccounts} currency={form.currency} entity={form.payerEntityId} value={form.payerAccountId} onChange={v=>patch("payerAccountId",v)}/></Field>
      <SelectField
        label="系统已有收款账户"
        value={form.payeeAccountId}
        setValue={(v) => {
          const selected = payeeAccounts.find((row) => row.id === v);
          setForm((current) => ({ ...current, payeeAccountId: v, payeeName: selected?.accountName ?? "", currency: selected?.currency ?? current.currency }));
        }}
        options={[{ id: "NONE", label: "无收款账户（手动填写户名）" }, { id: "PAYONEER", label: "Payoneer账号（手动填写户名）" }, ...payeeAccounts]}
      />
      {selectedPayee && <div className="md:col-span-2 xl:col-span-3">
        <p className="mb-3 text-sm font-medium text-slate-900">收款账户资料</p>
        <dl className="grid gap-x-6 gap-y-3 rounded-lg bg-slate-50 p-4 text-sm md:grid-cols-2 xl:grid-cols-3">
          {financePayeeDetails({ ...selectedPayee, name: selectedPayee.label }).map((item) => <div key={item.label} className="min-w-0"><dt className="text-xs text-slate-600">{item.label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-slate-900">{item.value}</dd></div>)}
        </dl>
        <p className="mt-2 text-xs text-slate-600">提交时保存上述账户资料快照，后续资料变更不会覆盖本申请。</p>
      </div>}
      <TextField
        label="收款对象 / 户名"
        value={form.payeeName}
        setValue={(v) => patch("payeeName", v)}
      />
      <TextField
        label="付款事由"
        value={form.reason}
        setValue={(v) => patch("reason", v)}
      />
      <Field label="币种"><select className="input" value={form.currency} onChange={(e) => patch("currency", e.target.value)}>{!currencies.includes(form.currency) && <option value={form.currency}>{form.currency}</option>}{currencies.map((code) => <option key={code} value={code}>{code}{currencySymbol[code] ? ` · ${currencySymbol[code]}` : ""}</option>)}</select></Field>
      <p className="self-end pb-2 text-sm font-medium text-slate-700">金额符号：{currencySymbol[form.currency] ?? form.currency}</p>
      {paymentItems.length ? <Field label="金额（按明细合计）"><input className="input bg-slate-50" readOnly value={itemTotal.toFixed(2)} /></Field> : <TextField label="金额" type="number" value={form.amount} setValue={(v) => patch("amount", v)} />}
      {paymentItems.length > 0 && <div className="col-span-full space-y-3"><p className="text-sm font-medium">付款明细（原单全部明细）</p>{paymentItems.map((item, index) => <div key={index} className="grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-3"><TextField label={`明细 ${index + 1} 内容`} value={item.description} setValue={value => setPaymentItems(items => items.map((row,i) => i === index ? {...row,description:value} : row))} /><TextField label="明细金额" type="number" value={String(item.amount)} setValue={value => setPaymentItems(items => items.map((row,i) => i === index ? {...row,amount:Number(value)} : row))} /><p className="self-center text-sm text-slate-600">币种：{form.currency}</p><AttachmentInput label="明细附件" scope="PAYMENT" value={Array.isArray(item.invoiceUrls) ? item.invoiceUrls.join("\n") : String(item.invoiceUrls ?? "")} onChange={value => setPaymentItems(items => items.map((row,i) => i === index ? {...row,invoiceUrls:splitUrls(value)} : row))} disabled={disabled} /></div>)}</div>}
      <TextField
        label="计划付款日"
        type="date"
        value={form.scheduledAt}
        setValue={(v) => patch("scheduledAt", v)}
      />
      <SelectField
        label="关联开票申请（可选）"
        value={form.billingRequestId}
        setValue={(v) => patch("billingRequestId", v)}
        options={data.billingRequests}
      />
      <SelectField
        label="关联到账记录（可选）"
        value={form.receiptId}
        setValue={(v) => patch("receiptId", v)}
        options={data.receipts}
      />
      <AttachmentInput label="付款附件" scope="PAYMENT" value={form.attachmentUrls} onChange={(v) => patch("attachmentUrls", v)} disabled={disabled} />
      <Field label="备注" wide>
        <textarea
          className="input min-h-20"
          value={form.note}
          onChange={(e) => patch("note", e.target.value)}
        />
      </Field>
      <Submit
        disabled={disabled}
        onClick={() => {
          setShowErrors(true);
          if (errors.length) return;
          onSubmit({
            reviewerId: form.reviewerId,
            supplierName: form.payeeName,
            supplierType: form.category,
            accountName:
              data.payeeAccounts.find((row) => row.id === form.payeeAccountId)
                ?.accountName ?? form.payeeName,
            bankName: data.payeeAccounts.find(
              (row) => row.id === form.payeeAccountId,
            )?.bankName,
            accountNumber:
              data.payeeAccounts.find((row) => row.id === form.payeeAccountId)
                ?.accountNumber ?? "",
            payerEntity: data.companyEntities.find(
              (row) => row.id === form.payerEntityId,
            )?.label,
            payerAccountProfileId: form.payerAccountId,
            payeeAccountProfileId: ["NONE", "PAYONEER"].includes(form.payeeAccountId) ? undefined : form.payeeAccountId || undefined,
            payeeMode: form.payeeAccountId === "PAYONEER" ? "PAYONEER" : selectedPayee ? "PROFILE" : "NONE",
            reason: form.reason,
            currency: form.currency,
            amount: paymentItems.length ? Math.round(itemTotal * 100) / 100 : Number(form.amount),
            ...(paymentItems.length ? {items: paymentItems.map(item => ({...item,currency:form.currency}))} : {}),
            scheduledAt: form.scheduledAt,
            relatedInvoiceId: form.billingRequestId || undefined,
            relatedReceiptId: form.receiptId || undefined,
            attachmentUrls: splitUrls(form.attachmentUrls),
            note: form.note,
          });
        }}
      >
        提交付款申请
      </Submit>
      {showErrors && errors.length > 0 && <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-medium text-rose-800 md:col-span-2 xl:col-span-3">无法提交：{errors.join("；")}</div>}
    </FormGrid>
  );
}

function ExpenseForm({ data, disabled, onSubmit, initial }: FormProps) {
  const [firstMetadata, setFirstMetadata] = useState<Record<string, unknown>>(() => ((initial?.items ?? []) as Array<Record<string, unknown>>)[0] ?? {});
  const [extraItems, setExtraItems] = useState<Array<Record<string, unknown>>>(() => ((initial?.items ?? []) as Array<Record<string, unknown>>).slice(1));
  const reviewRequired = data.approvalPolicies?.EXPENSE_CLAIM?.reviewRequired !== false;
  const defaultReviewerId = data.approvalPolicies?.EXPENSE_CLAIM?.defaultReviewerId ?? "";
  const [form, setForm] = useState({
    entityId: "",
    expenseType: "SOFTWARE",
    customType: "",
    description: "",
    expenseDate: new Date().toISOString().slice(0, 10),
    currency: "CNY",
    amount: "",
    reimbursementAccountId: "",
    accountName: "",
    accountNumber: "",
    attachmentUrls: "",
    note: "",
    reviewerId: defaultReviewerId,
  });
  const patch = (key: keyof typeof form, value: string) =>
    setForm({ ...form, [key]: value });
  useEffect(() => {
    if (!initial) return;
    const first = ((initial.items ?? []) as Array<Record<string, unknown>>)[0] ?? {};
    const mapped: Record<string, unknown> = { ...initial, ...first, entityId: data.companyEntities.find(row => row.label === initial.reimbursementEntity)?.id ?? initial.reimbursementEntity };
    setForm(current => Object.fromEntries(Object.entries(current).map(([key, value]) => [key, key === "attachmentUrls" && Array.isArray(initial[key]) ? initial[key].join("\n") : mapped[key] == null ? value : String(mapped[key])])) as typeof current);
  }, [initial]);
  const employeeAccounts = data.financeProfiles.filter(
    (row) => row.category === "EMPLOYEE_REIMBURSEMENT",
  );
  return (
    <FormGrid>
      <SelectField
        label={reviewRequired ? "审核人" : "无需初审（按管理员配置）"}
        disabled={!reviewRequired}
        value={form.reviewerId}
        setValue={(v) => patch("reviewerId", v)}
        options={data.reviewerOptions ?? []}
      />
      <SelectField
        label="报销主体"
        value={form.entityId}
        setValue={(v) => patch("entityId", v)}
        options={data.companyEntities}
      />
      <Field label="费用类型">
        <select
          className="input"
          value={form.expenseType}
          onChange={(e) => patch("expenseType", e.target.value)}
        >
          <option value="SOFTWARE">软件工具</option>
          <option value="TRAVEL">差旅</option>
          <option value="TRANSPORT">交通</option>
          <option value="ENTERTAINMENT">招待</option>
          <option value="OFFICE">办公</option>
          <option value="OTHER">自定义</option>
        </select>
      </Field>
      {form.expenseType === "OTHER" && (
        <TextField
          label="自定义费用类型"
          value={form.customType}
          setValue={(v) => patch("customType", v)}
        />
      )}
      <TextField
        label="费用内容"
        value={form.description}
        setValue={(v) => patch("description", v)}
      />
      <TextField
        label="费用日期"
        type="date"
        value={form.expenseDate}
        setValue={(v) => patch("expenseDate", v)}
      />
      <TextField
        label="币种"
        value={form.currency}
        setValue={(v) => patch("currency", v.toUpperCase())}
      />
      <TextField
        label="金额"
        type="number"
        value={form.amount}
        setValue={(v) => patch("amount", v)}
      />
      <SelectField
        label="已有报销账户"
        value={form.reimbursementAccountId}
        setValue={(v) => patch("reimbursementAccountId", v)}
        options={employeeAccounts}
      />
      <TextField
        label="自定义收款户名"
        value={form.accountName}
        setValue={(v) => patch("accountName", v)}
      />
      <TextField
        label="自定义收款账号"
        value={form.accountNumber}
        setValue={(v) => patch("accountNumber", v)}
      />
      <AttachmentInput label="发票 / 凭证附件" scope="EXPENSE" value={form.attachmentUrls} onChange={(v) => patch("attachmentUrls", v)} disabled={disabled} />
      <Field label="备注" wide>
        <textarea
          className="input min-h-20"
          value={form.note}
          onChange={(e) => patch("note", e.target.value)}
        />
      </Field>
      <Submit
        disabled={
          disabled ||
          !form.entityId ||
          (reviewRequired && !form.reviewerId) ||
          !form.description ||
          Number(form.amount) <= 0 ||
          (!form.reimbursementAccountId &&
            (!form.accountName || !form.accountNumber))
        }
        onClick={() =>
          onSubmit({
            reviewerId: form.reviewerId,
            reimbursementEntity:
              data.companyEntities.find((row) => row.id === form.entityId)
                ?.label ?? "",
            currency: form.currency,
            accountName:
              data.financeProfiles.find(
                (row) => row.id === form.reimbursementAccountId,
              )?.accountName ?? form.accountName,
            accountNumber:
              data.financeProfiles.find(
                (row) => row.id === form.reimbursementAccountId,
              )?.accountNumber ?? form.accountNumber,
            note: form.note,
            attachmentUrls: splitUrls(form.attachmentUrls),
            items: [
              {
                ...firstMetadata,
                description: form.description,
                expenseType:
                  form.expenseType === "OTHER"
                    ? form.customType
                    : form.expenseType,
                expenseDate: form.expenseDate,
                amount: Number(form.amount),
                invoiceUrls: initial ? (firstMetadata.invoiceUrls ?? []) : splitUrls(form.attachmentUrls),
              },
              ...extraItems,
            ],
          })
        }
      >
        {initial ? "保存修改并重新提交" : "提交费用报销"}
      </Submit>
      {initial && <div className="col-span-full grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-3">{["invoiceTitle", "invoiceNumber", "remark"].map(key => <TextField key={key} label={key === "invoiceTitle" ? "明细 1 发票抬头" : key === "invoiceNumber" ? "明细 1 发票号码" : "明细 1 备注"} value={String(firstMetadata[key] ?? "")} setValue={value => setFirstMetadata(item => ({...item,[key]:value}))} />)}<AttachmentInput scope="EXPENSE" label="明细 1 附件" value={Array.isArray(firstMetadata.invoiceUrls) ? firstMetadata.invoiceUrls.join("\n") : ""} onChange={value => setFirstMetadata(item => ({...item,invoiceUrls:splitUrls(value)}))} /></div>}
      {extraItems.map((item, index) => <div key={index} className="col-span-full rounded-lg border border-slate-200 p-4"><p className="mb-3 font-medium">报销明细 {index + 2}</p><div className="grid gap-3 md:grid-cols-3">{["description", "expenseType", "expenseDate", "amount", "invoiceTitle", "invoiceNumber", "remark"].map(key => <TextField key={key} label={({description:"费用内容",expenseType:"费用类型",expenseDate:"发生日期",amount:"金额",invoiceTitle:"发票抬头",invoiceNumber:"发票号码",remark:"备注"} as Record<string,string>)[key]} type={key === "amount" ? "number" : key === "expenseDate" ? "date" : "text"} value={String(item[key] ?? "")} setValue={value => setExtraItems(items => items.map((row, i) => i === index ? { ...row, [key]: key === "amount" ? Number(value) : value } : row))} />)}</div><AttachmentInput scope="EXPENSE" label="明细附件" value={Array.isArray(item.invoiceUrls) ? item.invoiceUrls.join("\n") : ""} onChange={value => setExtraItems(items => items.map((row,i) => i === index ? {...row,invoiceUrls:splitUrls(value)} : row))} /></div>)}
    </FormGrid>
  );
}

function ProfileForm({ data, disabled, onSubmit }: FormProps) {
  const [category, setCategory] = useState<ProfileCategory>("CUSTOMER_BILLING");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [manualAffiliate, setManualAffiliate] = useState(false);
  const emptyProfile = () => ({
    canReceive: false, canPay: true,
    ownerObjectId: "",
    legalEntityKey: "",
    name: "",
    accountName: "",
    accountNumber: "",
    bankName: "",
    swiftCode: "", sortCode: "", iban: "", bic: "", beneficiary: "", supportedCurrencies: "",
    bankAddress: "",
    payeeAddress: "",
    routingNumber: "",
    bankAccountType: "",
    country: "",
    accountHolderType: "",
    accountHolderMobile: "",
    accountHolderEmail: "",
    note: "",
    currency: ["CHANNEL_PAYEE", "AFFILIATE_PAYEE"].includes(category) ? "USD" : "CNY",
  });
  const [form, setForm] = useState(emptyProfile);
  const existing = data.financeProfiles.filter((row) => row.category === category);
  const patch = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const nameOptions =
    category === "CUSTOMER_BILLING"
      ? data.customerOptions ?? data.customers
      : category === "CHANNEL_PAYEE"
        ? data.channelAccountOptions ?? []
        : category === "EMPLOYEE_REIMBURSEMENT"
          ? data.employeeAccountOptions ?? []
          : category === "AFFILIATE_PAYEE"
            ? data.affiliateOptions ?? []
            : [];
  const usesSystemName = ["CUSTOMER_BILLING", "CHANNEL_PAYEE", "EMPLOYEE_REIMBURSEMENT"].includes(category);
  const companyLabel = ["CUSTOMER_BILLING", "COMPANY_PAYER", "SUPPLIER_PAYEE"].includes(category)
    ? category === "COMPANY_PAYER" ? "公司名称/发票抬头/账户名称" : "公司名称/发票抬头"
    : "账户名称";
  const startNew = () => {
    setEditingId("");
    setManualAffiliate(false);
    setForm(emptyProfile());
    setEditorOpen(true);
  };
  const startEdit = (row: FinanceObjectOption) => {
    setEditingId(row.id);
    setManualAffiliate(category === "AFFILIATE_PAYEE");
    setForm({
      canReceive: row.canReceive ?? false, canPay: row.canPay ?? true,
      ownerObjectId: row.ownerObjectId ?? "",
      legalEntityKey: row.legalEntityKey ?? "",
      name: row.label,
      accountName: row.accountName ?? "",
      accountNumber: row.accountNumber ?? "",
      bankName: row.bankName ?? "",
      swiftCode: row.swiftCode ?? row.taxNumber ?? "", sortCode: row.sortCode??"", iban:row.iban??"", bic:row.bic??"", beneficiary:row.beneficiary??"", supportedCurrencies:(row.supportedCurrencies??[row.currency??"CNY"]).join(","),
      bankAddress: row.bankAddress ?? row.address ?? "",
      payeeAddress: row.payeeAddress ?? "",
      routingNumber: row.routingNumber ?? "",
      bankAccountType: row.bankAccountType ?? "",
      country: row.country ?? "",
      accountHolderType: row.accountHolderType ?? "",
      accountHolderMobile: row.accountHolderMobile ?? "",
      accountHolderEmail: row.accountHolderEmail ?? "",
      note: row.note ?? "",
      currency: row.currency ?? (["CHANNEL_PAYEE", "AFFILIATE_PAYEE"].includes(category) ? "USD" : "CNY"),
    });
    setEditorOpen(true);
  };
  return (
    <div className="space-y-5 p-5">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(profileLabels) as ProfileCategory[]).map((key) => (
          <button
            key={key}
            onClick={() => {
              setCategory(key);
              setEditorOpen(false);
              setEditingId("");
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${category === key ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}
          >
            {key === "SUPPLIER_PAYEE" ? "公司采购供应商" : profileLabels[key]}
          </button>
        ))}
      </div>

      {!editorOpen && (
        <>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{category === "SUPPLIER_PAYEE" ? "公司采购供应商" : profileLabels[category]}</h3>
              <p className="mt-1 text-xs text-slate-500">统一维护账户资料，保存后可在付款、开票和报销流程中直接选择。</p>
            </div>
            <button className="btn-primary" onClick={startNew} disabled={disabled}>
              <Plus className="h-4 w-4" /> 新增资料
            </button>
          </div>
          {existing.length ? (
            <div className="overflow-hidden rounded-lg border border-slate-200">
              {existing.map((row) => (
                <div key={row.id} className="flex items-center justify-between gap-4 border-b border-slate-100 p-4 last:border-b-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">{row.label}</p>
                    <p className="mt-1 truncate text-xs text-slate-500">{row.accountName || row.subtitle || "未填写账户名称"}{row.accountNumber ? ` · ${row.accountNumber}` : ""}</p>
                  </div>
                  {row.editable !== false && (
                    <button className="btn-secondary shrink-0" onClick={() => startEdit(row)}>编辑</button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 px-5 py-10 text-center text-sm text-slate-500">暂无已保存资料，点击“新增资料”开始创建。</div>
          )}
        </>
      )}

      {editorOpen && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-slate-900">{editingId ? "编辑资料" : "新增资料"}</h3>
              <p className="mt-1 text-xs text-slate-500">{category === "SUPPLIER_PAYEE" ? "公司采购供应商" : profileLabels[category]}</p>
            </div>
            <button className="btn-secondary" onClick={() => setEditorOpen(false)}>取消</button>
          </div>
          {category === "COMPANY_PAYER" && <fieldset className="mb-4 flex gap-6 text-sm"><legend className="mb-2 font-medium">账户用途（至少选择一项）</legend><label><input type="checkbox" checked={form.canReceive} onChange={e=>setForm(v=>({...v,canReceive:e.target.checked}))}/> 可收款</label><label><input type="checkbox" checked={form.canPay} onChange={e=>setForm(v=>({...v,canPay:e.target.checked}))}/> 可付款</label></fieldset>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {usesSystemName ? (
              <SelectField
                label="资料名称"
                value={form.ownerObjectId}
                setValue={(id) => {
                  const selected = nameOptions.find((row) => row.id === id);
                  patch("ownerObjectId", id);
                  setForm((current) => ({ ...current, ownerObjectId: id, name: selected?.label ?? "", accountName: current.accountName || selected?.accountName || selected?.label || "" }));
                }}
                options={nameOptions}
              />
            ) : category === "AFFILIATE_PAYEE" && !manualAffiliate ? (
              <Field label="联盟商名称">
                <div className="flex gap-2">
                  <input
                    className="input"
                    list="finance-affiliate-options"
                    value={form.name}
                    onChange={(event) => {
                      const value = event.target.value;
                      const selected = nameOptions.find((row) => row.label === value);
                      setForm((current) => ({ ...current, name: value, ownerObjectId: selected?.id ?? "" }));
                    }}
                    placeholder="搜索联盟资源库"
                  />
                  <datalist id="finance-affiliate-options">{nameOptions.map((row) => <option key={row.id} value={row.label} />)}</datalist>
                  <button className="btn-secondary shrink-0" onClick={() => setManualAffiliate(true)}>手动新增</button>
                </div>
              </Field>
            ) : (
              <><TextField label={category === "AFFILIATE_PAYEE" ? "联盟商名称" : "资料名称"} value={form.name} setValue={(value) => patch("name", value)} />{category==="COMPANY_PAYER"&&<fieldset className="col-span-full"><legend className="mb-2 text-sm">可收付款货币（可多选，至少一项）</legend><details className="relative max-w-xl rounded-md border border-slate-300 bg-white"><summary className="cursor-pointer px-3 py-2 text-sm">{(form.supportedCurrencies||form.currency).split(",").join("、")} · 点击选择货币</summary><div className="grid max-h-52 grid-cols-3 gap-3 overflow-y-auto border-t border-slate-200 p-3 sm:grid-cols-4">{ACCOUNT_CURRENCIES.map(code=><label key={code} className="text-sm"><input type="checkbox" disabled={(form.supportedCurrencies||form.currency).split(",").length===1&&(form.supportedCurrencies||form.currency).split(",").includes(code)} checked={(form.supportedCurrencies||form.currency).split(",").includes(code)} onChange={e=>{const old=(form.supportedCurrencies||form.currency).split(",");const next=e.target.checked?[...new Set([...old,code])]:old.filter(v=>v!==code);setForm(v=>({...v,supportedCurrencies:next.join(","),currency:next[0]||v.currency}));}}/> {code}</label>)}</div></details></fieldset>}</>
            )}
            {category === "AFFILIATE_PAYEE" ? <>
              <TextField label="Bank Country/Region 银行所在国家或地区" value={form.country} setValue={(value) => patch("country", value)} />
              <TextField label="Bank Name 银行全称" value={form.bankName} setValue={(value) => patch("bankName", value)} />
              <TextField label="Routing Number (ABA) 银行代码" value={form.routingNumber} setValue={(value) => patch("routingNumber", value)} />
              <TextField label="Bank Address 银行地址" value={form.bankAddress} setValue={(value) => patch("bankAddress", value)} />
              <Field label="Bank account type 银行账户类型"><select className="input" value={form.accountHolderType} onChange={(event) => patch("accountHolderType", event.target.value)}><option value="">请选择</option><option value="personal">个人 personal</option><option value="business">企业 business</option></select></Field>
              <Field label="Bank account currency 银行账户币种"><select className="input" value={form.currency} onChange={(event) => patch("currency", event.target.value)}>{!ACCOUNT_CURRENCIES.includes(form.currency) && <option value={form.currency}>{form.currency}</option>}{ACCOUNT_CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></Field>
              <TextField label="Account Holder Name 账户持有人名称" value={form.accountName} setValue={(value) => patch("accountName", value)} />
              <TextField label="Account Number 银行账号" value={form.accountNumber} setValue={(value) => patch("accountNumber", value)} />
              <Field label="Account Type 账户类型"><select className="input" value={form.bankAccountType} onChange={(event) => patch("bankAccountType", event.target.value)}><option value="">请选择</option>{form.bankAccountType && !["Checking", "Savings"].includes(form.bankAccountType) && <option value={form.bankAccountType}>{form.bankAccountType}（历史值）</option>}<option value="Checking">Checking</option><option value="Savings">Savings</option></select></Field>
              <TextField label="Account Holder Mobile Number 账户持有人手机号" type="tel" value={form.accountHolderMobile} setValue={(value) => patch("accountHolderMobile", value)} />
              <TextField label="Account Holder Email Address 账户持有人邮箱" type="email" value={form.accountHolderEmail} setValue={(value) => patch("accountHolderEmail", value)} />
              <Field label="Beneficiary Address 账户持有人地址和邮政编码"><textarea className="input min-h-20" value={form.payeeAddress} onChange={(event) => patch("payeeAddress", event.target.value)} /></Field>
              <Field label="备注" wide><textarea className="input min-h-20" value={form.note} onChange={(event) => patch("note", event.target.value)} /></Field>
            </> : <>
            {category === "COMPANY_PAYER" && <Field label="关联合同签约主体"><select className="input" value={form.legalEntityKey} onChange={(event) => patch("legalEntityKey", event.target.value)}><option value="">未关联（开票／付款时需明确所属公司）</option>{Object.values(PARTY_B_COMPANIES).map((entity) => <option key={entity.key} value={entity.key}>{entity.label}</option>)}</select><p className="mt-1 text-xs text-slate-500">用于按所属公司筛选开票及付款账户；不会改变已保存单据的账户快照。</p></Field>}
            <TextField label={companyLabel} value={form.accountName} setValue={(value) => patch("accountName", value)} />
            <TextField label={category === "CUSTOMER_BILLING" ? "银行账号（选填）" : category === "EMPLOYEE_REIMBURSEMENT" || category === "CHANNEL_PAYEE" ? "收款账号/银行账号" : "银行账号"} value={form.accountNumber} setValue={(value) => patch("accountNumber", value)} />
            <TextField label={category === "CUSTOMER_BILLING" ? "开户行（选填）" : category === "COMPANY_PAYER" ? "开户银行／银行名称 Bank Name" : "开户行"} value={form.bankName} setValue={(value) => patch("bankName", value)} />
            <TextField label="SWIFT Code/税号" value={form.swiftCode} setValue={(value) => patch("swiftCode", value)} />{category==="COMPANY_PAYER"&&<TextField label="排序代码 Sort code" value={form.sortCode} setValue={v=>patch("sortCode",v)}/>}
            {category === "COMPANY_PAYER" && <TextField label="路由 ABA" value={form.routingNumber} setValue={(value) => patch("routingNumber", value)} />}{category==="COMPANY_PAYER"&&<><TextField label="IBAN" value={form.iban} setValue={v=>patch("iban",v)}/><TextField label="BIC" value={form.bic} setValue={v=>patch("bic",v)}/><TextField label="受益人姓名 BENEFICIARY" value={form.beneficiary} setValue={v=>patch("beneficiary",v)}/></>}
            {category === "COMPANY_PAYER" && <TextField label="账户类型" value={form.bankAccountType} setValue={(value) => patch("bankAccountType", value)} />}
            <TextField label={category === "CUSTOMER_BILLING" ? "银行地址（选填）" : "银行地址"} value={form.bankAddress} setValue={(value) => patch("bankAddress", value)} />
            </>}
          </div>
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-secondary" onClick={() => setEditorOpen(false)}>取消</button>
            <button
              className="btn-primary"
              disabled={disabled || !form.name.trim() || !form.accountName.trim() || (category !== "CUSTOMER_BILLING" && !form.accountNumber.trim())}
              onClick={async () => {
                const saved = await onSubmit({
                  id: editingId || undefined,
                  name: form.name,
                  accountType: category,
                  legalEntity: form.accountName,
                  legalEntityKey: category === "COMPANY_PAYER" ? form.legalEntityKey : undefined,
                  accountName: form.accountName,
                  bankName: form.bankName,
                  accountNumber: form.accountNumber,
                  currency: form.currency,
                  swiftCode: form.swiftCode, sortCode: form.sortCode, iban:form.iban, bic:form.bic, beneficiary:form.beneficiary, supportedCurrencies:(form.supportedCurrencies||form.currency).split(",").filter(Boolean),
                  bankAddress: form.bankAddress,
                  payeeAddress: form.payeeAddress,
                  routingNumber: form.routingNumber,
                  bankAccountType: form.bankAccountType,
                  country: form.country,
                  accountHolderType: form.accountHolderType,
                  accountHolderMobile: form.accountHolderMobile,
                  accountHolderEmail: form.accountHolderEmail,
                  note: form.note,
                  canReceive: form.canReceive, canPay: form.canPay,
                  payerAccountKey: form.ownerObjectId || undefined,
                });
                if (saved) setEditorOpen(false);
              }}
            >
              {editingId ? "保存修改" : "创建资料"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LegacyProfileForm({ data, disabled, onSubmit }: FormProps) {
  const [category, setCategory] = useState<ProfileCategory>("CUSTOMER_BILLING");
  const existing = data.financeProfiles.filter(
    (row) => row.category === category,
  );
  const [form, setForm] = useState({
    ownerObjectId: "",
    name: "",
    accountName: "",
    accountNumber: "",
    bankName: "",
    swiftCode: "", sortCode: "", iban: "", bic: "", beneficiary: "", supportedCurrencies: "",
    currency: "CNY",
    taxNumber: "",
    address: "",
    phone: "",
    email: "",
    attachmentUrls: "",
  });
  const patch = (key: keyof typeof form, value: string) =>
    setForm({ ...form, [key]: value });
  return (
    <div className="space-y-5 p-5">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(profileLabels) as ProfileCategory[]).map((key) => (
          <button
            key={key}
            onClick={() => setCategory(key)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${category === key ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}
          >
            {profileLabels[key]}
          </button>
        ))}
      </div>
      {existing.length > 0 && (
        <div className="grid gap-2 md:grid-cols-2">
          {existing.map((row) => (
            <button
              key={row.id}
              className="rounded-lg border border-slate-200 p-3 text-left hover:border-brand-300"
              onClick={() =>
                setForm({
                  ...form,
                  ownerObjectId: row.id,
                  name: row.label,
                  accountName: row.accountName ?? "",
                  accountNumber: row.accountNumber ?? "",
                  bankName: row.bankName ?? "",
                  currency: row.currency ?? "CNY",
                })
              }
            >
              <strong className="text-sm">{row.label}</strong>
              <p className="mt-1 text-xs text-slate-500">
                {row.subtitle ?? "使用系统已有资料"}
              </p>
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <TextField
          label="资料名称"
          value={form.name}
          setValue={(v) => patch("name", v)}
        />
        <TextField
          label="户名 / 发票抬头"
          value={form.accountName}
          setValue={(v) => patch("accountName", v)}
        />
        <TextField
          label="账号"
          value={form.accountNumber}
          setValue={(v) => patch("accountNumber", v)}
        />
        <TextField
          label="开户行"
          value={form.bankName}
          setValue={(v) => patch("bankName", v)}
        />
        <TextField
          label="SWIFT"
          value={form.swiftCode}
          setValue={(v) => patch("swiftCode", v)}
        />
        <TextField
          label="币种"
          value={form.currency}
          setValue={(v) => patch("currency", v)}
        />
        {category === "CUSTOMER_BILLING" && (
          <>
            <TextField
              label="税号"
              value={form.taxNumber}
              setValue={(v) => patch("taxNumber", v)}
            />
            <TextField
              label="注册地址"
              value={form.address}
              setValue={(v) => patch("address", v)}
            />
            <TextField
              label="注册电话"
              value={form.phone}
              setValue={(v) => patch("phone", v)}
            />
            <TextField
              label="接收邮箱"
              value={form.email}
              setValue={(v) => patch("email", v)}
            />
          </>
        )}
        <TextField
          label="资料附件 URL"
          value={form.attachmentUrls}
          setValue={(v) => patch("attachmentUrls", v)}
        />
      </div>
      <div className="flex justify-end">
        <button
          className="btn-primary"
          disabled={disabled || !form.name || !form.accountName}
          onClick={() =>
            onSubmit({
              id: form.ownerObjectId || undefined,
              name: form.name,
              accountType: category,
              legalEntity: form.accountName,
              accountName: form.accountName,
              bankName: form.bankName,
              accountNumber: form.accountNumber,
              currency: form.currency,
              swiftCode: form.swiftCode,
              attachmentUrls: splitUrls(form.attachmentUrls),
            })
          }
        >
          保存财务资料
        </button>
      </div>
    </div>
  );
}

type FormProps = {
  initial?: Record<string, unknown>;
  data: FinanceFlowHubData;
  disabled: boolean;
  onSubmit: (payload: Record<string, unknown>) => void | Promise<boolean>;
};
function Entry({
  icon,
  title,
  detail,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex min-h-28 items-start gap-4 border-b border-slate-100 p-5 text-left hover:bg-[#faf8ff] md:odd:border-r"
    >
      <span className="rounded-md bg-brand-50 p-2.5 text-brand-700 [&>svg]:h-5 [&>svg]:w-5">
        {icon}
      </span>
      <span>
        <strong className="text-slate-900">{title}</strong>
        <span className="mt-2 block text-sm text-slate-500">{detail}</span>
      </span>
    </button>
  );
}
function Choice({
  title,
  detail,
  onClick,
}: {
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-xl border border-slate-200 p-5 text-left hover:border-brand-300 hover:bg-brand-50/30"
    >
      <strong>{title}</strong>
      <p className="mt-2 text-sm text-slate-500">{detail}</p>
    </button>
  );
}
function FormGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
      {children}
    </div>
  );
}
function Field({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label
      className={`block space-y-1.5 text-sm text-slate-700 ${wide ? "md:col-span-2 xl:col-span-3" : ""}`}
    >
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}
function TextField({
  label,
  value,
  setValue,
  type = "text",
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  type?: string;
}) {
  return (
    <Field label={label}>
      <input
        className="input"
        type={type}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </Field>
  );
}
function SelectField({
  label,
  value,
  setValue,
  options,
  disabled = false,
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  options: FinanceObjectOption[];
  disabled?: boolean;
}) {
  return (
    <Field label={label}>
      <select
        className="input"
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
      >
        <option value="">请选择</option>
        {value && !options.some(row => row.id === value) && <option value={value}>原关联已失效：{value}（请重新选择）</option>}
        {options.map((row) => (
          <option key={row.id} value={row.id}>
            {row.label}
            {row.subtitle ? ` · ${row.subtitle}` : ""}
          </option>
        ))}
      </select>
    </Field>
  );
}
function Submit({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-end md:col-span-2 xl:col-span-3">
      <button
        className="btn-primary ml-auto"
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </div>
  );
}
function splitUrls(value: string) {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function visibleBillingNote(value: string | null | undefined) {
  const note = value?.trim();
  if (!note) return "";
  if(note.startsWith('DOMESTIC_META:')||note.startsWith('开票资料:'))return '';
  const prefix = "INVOICE_META:";
  if (!note.startsWith(prefix)) return note;
  try {
    const meta = JSON.parse(note.slice(prefix.length)) as Record<string, unknown>;
    const applicantNote = meta.applicantNote ?? meta.note ?? meta.remark;
    return typeof applicantNote === "string" ? applicantNote.trim() : "";
  } catch {
    return "";
  }
}

function monthOptions(): string[] {
  const now = new Date();
  return Array.from({ length: 36 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 12 + index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

function RequestDownloads({row}:{row:FinanceProgressRow}) {
  const groups = [["申请附件",row.attachmentUrls],["发票附件",row.invoiceUrls],["付款凭证",row.paymentProofUrls]] as const;
  return <div className="mt-3 space-y-3">{groups.map(([label,urls]) => {
    const safe=[...new Set(urls??[])].filter(url=>/^\/uploads\/[^/]+$/.test(url)||/^https:\/\//i.test(url));
    return safe.length ? <div key={label} className="space-y-1 text-xs"><p className="font-medium text-slate-700">{label}</p>{safe.map((url,index)=><a key={url} href={url} target="_blank" rel="noopener noreferrer" download className="block break-all text-brand-700 underline">下载{label} {index+1}</a>)}</div> : null;
  })}</div>;
}

function ProgressTable({
  rows,
  kind,
  currentUserId,
  reviewerOptions = [],
  focusId,
  payerAccounts = [],
}: {
  rows: FinanceProgressRow[];
  kind: "BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM";
  currentUserId?: string;
  reviewerOptions?: FinanceObjectOption[];
  focusId?: string | null;
  payerAccounts?: FinanceObjectOption[];
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(focusId ?? null);
  useEffect(() => {
    if (!focusId) return;
    setExpandedId(focusId);
    const timer=window.setTimeout(() => document.getElementById(`finance-request-${kind}-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    return () => window.clearTimeout(timer);
  }, [focusId,kind]);
  async function decide(id: string, action: "APPROVE" | "REJECT") {
    const comment =
      action === "REJECT"
        ? (window.prompt("请填写驳回原因") ?? undefined)
        : undefined;
    if (action === "REJECT" && !comment) return;
    setBusyId(id);
    const result = await decideFinanceRequest(kind, id, action, comment);
    setBusyId(null);
    if (!result.ok) window.alert(result.error ?? "操作失败");
    else window.location.reload();
  }
  async function changeReviewer(row: FinanceProgressRow, reviewerId: string) {
    if (!reviewerId || reviewerId === row.steps?.[0]?.assigneeId) return;
    setBusyId(row.id);
    const result = await changeBillingRequestReviewer(row.id, reviewerId);
    setBusyId(null);
    if (!result.ok) window.alert(result.error ?? "更换审核人失败");
    else window.location.reload();
  }
  const statusText = (row: FinanceProgressRow) => {
    if (row.status === "SUBMITTED" && row.steps?.[0]?.status === "APPROVED") return "审核通过 · 待开票";
    if (row.status === "SUBMITTED") return "待审核";
    if (row.status === "PROCESSING") return "待开票";
    if (row.status === "COMPLETED") return "已开票";
    if (row.status === "WITHDRAWN") return "已撤回";
    if (row.status === "REJECTED") return "已驳回";
    return row.status;
  };
  return (
    <section className="border-t border-slate-100 p-5">
      <h3 className="font-semibold text-slate-900">我的申请与审批进度</h3>
      <p className="mt-1 text-xs text-slate-500">
        依次经过指定审核人审核、财务处理和完成回传。
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500">
              <th className="py-2">申请单</th>
              <th>对象 / 事项</th>
              <th>金额</th>
              <th>审批进度</th>
              <th>结果</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <Fragment key={row.id}>
              <tr id={`finance-request-${kind}-${row.id}`} className={focusId === row.id ? "bg-cyan-50/70" : undefined}>
                <td className="py-3 font-medium text-slate-900">
                  {row.requestNo}
                </td>
                <td>
                  <p>{row.objectName}</p>
                  <p className="text-xs text-slate-500">{row.detail}</p>
                </td>
                <td>
                  {row.currency} {row.amount.toFixed(2)}
                </td>
                <td>
                  <div className="flex flex-wrap gap-2">
                    {(row.steps ?? []).map((step) => (
                      <span
                        key={step.label}
                        className={`rounded-full px-2 py-1 text-xs ${row.status === "WITHDRAWN" ? "bg-slate-100 text-slate-600" : step.status === "APPROVED" ? "bg-emerald-50 text-emerald-700" : step.status === "REJECTED" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}
                      >
                        {step.label} ·{" "}
                        {row.status === "WITHDRAWN" ? "已暂停" : step.status === "APPROVED"
                          ? "已完成"
                          : step.status === "REJECTED"
                            ? "已驳回"
                            : step.status === "SKIPPED" ? "无需审核" : "待处理"}{step.assignee ? ` · ${step.assignee}` : ""}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  {row.rejectionReason ? (
                    <span className="text-rose-700">{row.rejectionReason}</span>
                  ) : (
                    <span>{statusText(row)}</span>
                  )}
                  {row.applicantId === currentUserId && row.status === "SUBMITTED" && row.steps?.[0]?.status === "PENDING" && <button type="button" className="ml-3 font-medium text-brand-700" disabled={busyId === row.id} onClick={async () => { if (!window.confirm("确认撤回修改？保留原单号，修改后重新提交审核。")) return; setBusyId(row.id); try { const result = await withdrawFinanceRequest(kind, row.id); if (!result.ok) { window.alert(result.error ?? "撤回失败"); return; } window.location.assign(`/finance/workbench?tab=flows&editRequestType=${kind}&editRequestId=${encodeURIComponent(row.id)}`); } catch { window.alert("撤回失败，请稍后重试"); } finally { setBusyId(null); } }}>撤回修改</button>}
                  {row.applicantId === currentUserId && ["REJECTED", "WITHDRAWN"].includes(row.status) && <a className="ml-3 font-medium text-brand-700 hover:underline" href={`/finance/workbench?tab=flows&editRequestType=${kind}&editRequestId=${encodeURIComponent(row.id)}`}>修改并重新提交</a>}
                  {kind === "BILLING_REQUEST" && row.applicantId === currentUserId && row.documents?.map((document) => (
                    <a key={document.id} href={document.downloadUrl} target="_blank" rel="noreferrer" download className="ml-3 font-medium text-brand-700 hover:underline">
                      {document.label}
                    </a>
                  ))}
                  {kind==="PAYMENT_REQUEST"&&row.status==="PAID"&&row.applicantId===currentUserId&&<button className="ml-3 font-medium text-brand-700" onClick={()=>setExpandedId(row.id)}>更新凭证／登记付款失败</button>}
                  <button type="button" className="ml-3 font-medium text-brand-700 hover:underline" onClick={() => setExpandedId(expandedId === row.id ? null : row.id)}>{expandedId === row.id ? "收起详情" : "查看详情与附件"}</button>
                </td>
              </tr>
{expandedId === row.id && kind !== "BILLING_REQUEST" && <tr><td colSpan={5} className="bg-slate-50/70 p-4"><dl className="grid gap-x-6 gap-y-3 text-sm md:grid-cols-2 xl:grid-cols-3">{row.details?.map((item) => <div key={item.label} className="min-w-0"><dt className="text-xs text-slate-600">{item.label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-slate-900">{item.value}</dd></div>)}<div><dt>付款日期</dt><dd>{row.paidAt ? new Date(row.paidAt).toLocaleDateString("zh-CN") : "—"}</dd></div><div><dt>交易流水号</dt><dd>{row.transactionNo || "—"}</dd></div></dl>{kind === "PAYMENT_REQUEST" && row.applicantId===currentUserId && <PaymentLifecyclePanel row={row} accounts={payerAccounts} />}
{row.note && <p className="mt-3 whitespace-pre-wrap text-sm">备注：{row.note}</p>}<RequestDownloads row={row}/><FinanceRequestTimeline events={row.timeline} /></td></tr>}
              {expandedId === row.id && kind === "BILLING_REQUEST" && (
                <tr><td colSpan={5} className="bg-slate-50/70 p-4">
                  <div className="grid gap-3 text-xs text-slate-600 md:grid-cols-3">
                    <p><span className="text-slate-400">申请人</span><br />{row.applicant ?? "—"}</p>
                    <p><span className="text-slate-400">提交时间</span><br />{row.submittedAt ? new Date(row.submittedAt).toLocaleString("zh-CN") : "—"}</p>
                    <p><span className="text-slate-400">票据类型</span><br />{row.detail}</p>
                    {visibleBillingNote(row.note) && <p className="md:col-span-3"><span className="text-slate-400">申请备注</span><br /><span className="whitespace-pre-wrap break-words text-slate-700">{visibleBillingNote(row.note)}</span></p>}
                  </div>
                  <div className="mt-3 overflow-x-auto rounded-md border border-slate-200 bg-white">
                    <table className="w-full min-w-[620px] text-xs"><thead><tr className="border-b bg-slate-50 text-left text-slate-500"><th className="p-2">明细</th><th>期间</th><th>数量</th><th>单价</th><th>税率</th><th>税额</th><th>金额</th></tr></thead><tbody>{(row.items ?? []).map((item, index) => <tr key={index} className="border-b last:border-0"><td className="p-2"><span>{item.description}</span>{item.remark?.trim() && <span className="mt-1 block whitespace-pre-wrap break-words text-slate-500">备注：{item.remark}</span>}</td><td>{item.period}</td><td>{item.quantity}</td><td>{item.unitPrice.toFixed(2)}</td><td>{item.taxRate == null ? "不适用" : `${(item.taxRate * 100).toFixed(2)}%`}</td><td>{item.taxAmount == null ? "不适用" : item.taxAmount.toFixed(2)}</td><td>{item.amount.toFixed(2)}</td></tr>)}</tbody></table>
                  </div>
                  {row.applicantId === currentUserId && row.status === "SUBMITTED" && row.steps?.[0]?.status === "PENDING" && <label className="mt-3 block max-w-sm text-xs font-medium text-slate-600">更换审核人<select className="input mt-1" value={row.steps?.[0]?.assigneeId ?? ""} disabled={busyId === row.id} onChange={(event) => void changeReviewer(row, event.target.value)}>{reviewerOptions.map((option) => <option key={option.id} value={option.id}>{option.label}{option.subtitle ? ` · ${option.subtitle}` : ""}</option>)}</select></label>}
                  {Boolean(row.attachmentUrls?.length) && <div className="mt-3 space-y-1 text-xs"><p className="font-medium text-slate-700">客户确认金额截图</p>{row.attachmentUrls?.filter(url => /^\/uploads\/[^/]/.test(url) || /^https?:\/\//i.test(url)).map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-brand-700 underline">查看附件 {index + 1}</a>)}</div>}
                  <FinanceRequestTimeline events={row.timeline} />
                </td></tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {rows.some((row) => row.steps?.[0]?.status === "PENDING" && row.steps?.[0]?.assigneeId === currentUserId) && (
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
            <p className="text-xs font-medium text-slate-600">
              待我审核
            </p>
            {rows
              .filter((row) => row.steps?.[0]?.status === "PENDING" && row.steps?.[0]?.assigneeId === currentUserId)
              .map((row) => (
                <div
                  key={`review-${row.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2 text-sm"
                >
                  <span>
                    {row.requestNo} · {row.objectName}
                  </span>
                  <span className="flex gap-3">
                    <button
                      className="font-medium text-emerald-700 hover:underline disabled:opacity-50"
                      disabled={busyId === row.id}
                      onClick={() => decide(row.id, "APPROVE")}
                    >
                      审核通过
                    </button>
                    <button
                      className="font-medium text-rose-700 hover:underline disabled:opacity-50"
                      disabled={busyId === row.id}
                      onClick={() => decide(row.id, "REJECT")}
                    >
                      驳回
                    </button>
                  </span>
                </div>
              ))}
          </div>
        )}
        {rows.some(
          (row) =>
            row.steps?.[0]?.status === "APPROVED" &&
            row.steps?.[1]?.status === "PENDING" &&
            ["PROCESSING", "APPROVED"].includes(row.status),
        ) && (
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
            <p className="text-xs font-medium text-slate-600">待财务处理</p>
            {rows
              .filter(
                (row) =>
                  row.steps?.[0]?.status === "APPROVED" &&
                  row.steps?.[1]?.status === "PENDING" &&
                  ["PROCESSING", "APPROVED"].includes(row.status),
              )
              .map((row) => (
                <div
                  key={`finance-return-${row.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-amber-50 px-3 py-2 text-sm"
                >
                  <span>
                    {row.requestNo} · {row.objectName}
                  </span>
                  <button
                    className="font-medium text-rose-700 hover:underline disabled:opacity-50"
                    disabled={busyId === row.id}
                    onClick={() => decide(row.id, "REJECT")}
                  >
                    退回申请人
                  </button>
                </div>
              ))}
          </div>
        )}
        {!rows.length && (
          <p className="py-8 text-center text-sm text-slate-500">
            暂无已提交记录。
          </p>
        )}
      </div>
    </section>
  );
}

export function PaymentLifecyclePanel({row,accounts,canReview=false}:{row:{id:string;status:string;currency:string;payerEntityKey?:string|null;originalPayerDetails?:AccountDetail[];actualPayerDetails?:AccountDetail[];originalPayerLabel?:string;actualPayerLabel?:string;proofHistory?:Array<{url:string;label:string;state:string}>;paidAt?:string|null;payerEntity?:string;originalPayerSnapshot?:string|null;actualPayerSnapshot?:string|null;version?:number;returnedAmount?:number;paymentExceptions?:Array<{id:string;type:string;status:string;amount:number;reason:string;submittedById?:string}>};accounts:FinanceObjectOption[];canReview?:boolean}){
 const router=useRouter();const [open,setOpen]=useState(true),[mode,setMode]=useState('CORRECTION'),[reason,setReason]=useState(''),[account,setAccount]=useState(''),[proof,setProof]=useState(''),[date,setDate]=useState(row.status==='APPROVED'?new Date().toISOString().slice(0,10):(row.paidAt?.slice(0,10)||'')),[transaction,setTransaction]=useState(''),[amount,setAmount]=useState(''),[busy,setBusy]=useState(false),[uploading,setUploading]=useState(false),[error,setError]=useState('');
 async function submit(){setBusy(true);setError('');try{const proofUrls=splitUrls(proof);const result=row.status==='APPROVED'?await decideFinanceRequest('PAYMENT_REQUEST',row.id,'PAID',{paidAt:date,transactionNo:transaction,proofUrls,actualPayerAccountId:account||undefined,accountCorrectionReason:reason}):await submitPaymentException({paymentRequestId:row.id,type:mode as 'CORRECTION'|'FAILED'|'REFUND',amount:amount?Number(amount):undefined,reason,proofUrls,actualPayerAccountId:account||undefined,transactionNo:transaction||undefined,paidAt:date||undefined,version:row.version??0});if(!result.ok)throw Error(result.error||'操作失败');setOpen(false);router.refresh();}catch(e){setError(e instanceof Error?e.message:'操作失败');}finally{setBusy(false);}}
 return <section className="mt-4 space-y-3 rounded-lg border border-slate-200 p-4"><h4 className="font-medium">付款补正与人工登记</h4><PaymentAccountDetails title="申请时付款账户（历史快照）" details={row.originalPayerDetails}/><PaymentAccountDetails title="最近实际付款账户（历史快照）" details={row.actualPayerDetails}/>{row.proofHistory?.length ? <div className="space-y-1 text-sm"><p className="font-medium">付款凭证历史</p>{row.proofHistory.map((proof,i)=><p key={`${proof.url}-${i}`}><a href={proof.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">{proof.label}</a> · {proof.state}</p>)}</div>:null}{row.paymentExceptions?.map(item=><div key={item.id} className="rounded bg-white p-3 text-sm"><p>{({CORRECTION:'资料补正',FAILED:'付款失败',REFUND:'退款'} as Record<string,string>)[item.type]||item.type} · {item.status} · {row.currency} {item.amount}</p><p>{item.reason}</p>{canReview&&item.status==='PENDING'&&<div className="mt-2 flex gap-2">{[true,false].map(approve=><button key={String(approve)} className="btn-secondary" disabled={busy} onClick={async()=>{const comment=window.prompt(approve?'确认异常原因':'拒绝原因');if(!comment)return;setBusy(true);try{const result=await reviewPaymentException({id:item.id,approve,comment});if(!result.ok)setError(result.error||'处理失败');else router.refresh();}finally{setBusy(false);}}}>{approve?'确认资金异常':'拒绝异常'}</button>)}</div>}</div>)}{['APPROVED','PAID'].includes(row.status)&&!row.paymentExceptions?.some(e=>e.status==='PENDING')&&<button className="btn-secondary" onClick={()=>setOpen(v=>!v)}>{row.status==='APPROVED'?'确认付款并核销':'更新凭证／登记付款失败'}</button>}{open&&<div className="grid gap-3 md:grid-cols-2">{row.status==='PAID'&&<label>处理类型<select className="input" value={mode} onChange={e=>setMode(e.target.value)}><option value="CORRECTION">账户／凭证补正（不变更金额）</option><option value="FAILED">人工登记付款失败</option><option value="REFUND">人工登记退款（支持部分）</option></select></label>}<label>实际付款账户<PaymentAccountSelector accounts={accounts} currency={row.currency} entity={row.payerEntityKey||row.payerEntity} value={account} onChange={setAccount} emptyLabel={`沿用原账户：${row.actualPayerLabel||row.originalPayerLabel||"历史未记录，请选择实际账户"}`}/></label>{row.status==='PAID'&&mode!=='CORRECTION'&&<label>异常金额<input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}<label>付款日期<input className="input" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>交易流水号<input className="input" value={transaction} onChange={e=>setTransaction(e.target.value)}/></label><label>修正／异常原因<textarea className="input" value={reason} onChange={e=>setReason(e.target.value)}/></label><AttachmentInput scope="PAYMENT" label="付款回单／异常凭证" value={proof} onChange={setProof} disabled={busy} onUploadingChange={setUploading}/><p className="text-xs text-slate-600 md:col-span-2">系统不会自动识别银行付款失败。人工登记失败／退款 → 财务复核 → 补付时可更换账户并上传新回单；旧回单留档。{row.returnedAmount?`本次待补付 ${row.currency} ${row.returnedAmount}`:''}</p><button className="btn-primary" disabled={busy||uploading} onClick={()=>void submit()}>提交处理</button></div>}{error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}</section>;
}
