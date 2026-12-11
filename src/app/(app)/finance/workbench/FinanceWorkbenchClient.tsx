"use client";
import { PaymentAccountSelector, PaymentAccountDetails, type AccountDetail } from "@/components/finance/PaymentAccountSelector";
import { PaymentLifecyclePanel, type FinanceObjectOption } from "./FinanceFlowHub";

import Link from "next/link";
import { withdrawFinanceRequest } from "@/actions/financeResubmit";
import { OperationPermissionNotice } from "@/components/OperationPermissionNotice";
import { Fragment, useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  acceptBillingRequest,
  deleteBillingRequest,
} from "@/actions/billingRequests";
import { Modal } from "@/components/ui/Modal";
import { readApiError } from "@/lib/clientError";
import { DomesticBillingInfo } from "@/components/finance/DomesticBillingInfo";
import { FinanceRequestTimeline, type FinanceTimelineEvent } from "@/components/finance/FinanceRequestTimeline";
import type { DomesticBillingDetails } from "@/lib/domesticBilling";
import { batchDecideFinanceRequests, cancelFinanceRequests, changeFinanceRequestReviewer, decideFinanceRequest } from "@/actions/financeUnified";

type BillingRow = {
  applicantId?: string;
  timeline?: FinanceTimelineEvent[];
  domesticDetails?: DomesticBillingDetails | null;
  attachmentUrls?: string[];
  id: string;
  requestNo: string;
  customerName: string;
  applicantName: string;
  documentType: string;
  mergeMode: string;
  lineCount: number;
  contractNos: string[];
  sourceType: string;
  applicantNote: string | null;
  status: string;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED" | "SKIPPED" | null;
  reviewerName: string | null;
  reviewerId: string | null;
  items: Array<{ description: string; period: string; quantity: number; unitPrice: number; amount: number; remark?: string | null; taxRate?: number | null; taxAmount?: number | null }>;
  currency: string;
  requestedAmount: number;
  issuedAmount: number;
  submittedAt: string;
  invoice: {
    id: string;
    invoiceNo: string;
    status: string;
    totalAmount: number;
    actualInvoiceNo: string | null;
    originalFileUrl: string | null;
  } | null;
  documents: Array<{
    id: string;
    invoiceNo: string;
    status: string;
    actualInvoiceNo: string | null;
    originalFileUrl: string | null;
  }>;
};
type ReceivableRow = {
  id: string;
  customerId: string | null;
  customerName: string;
  invoiceNo: string;
  actualInvoiceNo: string;
  invoiceId: string | null;
  originalFileUrl: string | null;
  currency: string;
  invoiceAmount?: number;
  fxSnapshotRate?: number | null;
  receivedAmount?: number;
  allocatedAmount: number;
  lastReceiptNo: string | null;
  lastReceivedAt: string | null;
  balance: number;
  dueDate: string;
  status: string;
};
type ReceiptRow = {
  id: string;
  receiptNo: string;
  customerName: string;
  currency: string;
  amount: number;
  allocated: number;
  receivedAt: string;
};
type ChannelRow = {
  id: string;
  reconciliationId: string;
  customerName: string;
  channelName: string;
  periodLabel: string;
  status: string;
  currency: string;
  balance: number;
};
type PayableExceptionRow = {
  id: string;
  customerId: string | null;
  customerName: string;
  reconciliationId: string | null;
  reconciliationLabel: string;
  reason: string;
  createdAt: string;
};
type OutgoingRow = {
  baselinePayerAccountId?: string; payerEntityKey?: string | null; originalPayerDetails?: AccountDetail[]; actualPayerDetails?: AccountDetail[];
  originalPayerLabel?: string; actualPayerLabel?: string; proofHistory?: Array<{url:string;label:string;state:string}>;
  payerEntity?: string;
  paidAt?: string | null;
  version?: number; returnedAmount?: number; paymentExceptions?: Array<{id:string;type:string;status:string;amount:number;reason:string;submittedById?:string}>;
  timeline?: FinanceTimelineEvent[];
  id: string;
  requestNo: string;
  category: "CHANNEL" | "AFFILIATE" | "SUPPLIER" | "OTHER";
  objectName: string;
  currency: string;
  amount: number;
  status: string;
  createdAt: string;
  kind: "PAYMENT" | "EXPENSE";
  applicantId: string;
  applicantName: string;
  detail: string;
  note?: string | null;
  attachmentUrls?: string[];
  details?: Array<{ label: string; value: string }>;
  items?: Array<{ description: string; amount: number; expenseDate?: string; expenseType?: string; invoiceTitle?: string | null; invoiceNumber?: string | null; remark?: string | null; invoiceUrls?: string[] }>;
  reviewerId: string | null;
  reviewerName: string | null;
  approvalStatus: string | null;
  paymentProofUrls: string[];
};
type BillingFilter =
  "ALL" | "SUBMITTED" | "PROCESSING" | "PARTIAL" | "COMPLETED" | "REJECTED" | "WITHDRAWN";
type BillingScope = "all" | "related" | "applied" | "reviewed" | "to_review";
type BillingPagination = {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  scope: BillingScope;
  status: string;
  from: string;
  to: string;
  applicantId: string;
  reviewerId: string;
};
type ReceivablePagination = {
  scope: "all" | "mine";
  customerId: string;
  status: "open" | "paid";
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  month: string;
};

function OutgoingDetails({ row }: { row: OutgoingRow }) {
  return <div className="space-y-3 text-sm">
    <div className="grid gap-3 rounded-lg bg-[#faf8ff] p-4 sm:grid-cols-2">
      <p><span className="text-xs text-slate-500">申请单</span><br />{row.requestNo}</p>
      <p><span className="text-xs text-slate-500">申请人 / 审核人</span><br />{row.applicantName} / {row.reviewerName ?? "—"}</p>
      <p><span className="text-xs text-slate-500">收款对象 / 报销人</span><br />{row.objectName}</p>
      <p><span className="text-xs text-slate-500">金额</span><br />{money(row.amount, row.currency)}</p>
      <p className="sm:col-span-2"><span className="text-xs text-slate-500">申请事项</span><br />{row.detail}</p>
      {(row.details ?? []).map((field, index) => <p key={`${field.label}-${index}`}><span className="text-xs text-slate-500">{field.label}</span><br /><span className="whitespace-pre-wrap break-all">{field.value || "—"}</span></p>)}
      <p className="sm:col-span-2"><span className="text-xs text-slate-500">备注</span><br /><span className="whitespace-pre-wrap break-words">{row.note?.trim() || "—"}</span></p>
    </div>
    {(row.items ?? []).length > 0 && <div className="rounded-lg border border-slate-200 p-3"><p className="mb-2 font-medium">{row.kind === "PAYMENT" ? "付款明细" : "报销明细"}</p>{row.items?.map((item, index) => <div key={index} className="border-t border-slate-100 py-2 first:border-0"><p>{item.description} · {money(item.amount, row.currency)}</p><p className="text-xs text-slate-500">{[item.expenseType, item.expenseDate, item.invoiceTitle, item.invoiceNumber].filter(Boolean).join(" · ")}</p>{item.remark && <p className="whitespace-pre-wrap text-xs">备注：{item.remark}</p>}<AttachmentLinks urls={item.invoiceUrls ?? []} label={`明细 ${index + 1} 附件`} /></div>)}</div>}
    <AttachmentLinks urls={row.attachmentUrls ?? []} label={row.kind === "PAYMENT" ? "付款附件" : "报销附件"} />
    <FinanceRequestTimeline events={row.timeline} />
  </div>;
}

function AttachmentLinks({ urls, label }: { urls: string[]; label: string }) {
  const safeUrls = urls.filter((url) => /^\/uploads\/[^/]/.test(url) || /^https?:\/\//i.test(url));
  if (!safeUrls.length) return <p className="text-xs text-slate-500">{label}：无</p>;
  return <div className="space-y-1 text-xs"><p className="font-medium text-slate-600">{label}</p>{safeUrls.map((url, index) => <a key={`${url}-${index}`} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-brand-700 underline hover:text-brand-900">{url.startsWith("/uploads/") ? decodeURIComponent(url.split("/").pop() || `附件 ${index + 1}`) : url}</a>)}</div>;
}

const money = (amount: number, currency: string) =>
  `${currency} ${amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const billingLabels: Record<string, string> = {
  SUBMITTED: "待审核",
  PROCESSING: "待开票",
  PARTIAL: "部分开票",
  COMPLETED: "已开票",
  REJECTED: "已驳回",
  WITHDRAWN: "已撤回",
  CANCELLED: "已取消",
};

function visibleApplicantNote(value: string | null | undefined) {
  const note = value?.trim();
  if (!note) return "";
  if(note.startsWith('DOMESTIC_META:') || /^开票资料:/.test(note)) return '';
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

export function FinanceWorkbenchClient({
  currentUserId,
  canViewBilling,
  canViewPayment,
  canEditBilling,
  canEditReceipt,
  canEditPayment,
  isAdmin,
  billingRequests,
  billingPagination,
  billingStatusCounts,
  billingFilterUsers,
  receivables,
  receivablePagination,
  unallocatedReceipts,
  channelPeriods,
  payableExceptions,
  outgoingRequests = [],
  reviewerOptions = [],
  payerAccounts = [],
  canManagePayment = false,
}: {
  currentUserId: string;
  canViewBilling: boolean;
  canViewPayment: boolean;
  canEditBilling: boolean;
  canEditReceipt: boolean;
  canEditPayment: boolean;
  isAdmin: boolean;
  billingRequests: BillingRow[];
  billingPagination: BillingPagination;
  billingStatusCounts: Record<string, number>;
  billingFilterUsers: Array<{ id: string; label: string; email: string }>;
  receivables: ReceivableRow[];
  receivablePagination: ReceivablePagination;
  unallocatedReceipts: ReceiptRow[];
  channelPeriods: ChannelRow[];
  payableExceptions: PayableExceptionRow[];
  outgoingRequests?: OutgoingRow[];
  reviewerOptions?: Array<{ id: string; label: string; email: string }>;
  payerAccounts?: FinanceObjectOption[];
  canManagePayment?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusedRequestId = searchParams.get("focusRequest");
  const focusedBillingRequestId = searchParams.get("focusBillingRequest");
  const [mainTab, setMainTab] = useState<"BILLING" | "PAYMENT">(
    searchParams.get("mainTab") === "PAYMENT" || !canViewBilling ? "PAYMENT" : "BILLING",
  );
  const [embeddedUrl, setEmbeddedUrl] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<BillingRow | null>(null);
  const [selectedBilling, setSelectedBilling] = useState<string[]>([]);
  const [expandedBilling, setExpandedBilling] = useState<string | null>(focusedBillingRequestId);
  const [billingBatchDialog, setBillingBatchDialog] = useState<"REJECT" | "DELETE" | null>(null);
  const [billingBatchReason, setBillingBatchReason] = useState("");
  const [reviewingBilling, setReviewingBilling] = useState<BillingRow | null>(null);
  const [reviewingOutgoing, setReviewingOutgoing] = useState<OutgoingRow | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [selectedReceivables, setSelectedReceivables] = useState<string[]>([]);
  const [selectedOutgoing, setSelectedOutgoing] = useState<string[]>([]);
  const [expandedOutgoing, setExpandedOutgoing] = useState<string | null>(focusedRequestId);
  const [batchDialog, setBatchDialog] = useState<"REJECT" | "DELETE" | null>(null);
  const [batchReason, setBatchReason] = useState("");
  const [paying, setPaying] = useState<OutgoingRow | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  function updateQuery(
    updates: Record<string, string | number | null>,
    reset: "billing" | "receivable" | null = null,
  ) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, String(value));
    }
    if (reset === "billing") {
      next.set("billingPage", "1");
      setSelectedBilling([]);
    }
    if (reset === "receivable") {
      next.set("arPage", "1");
      setSelectedReceivables([]);
    }
    router.push(`?${next.toString()}`);
  }
  const [paymentError, setPaymentError] = useState("");
  const [actualPayerAccountId,setActualPayerAccountId]=useState("");
  const [accountCorrectionReason,setAccountCorrectionReason]=useState("");
  useEffect(()=>{setActualPayerAccountId("");setAccountCorrectionReason("");},[paying?.id]);
  const [paymentForm, setPaymentForm] = useState({ paidAt: new Date().toISOString().slice(0, 10), transactionNo: "", proofUrls: "", comment: "" });
  const [outgoingFilter, setOutgoingFilter] = useState<
    "ALL" | OutgoingRow["category"] | "EXPENSE"
  >("ALL");
  const [outgoingStatus, setOutgoingStatus] = useState("ALL");
  function withdrawForEdit(kind: "BILLING_REQUEST" | "PAYMENT_REQUEST" | "EXPENSE_CLAIM", id: string) {
    if (!window.confirm("确认撤回修改？保留原单号，修改后重新提交审核。")) return;
    startTransition(async () => {
      try {
      const result = await withdrawFinanceRequest(kind, id);
      if (!result.ok) { setError(result.error ?? "撤回失败"); return; }
      router.push(`/finance/workbench?editRequestType=${kind}&editRequestId=${encodeURIComponent(id)}`);
      router.refresh();
      } catch { setError("撤回失败，请稍后重试"); }
    });
  }
  const [exporting, setExporting] = useState(false);
  const filteredOutgoing = outgoingRequests.filter(
    (row) =>
      (outgoingFilter === "ALL" ||
        (outgoingFilter === "EXPENSE"
          ? row.kind === "EXPENSE"
          : row.kind !== "EXPENSE" && row.category === outgoingFilter)) &&
      (outgoingStatus === "ALL" || row.status === outgoingStatus),
  );
  const filteredReceivables = receivables;
  const arSummary = filteredReceivables.reduce<
    Record<string, { total: number; received: number; balance: number }>
  >((acc, row) => {
    const current = acc[row.currency] ?? { total: 0, received: 0, balance: 0 };
    current.balance += row.balance;
    current.total += row.invoiceAmount ?? row.balance;
    current.received += row.receivedAmount ?? 0;
    acc[row.currency] = current;
    return acc;
  }, {});
  const outgoingSummary = filteredOutgoing.reduce<Record<string, number>>(
    (acc, row) => {
      acc[row.currency] = (acc[row.currency] ?? 0) + row.amount;
      return acc;
    },
    {},
  );
  async function exportRows(section: string, ids: string[]) {
    if (!ids.length) return setError("请先选择需要导出的记录");
    setExporting(true);
    setError("");
    try {
      const response = await fetch("/api/finance/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section, ids, includeAttachments: true }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        return setError(payload.error ?? "导出失败");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `finance-export-${Date.now()}.zip`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }
  function batchOutgoing(action: "APPROVE" | "REJECT" | "DELETE") {
    const selected = outgoingRequests.filter((row) => selectedOutgoing.includes(row.id));
    if (!selected.length) return setError("请先选择申请记录");
    startTransition(async () => {
      setError("");
      if (action === "DELETE") {
        const result = await cancelFinanceRequests({ records: selected.map((row) => ({ id: row.id, entityType: row.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM" })), reason: batchReason });
        if (!result.ok) return setError(result.error ?? "批量删除失败");
      } else {
        const groups = [
          { entityType: "PAYMENT_REQUEST" as const, ids: selected.filter((row) => row.kind === "PAYMENT").map((row) => row.id) },
          { entityType: "EXPENSE_CLAIM" as const, ids: selected.filter((row) => row.kind === "EXPENSE").map((row) => row.id) },
        ].filter((group) => group.ids.length);
        for (const group of groups) {
          const result = await batchDecideFinanceRequests({ ...group, action, comment: batchReason });
          if (!result.ok) return setError(result.error ?? "批量审核失败");
        }
      }
      setBatchDialog(null); setBatchReason(""); setSelectedOutgoing([]); router.refresh();
    });
  }
  function batchBilling(action: "APPROVE" | "REJECT" | "DELETE") {
    const ids = filteredBilling.filter((row) => selectedBilling.includes(row.id)).map((row) => row.id);
    if (!ids.length) return setError("请先选择开票申请");
    startTransition(async () => {
      setError("");
      if (action === "DELETE") {
        for (const id of ids) { const result = await deleteBillingRequest(id, billingBatchReason); if (!result.ok) return setError(result.error ?? "批量删除失败"); }
      } else {
        const result = await batchDecideFinanceRequests({ entityType: "BILLING_REQUEST", ids, action, comment: billingBatchReason });
        if (!result.ok) return setError(result.error ?? "批量审核失败");
      }
      setBillingBatchDialog(null); setBillingBatchReason(""); setSelectedBilling([]); router.refresh();
    });
  }
  function changeOutgoingReviewer(row: OutgoingRow, reviewerId: string) {
    startTransition(async () => {
      const result = await changeFinanceRequestReviewer(row.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM", row.id, reviewerId);
      if (!result.ok) setError(result.error ?? "更换审核人失败"); else router.refresh();
    });
  }
  function submitPaymentSettlement() {
    if (!paying || pending || uploadingProof) return;
    const proofUrls = paymentForm.proofUrls.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
    const missing = [!paymentForm.paidAt && "付款日期", !paymentForm.transactionNo.trim() && "交易流水号", !proofUrls.length && "付款回单"].filter(Boolean);
    if (missing.length) return setPaymentError(`请填写${missing.join("、")}后再确认付款。`);
    setPaymentError("");
    startTransition(async () => {
      try {
        const result = await decideFinanceRequest(paying.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM", paying.id, "PAID", {
          actualPayerAccountId: actualPayerAccountId || undefined, accountCorrectionReason, paidAt: paymentForm.paidAt, transactionNo: paymentForm.transactionNo, proofUrls, comment: paymentForm.comment,
        });
        if (!result.ok) setPaymentError(result.error ?? "付款登记失败，请重试。");
        else { setPaying(null); router.refresh(); }
      } catch (error) {
        setPaymentError(error instanceof Error ? error.message : "请求中断，请重试；已填信息和上传凭证仍保留。");
      }
    });
  }
  const [proofDownloadError, setProofDownloadError] = useState("");
  const [downloadingProof, setDownloadingProof] = useState<string | null>(null);
  async function downloadPaymentProof(url: string) {
    setProofDownloadError("");
    if (!url.startsWith("/uploads/")) {
      try {
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("凭证链接无效。");
        if (["example.com", "www.example.com"].includes(parsed.hostname)) throw new Error("这条演示记录使用的是占位凭证链接，没有可下载的真实文件。请使用实际上传的付款凭证测试。");
        window.open(parsed.href, "_blank", "noopener,noreferrer");
      } catch (error) { setProofDownloadError(error instanceof Error ? error.message : "凭证链接无效。"); }
      return;
    }
    setDownloadingProof(url);
    try {
      const response = await fetch(`${url}?download=1`);
      if (response.redirected) throw new Error("登录状态已失效，请重新登录后下载凭证。");
      if (!response.ok) throw new Error(await readApiError(response, "凭证下载失败，请确认文件存在且当前账号有访问权限。"));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = decodeURIComponent(url.split("/").pop() || "付款凭证");
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) { setProofDownloadError(error instanceof Error ? error.message : "下载请求中断，请稍后重试。"); }
    finally { setDownloadingProof(null); }
  }
  async function uploadPaymentProofs(files: File[]) {
    if (!files.length) return;
    setUploadingProof(true); setPaymentError("");
    const uploaded: string[] = [];
    try {
      for (const file of files) {
        const form = new FormData(); form.set("file", file); form.set("scope", "PAYMENT");
        const response = await fetch("/api/finance/attachments/stage", { method: "POST", body: form });
        const body = await response.json().catch(() => ({})) as { fileUrl?: string; error?: string };
        if (!response.ok || !body.fileUrl) throw new Error(body.error ?? `${file.name} 上传失败`);
        uploaded.push(body.fileUrl);
      }
    } catch (uploadError) { setPaymentError(uploadError instanceof Error ? uploadError.message : "付款回单上传失败"); }
    finally {
      if (uploaded.length) setPaymentForm((current) => ({ ...current, proofUrls: [...new Set([...current.proofUrls.split(/[\n,]/).map(item => item.trim()).filter(Boolean), ...uploaded])].join("\n") }));
      setUploadingProof(false);
    }
  }
  const filteredBilling = billingRequests;
  const billingCount = (status: BillingFilter) =>
    billingStatusCounts[status] ?? 0;
  const displayBillingStatus = (row: BillingRow) => {
    if (row.status === "SUBMITTED" && row.approvalStatus === "SKIPPED") return "无需审核 · 待开票";
    if (row.status === "SUBMITTED" && row.approvalStatus === "APPROVED") return "审核通过 · 待开票";
    if (row.status === "SUBMITTED" && row.approvalStatus === "REJECTED") return "审核未通过";
    return billingLabels[row.status] ?? row.status;
  };
  function accept(row: BillingRow) {
    startTransition(async () => {
      setError("");
      const result = await acceptBillingRequest(row.id);
      if (!result.ok) return setError(result.error ?? "受理失败");
      if (row.documentType === "INVOICE") {
        router.push(`/invoices/new?billingRequestId=${row.id}&focus=invoice`);
      } else {
        setEmbeddedUrl(`/finance/billing/${row.id}/domestic`);
      }
      router.refresh();
    });
  }
  function remove() {
    if (!deleting) return;
    startTransition(async () => {
      setError("");
      const result = await deleteBillingRequest(deleting.id, deleteReason);
      if (!result.ok) return setError(result.error ?? "删除失败");
      setDeleting(null);
      setDeleteReason("");
      router.refresh();
    });
  }
  return (
    <div className="space-y-6">
      {proofDownloadError && <Modal open onClose={() => setProofDownloadError("")} title="凭证下载失败" size="sm"><p role="alert" className="text-sm text-rose-800">{proofDownloadError}</p><div className="mt-4 flex justify-end"><button type="button" className="btn-secondary" onClick={() => setProofDownloadError("")}>知道了</button></div></Modal>}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-brand-600">
            Finance Workbench
          </p>
          <div className="flex items-start gap-1">
            <h1 className="text-2xl font-bold text-slate-900">财务工作台</h1>
            <OperationPermissionNotice />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            统一处理开票、客户收款核销、渠道凭证与付款。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canViewBilling && (
            <Link href="/invoices" className="btn-secondary">
              Invoice
            </Link>
          )}
          <Link href="/finance" className="btn-secondary">
            返回结算中心
          </Link>
        </div>
      </header>
      <div className="flex flex-wrap divide-x divide-[#e7e0ef] rounded-lg border border-[#e7e0ef] bg-white px-4 py-3">
        {canViewBilling && (
          <>
            <Metric
              label="当前开票申请"
              value={`${billingPagination.total} 条`}
            />
            <Metric
              label={receivablePagination.status === "paid" ? "已收款历史" : "未完成应收"}
              value={`${receivablePagination.total} 条`}
            />
            <Metric
              label="待分配到账"
              value={`${unallocatedReceipts.length} 笔`}
            />
          </>
        )}
        {canViewPayment && (
          <Metric label="渠道待处理" value={`${channelPeriods.length} 条`} />
        )}
      </div>
      <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
        {canViewBilling && (
          <Tab
            active={mainTab === "BILLING"}
            onClick={() => setMainTab("BILLING")}
          >
            开票与收款
          </Tab>
        )}
        {canViewPayment && (
          <Tab
            active={mainTab === "PAYMENT"}
            onClick={() => setMainTab("PAYMENT")}
          >
            付款与报销
          </Tab>
        )}
      </div>
      {mainTab === "BILLING" ? (
        <div className="space-y-6">
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <div>
                <h2 className="font-semibold text-slate-900">开票申请记录</h2>
                <p className="mt-1 text-xs text-slate-500">
                  受理后直接进入已预填的 Invoice 或国内发票页面。
                </p>
              </div>
              <div className="flex flex-wrap items-end justify-end gap-2">
                <button type="button" className="btn-primary btn-sm" disabled={pending || !selectedBilling.length || selectedBilling.some((id) => billingRequests.find((row) => row.id === id)?.reviewerId !== currentUserId)} onClick={() => batchBilling("APPROVE")}>批量通过</button>
                <button type="button" className="btn-secondary btn-sm text-rose-700" disabled={pending || !selectedBilling.length || selectedBilling.some((id) => billingRequests.find((row) => row.id === id)?.reviewerId !== currentUserId)} onClick={() => { setBillingBatchReason(""); setBillingBatchDialog("REJECT"); }}>批量退回</button>
                {isAdmin && <button type="button" className="btn-secondary btn-sm text-rose-700" disabled={pending || !selectedBilling.length} onClick={() => { setBillingBatchReason(""); setBillingBatchDialog("DELETE"); }}>批量删除</button>}
                <input
                  aria-label="申请开始日期"
                  type="date"
                  className="input h-8 w-36 text-xs"
                  value={billingPagination.from}
                  onChange={(event) => updateQuery({ billingFrom: event.target.value }, "billing")}
                />
                <input
                  aria-label="申请结束日期"
                  type="date"
                  className="input h-8 w-36 text-xs"
                  value={billingPagination.to}
                  onChange={(event) => updateQuery({ billingTo: event.target.value }, "billing")}
                />
                <select
                  aria-label="记录范围"
                  className="input h-8 w-32 text-xs"
                  value={billingPagination.scope}
                  onChange={(event) => updateQuery({ billingScope: event.target.value }, "billing")}
                >
                  <option value="all">全部记录</option>
                  <option value="related">与我相关</option>
                  <option value="applied">我发起的</option>
                  <option value="reviewed">我审核过的</option>
                  <option value="to_review">待我审核</option>
                </select>
                <select
                  aria-label="申请人"
                  className="input h-8 w-32 text-xs"
                  value={billingPagination.applicantId}
                  onChange={(event) => updateQuery({ billingApplicant: event.target.value }, "billing")}
                >
                  <option value="">全部申请人</option>
                  {billingFilterUsers.map((user) => <option key={`applicant-${user.id}`} value={user.id}>{user.label}</option>)}
                </select>
                <select
                  aria-label="审核人"
                  className="input h-8 w-32 text-xs"
                  value={billingPagination.reviewerId}
                  onChange={(event) => updateQuery({ billingReviewer: event.target.value }, "billing")}
                >
                  <option value="">全部审核人</option>
                  {billingFilterUsers.map((user) => <option key={`reviewer-${user.id}`} value={user.id}>{user.label}</option>)}
                </select>
                {(
                  [
                    "SUBMITTED",
                    "PROCESSING",
                    "PARTIAL",
                    "COMPLETED",
                    "REJECTED",
                    "WITHDRAWN",
                    "ALL",
                  ] as BillingFilter[]
                ).map((status) => (
                  <button
                    key={status}
                    onClick={() => updateQuery({ billingStatus: status }, "billing")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${billingPagination.status === status ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:text-slate-900"}`}
                  >
                    {status === "ALL" ? "全部" : billingLabels[status]}
                    {billingCount(status) !== null ? ` ${billingCount(status)}` : ""}
                  </button>
                ))}
              </div>
            </div>
            {error && (
              <p className="mx-5 mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
                {error}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-slate-500">
                    <th className="w-10 px-3"><input type="checkbox" aria-label="全选当前开票申请" checked={filteredBilling.length > 0 && filteredBilling.every((row) => selectedBilling.includes(row.id))} onChange={(event) => setSelectedBilling(event.target.checked ? filteredBilling.map((row) => row.id) : [])} /></th>
                    <th className="px-5 py-3">申请单</th>
                    <th>客户 / 申请人</th>
                    <th>票据方式</th>
                    <th>状态</th>
                    <th className="text-right">申请 / 已开</th>
                    <th className="px-5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBilling.map((row) => (
                    <Fragment key={row.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="px-3"><input type="checkbox" aria-label={`选择 ${row.requestNo}`} checked={selectedBilling.includes(row.id)} onChange={(event) => setSelectedBilling((current) => event.target.checked ? [...new Set([...current, row.id])] : current.filter((id) => id !== row.id))} /></td>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">
                          {row.requestNo}
                        </p>
                        <p className="text-xs text-slate-500">
                          {new Date(row.submittedAt).toLocaleString("zh-CN")}
                        </p>
                      </td>
                      <td>
                        <p>{row.customerName}</p>
                        <p className="text-xs text-slate-500">
                          {row.applicantName}
                        </p>
                        {row.contractNos.length > 0 && (
                          <p className="mt-1 max-w-xs text-xs text-slate-500">
                            合同：{row.contractNos.join("、")}
                          </p>
                        )}
                      </td>
                      <td>
                        {row.documentType === "DOMESTIC"
                          ? "国内发票"
                          : "Invoice"}
                        <p className="text-xs text-slate-500">
                          {row.mergeMode === "MERGED"
                            ? `合并 ${row.lineCount} 条`
                            : "分别开票"}
                        </p>
                      </td>
                      <td>
                        <span className={`rounded-full px-2 py-1 text-xs ${row.status === "SUBMITTED" && ["APPROVED", "SKIPPED"].includes(row.approvalStatus ?? "") ? "bg-emerald-100 font-medium text-emerald-700" : row.approvalStatus === "REJECTED" ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-700"}`}>
                          {displayBillingStatus(row)}
                        </span>
                        {row.reviewerName && <p className="mt-1 text-xs text-slate-500">审核人：{row.reviewerName}</p>}
                      </td>
                      <td className="text-right">
                        <p className="font-medium">
                          {money(row.requestedAmount, row.currency)}
                        </p>
                        {row.issuedAmount > 0 && (
                          <p className="text-xs text-emerald-700">
                            已开 {money(row.issuedAmount, row.currency)}
                          </p>
                        )}
                      </td>
                      <td className="px-5 text-right">
                        {row.status === "SUBMITTED" && row.approvalStatus === "PENDING" && row.applicantId === currentUserId && <button type="button" className="mr-3 font-medium text-brand-700" disabled={pending} onClick={() => withdrawForEdit("BILLING_REQUEST", row.id)}>撤回修改</button>}{["REJECTED", "WITHDRAWN"].includes(row.status) && row.applicantId === currentUserId && <Link className="mr-3 text-xs font-medium text-brand-700 hover:underline" href={`/finance/workbench?editRequestType=BILLING_REQUEST&editRequestId=${encodeURIComponent(row.id)}`}>修改并重新提交</Link>}
                        {row.status === "SUBMITTED" && row.approvalStatus === "PENDING" && row.reviewerId === currentUserId && <button type="button" className="mr-3 text-xs font-medium text-brand-700 hover:underline" disabled={pending} onClick={() => { setReviewingBilling(row); setReviewReason(""); }}>审核</button>}
                        {isAdmin && <button type="button" className="mr-3 text-xs font-medium text-rose-700 hover:underline" onClick={() => { setDeleting(row); setDeleteReason(""); }}>删除</button>}
                        {row.documents.map((document, index) => (
                          <a key={document.id} href={row.documentType === "DOMESTIC" ? `/api/finance/domestic-invoices/${document.id}/original` : `/api/invoices/${document.id}/pdf`} className="mr-3 inline-flex text-xs font-medium text-brand-700 hover:underline" target="_blank" rel="noreferrer" download>
                            {row.documentType === "DOMESTIC" ? `下载国内发票${row.documents.length > 1 ? ` ${index + 1}` : ""}` : `下载 Invoice${row.documents.length > 1 ? ` ${index + 1}` : ""}`}
                          </a>
                        ))}
                        <button type="button" className="mr-3 text-xs font-medium text-brand-700 hover:underline" onClick={() => setExpandedBilling(expandedBilling === row.id ? null : row.id)}>{expandedBilling === row.id ? "收起详情" : "详情"}</button>
                        {row.status === "SUBMITTED" && ["APPROVED", "SKIPPED"].includes(row.approvalStatus ?? "") && canEditBilling ? (
                          <button
                            className="btn-primary"
                            disabled={pending}
                            onClick={() => accept(row)}
                          >
                            受理并开票
                          </button>
                        ) : (row.status === "PROCESSING" ||
                            row.status === "PARTIAL") &&
                          canEditBilling ? (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() =>
                              row.documentType === "INVOICE"
                                ? router.push(
                                    `/invoices/new?billingRequestId=${row.id}&focus=invoice`,
                                  )
                                : setEmbeddedUrl(
                                    `/finance/billing/${row.id}/domestic`,
                                  )
                            }
                          >
                            继续开票
                          </button>
                        ) : row.invoice ? (
                          <button
                            type="button"
                            onClick={() =>
                              setEmbeddedUrl(`/invoices/${row.invoice!.id}`)
                            }
                            className="text-brand-700 hover:underline"
                          >
                            查看{" "}
                            {row.invoice.actualInvoiceNo ??
                              row.invoice.invoiceNo}
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                    {expandedBilling === row.id && <tr><td colSpan={7} className="bg-[#faf8ff] px-5 py-4"><div className="grid gap-3 text-sm md:grid-cols-4"><p><span className="text-xs text-slate-500">申请单</span><br />{row.requestNo}</p><p><span className="text-xs text-slate-500">客户 / 申请人</span><br />{row.customerName} · {row.applicantName}</p><p><span className="text-xs text-slate-500">审核人</span><br />{row.reviewerName ?? "—"}</p><p><span className="text-xs text-slate-500">申请金额</span><br />{money(row.requestedAmount, row.currency)}</p><p><span className="text-xs text-slate-500">票据方式</span><br />{row.documentType === "DOMESTIC" ? "国内发票" : "Invoice"}</p><p><span className="text-xs text-slate-500">明细数量</span><br />{row.lineCount} 条</p><p><span className="text-xs text-slate-500">关联合同</span><br />{row.contractNos.join("、") || "—"}</p><p><span className="text-xs text-slate-500">当前状态</span><br />{displayBillingStatus(row)}</p>{visibleApplicantNote(row.applicantNote) && <p className="md:col-span-4"><span className="text-xs text-slate-500">申请备注</span><br /><span className="whitespace-pre-wrap break-words">{visibleApplicantNote(row.applicantNote)}</span></p>}</div>{row.documentType === "DOMESTIC" && <DomesticBillingInfo details={row.domesticDetails} />}<BillingItemsTable row={row} /><AttachmentLinks urls={row.attachmentUrls ?? []} label="客户确认金额截图" /><FinanceRequestTimeline events={row.timeline} /></td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {!filteredBilling.length && (
                <p className="p-10 text-center text-sm text-slate-500">
                  当前队列暂无申请。
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
              <span>共 {billingPagination.total} 条，第 {billingPagination.page} / {billingPagination.pageCount} 页；复选框仅选择当前页。</span>
              <div className="flex items-center gap-2">
                <select
                  aria-label="开票申请每页数量"
                  className="input h-8 w-24 text-xs"
                  value={billingPagination.pageSize}
                  onChange={(event) => updateQuery({ billingPageSize: event.target.value }, "billing")}
                >
                  {[20, 50, 100].map((size) => <option key={size} value={size}>{size} 条/页</option>)}
                </select>
                <button type="button" className="btn-secondary btn-sm" disabled={billingPagination.page <= 1} onClick={() => updateQuery({ billingPage: billingPagination.page - 1 })}>上一页</button>
                <button type="button" className="btn-secondary btn-sm" disabled={billingPagination.page >= billingPagination.pageCount} onClick={() => updateQuery({ billingPage: billingPagination.page + 1 })}>下一页</button>
              </div>
            </div>
          </section>
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h2 id="receivables" className="scroll-mt-20 font-semibold text-slate-900">应收账款汇总</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {receivablePagination.status === "paid"
                    ? "足额到账的应收移入已收款历史，记录和核销关系不会删除。"
                    : "登记到账时可直接关联应收、Invoice 和客户对账。"}
                </p>
              </div>
              <div className="flex flex-wrap items-end justify-end gap-3">
                <div className="flex rounded-md bg-slate-100 p-1" aria-label="应收状态视图">
                  <button type="button" className={`rounded px-3 py-1.5 text-xs font-medium ${receivablePagination.status === "open" ? "bg-white text-brand-700" : "text-slate-600"}`} onClick={() => updateQuery({ arStatus: "open" }, "receivable")}>待收款</button>
                  <button type="button" className={`rounded px-3 py-1.5 text-xs font-medium ${receivablePagination.status === "paid" ? "bg-white text-brand-700" : "text-slate-600"}`} onClick={() => updateQuery({ arStatus: "paid" }, "receivable")}>已收款历史</button>
                </div>
                <select aria-label="应收记录范围" className="input w-40" value={receivablePagination.scope} onChange={event=>updateQuery({ arScope:event.target.value },"receivable")}><option value="all">全部应收</option><option value="mine">我提交的Invoice</option></select>
                {receivablePagination.customerId && <button type="button" className="btn-secondary" onClick={()=>updateQuery({arCustomer:null},"receivable")}>清除客户筛选</button>}
                <label className="block min-w-40">
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    应收月份
                  </span>
                  <input
                    type="month"
                    className="input"
                    value={receivablePagination.month}
                    onChange={(event) => updateQuery({ arMonth: event.target.value }, "receivable")}
                  />
                </label>
              {canEditReceipt && receivablePagination.status === "open" && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setEmbeddedUrl("/finance/receipts/new")}
                >
                  登记客户到账
                </button>
              )}
              </div>
            </div>
            <div className="grid gap-3 border-b border-slate-100 bg-slate-50/40 p-5 md:grid-cols-2">
              {(["USD", "CNY"] as const).map((currencyCode) => {
                const value = arSummary[currencyCode] ?? {
                  total: 0,
                  received: 0,
                  balance: 0,
                };
                return (
                  <div
                    key={currencyCode}
                    className="rounded-lg border border-[#e7e0ef] bg-white px-4 py-3"
                  >
                    <p className="text-xs font-medium text-slate-600">
                      {currencyCode === "USD"
                        ? "美元应收余额"
                        : "人民币应收余额"}
                    </p>
                    <p className="mt-1 text-lg font-semibold text-slate-900">
                      {money(value.balance, currencyCode)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      应收 {value.total.toFixed(2)} · 已收{" "}
                      {value.received.toFixed(2)}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-slate-500">
                    <th className="w-10 px-3 py-3">
                      <span className="sr-only">选择</span>
                    </th>
                    <th className="px-5 py-3">客户</th>
                    <th>发票号码</th>
                    <th>系统单号</th>
                    <th>到期日</th>
                    <th>状态</th>
                    <th className="text-right">{receivablePagination.status === "paid" ? "原应收 / 已收" : "应收余额"}</th>
                    <th className="px-5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReceivables.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="px-2">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${row.invoiceNo}`}
                          checked={selectedReceivables.includes(row.id)}
                          onChange={(event) =>
                            setSelectedReceivables((current) =>
                              event.target.checked
                                ? [...new Set([...current, row.id])]
                                : current.filter((id) => id !== row.id),
                            )
                          }
                        />
                      </td>
                      <td className="px-5 py-3">
                        <p className="font-medium">{row.customerName}</p>
                      </td>
                      <td className="font-medium">{row.actualInvoiceNo}</td>
                      <td className="text-xs text-slate-500">
                        {row.invoiceNo}
                      </td>
                      <td>
                        {new Date(row.dueDate).toLocaleDateString("zh-CN")}
                      </td>
                      <td>
                        <span>{row.status === "PAID" ? "已收款" : row.status}</span>
                        {receivablePagination.status === "paid" && row.lastReceivedAt && <p className="mt-1 text-xs text-slate-500">最后到账 {new Date(row.lastReceivedAt).toLocaleDateString("zh-CN")}</p>}
                        {receivablePagination.status === "paid" && row.lastReceiptNo && <p className="text-xs text-slate-500">流水 {row.lastReceiptNo}</p>}
                      </td>
                      <td className="text-right font-medium">
                        {receivablePagination.status === "paid" ? (
                          <>
                            <p>{money(row.invoiceAmount ?? 0, row.currency)}</p>
                            <p className="text-xs font-normal text-emerald-700">已收 {money(row.allocatedAmount || row.receivedAmount || 0, row.currency)}</p>
                          </>
                        ) : money(row.balance, row.currency)}
                        {!['CNY','RMB'].includes(row.currency.toUpperCase()) && <p className="mt-1 text-xs font-normal text-slate-500">{row.fxSnapshotRate ? `汇率快照：1 ${row.currency} = ${row.fxSnapshotRate} CNY` : '按原币显示 · 汇率未记录'}</p>}
                      </td>
                      <td className="px-5 text-right">
                        {canEditReceipt && receivablePagination.status === "open" ? (
                          <>
                            <button
                              type="button"
                              className="text-brand-700 hover:underline"
                              onClick={() =>
                                setEmbeddedUrl(
                                  `/finance/receipts/new?customerId=${row.customerId ?? ""}&arId=${row.id}`,
                                )
                              }
                            >
                              登记到账
                            </button>
                            {row.originalFileUrl && row.invoiceId && (
                              <a
                                className="ml-3 text-brand-700 hover:underline"
                                href={`/api/finance/domestic-invoices/${row.invoiceId}/original`}
                                download
                              >
                                下载原件
                              </a>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-end gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
                <div className="hidden">
                  {Object.entries(arSummary).map(([currency, value]) => (
                    <span key={currency}>
                      <strong>{currency}</strong> 应收 {value.total.toFixed(2)}{" "}
                      · 已收 {value.received.toFixed(2)} · 余额{" "}
                      {value.balance.toFixed(2)}
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() =>
                      setSelectedReceivables(
                        selectedReceivables.length ===
                          filteredReceivables.length
                          ? []
                          : filteredReceivables.map((row) => row.id),
                      )
                    }
                  >
                    {filteredReceivables.length > 0 &&
                    selectedReceivables.length === filteredReceivables.length
                      ? "取消全选"
                      : "全选"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={exporting || !selectedReceivables.length}
                    onClick={() =>
                      void exportRows(
                        "ACCOUNTS_RECEIVABLE",
                        selectedReceivables,
                      )
                    }
                  >
                    导出已选（含附件）
                  </button>
                </div>
              </div>
              {!filteredReceivables.length && (
                <p className="p-10 text-center text-sm text-slate-500">
                  {receivablePagination.status === "paid" ? "暂无已收款历史。" : "暂无待收款应收。"}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
              <span>共 {receivablePagination.total} 条，第 {receivablePagination.page} / {receivablePagination.pageCount} 页。</span>
              <div className="flex items-center gap-2">
                <select aria-label="应收每页数量" className="input h-8 w-24 text-xs" value={receivablePagination.pageSize} onChange={(event) => updateQuery({ arPageSize: event.target.value }, "receivable")}>
                  {[20, 50, 100].map((size) => <option key={size} value={size}>{size} 条/页</option>)}
                </select>
                <button type="button" className="btn-secondary btn-sm" disabled={receivablePagination.page <= 1} onClick={() => updateQuery({ arPage: receivablePagination.page - 1 })}>上一页</button>
                <button type="button" className="btn-secondary btn-sm" disabled={receivablePagination.page >= receivablePagination.pageCount} onClick={() => updateQuery({ arPage: receivablePagination.page + 1 })}>下一页</button>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <section className="card overflow-hidden">
          <div className="border-b border-slate-100 p-5">
            <h2 className="font-semibold text-slate-900">付款申请记录</h2>
            <p className="mt-1 text-xs text-slate-500">
              按渠道商、联盟商固费、公司采购、费用报销和其他付款统一筛选与汇总。
            </p>
          </div>
          <div className="space-y-3 border-b border-slate-100 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    "ALL",
                    "CHANNEL",
                    "AFFILIATE",
                    "SUPPLIER",
                    "EXPENSE",
                    "OTHER",
                  ] as const
                ).map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setOutgoingFilter(category)}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${outgoingFilter === category ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}
                  >
                    {category === "ALL"
                      ? "全部"
                      : category === "CHANNEL"
                        ? "渠道商"
                        : category === "AFFILIATE"
                          ? "联盟商固费"
                          : category === "SUPPLIER"
                            ? "公司采购"
                            : category === "EXPENSE"
                              ? "费用报销"
                              : "其他"}
                  </button>
                ))}
                <select aria-label="付款申请状态筛选" className="input h-9 w-32 py-1 text-xs" value={outgoingStatus} onChange={(event) => setOutgoingStatus(event.target.value)}>
                  <option value="ALL">全部状态</option><option value="SUBMITTED">待审核</option><option value="APPROVED">待付款</option><option value="REJECTED">已退回</option><option value="WITHDRAWN">已撤回</option><option value="PAID">已付款</option><option value="CANCELLED">已删除</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn-primary" disabled={pending || !selectedOutgoing.length || selectedOutgoing.some((id) => outgoingRequests.find((row) => row.id === id)?.reviewerId !== currentUserId)} onClick={() => batchOutgoing("APPROVE")}>批量通过</button>
                <button type="button" className="btn-secondary text-rose-700" disabled={pending || !selectedOutgoing.length || selectedOutgoing.some((id) => outgoingRequests.find((row) => row.id === id)?.reviewerId !== currentUserId)} onClick={() => { setBatchReason(""); setBatchDialog("REJECT"); }}>批量退回</button>
                {isAdmin && <button type="button" className="btn-secondary text-rose-700" disabled={pending || !selectedOutgoing.length} onClick={() => { setBatchReason(""); setBatchDialog("DELETE"); }}>批量删除</button>}
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!filteredOutgoing.length}
                  onClick={() =>
                    setSelectedOutgoing(
                      selectedOutgoing.length === filteredOutgoing.length
                        ? []
                        : filteredOutgoing.map((row) => row.id),
                    )
                  }
                >
                  {filteredOutgoing.length > 0 &&
                  selectedOutgoing.length === filteredOutgoing.length
                    ? "取消全选"
                    : "全选"}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={exporting || !selectedOutgoing.length}
                  onClick={() =>
                    void exportRows("PAYMENTS_AND_EXPENSES", selectedOutgoing)
                  }
                >
                  导出已选（含附件）
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-slate-600">
              {Object.entries(outgoingSummary).map(([currency, amount]) => (
                <span key={currency}>
                  <strong>{currency}</strong> {amount.toFixed(2)}
                </span>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-slate-500">
                    <th className="w-10 px-2"></th>
                    <th className="py-2">申请单</th>
                    <th>分类</th>
                    <th>对象</th>
                    <th>状态</th>
                    <th className="text-right">金额</th>
                    <th className="px-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredOutgoing.map((row) => (
                    <Fragment key={row.id}>
                    <tr>
                      <td className="px-2">
                        <input
                          type="checkbox"
                          checked={selectedOutgoing.includes(row.id)}
                          onChange={(event) =>
                            setSelectedOutgoing((current) =>
                              event.target.checked
                                ? [...new Set([...current, row.id])]
                                : current.filter((id) => id !== row.id),
                            )
                          }
                        />
                      </td>
                      <td className="py-2 font-medium">{row.requestNo}</td>
                      <td>
                        {row.kind === "EXPENSE"
                          ? "费用报销"
                          : row.category === "CHANNEL"
                            ? "渠道商"
                            : row.category === "AFFILIATE"
                              ? "联盟商固费"
                              : row.category === "SUPPLIER"
                                ? "公司采购"
                                : "其他"}
                      </td>
                      <td>{row.objectName}</td>
                      <td>{row.status === "WITHDRAWN" ? "已撤回" : row.status}</td>
                      <td className="text-right">
                        {money(row.amount, row.currency)}
                      </td>
<td className="px-3 text-right"><div className="flex flex-wrap justify-end gap-x-3 gap-y-1">{row.status === "SUBMITTED" && row.approvalStatus === "PENDING" && row.applicantId === currentUserId && <button type="button" className="mr-3 font-medium text-brand-700" disabled={pending} onClick={() => withdrawForEdit(row.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM", row.id)}>撤回修改</button>}{["REJECTED", "WITHDRAWN"].includes(row.status) && row.applicantId === currentUserId && <Link className="font-medium text-brand-700 hover:underline" href={`/finance/workbench?editRequestType=${row.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM"}&editRequestId=${encodeURIComponent(row.id)}`}>修改并重新提交</Link>}{row.status === "SUBMITTED" && row.approvalStatus === "PENDING" && row.reviewerId === currentUserId && <button type="button" className="font-medium text-brand-700 hover:underline" disabled={pending} onClick={() => { setReviewingOutgoing(row); setReviewReason(""); }}>审核</button>}{isAdmin && ["SUBMITTED", "REJECTED"].includes(row.status) && <button type="button" className="font-medium text-rose-700 hover:underline" onClick={() => { setSelectedOutgoing([row.id]); setBatchReason(""); setBatchDialog("DELETE"); }}>删除</button>}{row.kind==="PAYMENT"&&row.status==="PAID"&&(canManagePayment||row.applicantId===currentUserId)&&<button className="font-medium text-brand-700 hover:underline" onClick={()=>setExpandedOutgoing(row.id)}>更新凭证／登记付款失败</button>}<button type="button" className="text-brand-700 hover:underline" onClick={() => setExpandedOutgoing(expandedOutgoing === row.id ? null : row.id)}>{expandedOutgoing === row.id ? "收起详情" : "详情"}</button>{row.status === "APPROVED" && canEditPayment && <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => { setPaymentError(""); setPaying(row); setPaymentForm({ paidAt: new Date().toISOString().slice(0, 10), transactionNo: "", proofUrls: "", comment: "" }); }}>核销</button>}{row.paymentProofUrls.map((url, index) => <button type="button" key={url} disabled={downloadingProof !== null} onClick={() => void downloadPaymentProof(url)} className="font-medium text-brand-700 hover:underline disabled:opacity-50">{downloadingProof === url ? "下载中…" : "下载凭证"}{row.paymentProofUrls.length > 1 ? index + 1 : ""}</button>)}</div></td>
                    </tr>
                    {expandedOutgoing === row.id && <tr><td colSpan={7} className="bg-[#faf8ff] px-5 py-4"><OutgoingDetails row={row} />{row.kind === "PAYMENT" && (canManagePayment || row.applicantId===currentUserId) && <PaymentLifecyclePanel row={row} accounts={payerAccounts} canReview={canManagePayment} />}{row.applicantId === currentUserId && row.approvalStatus === "PENDING" && <label className="mt-3 block max-w-md text-xs font-medium text-slate-600">更换审核人<select className="input mt-1" value={row.reviewerId ?? ""} disabled={pending} onChange={(event) => changeOutgoingReviewer(row, event.target.value)}>{reviewerOptions.map((option) => <option key={option.id} value={option.id}>{option.label} · {option.email}</option>)}</select></label>}</td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {!filteredOutgoing.length && (
                <p className="py-6 text-center text-sm text-slate-500">
                  暂无付款或报销申请。
                </p>
              )}
            </div>
          </div>
          <div className="grid gap-3 p-5 md:grid-cols-2">
            {channelPeriods.map((row) => (
              <Link
                key={row.id}
                href={`/finance/channel-reconciliations/${row.reconciliationId}`}
                className="rounded-lg border border-slate-200 p-4 hover:border-brand-300 hover:bg-brand-50/30"
              >
                <div className="flex justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {row.customerName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {row.channelName} · {row.periodLabel}
                    </p>
                  </div>
                  <span className="h-fit rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-700">
                    {row.status}
                  </span>
                </div>
                <div className="mt-4 flex justify-between text-sm">
                  <span className="text-slate-500">待付余额</span>
                  <strong>{money(row.balance, row.currency)}</strong>
                </div>
                {canEditPayment && (
                  <p className="mt-3 text-right text-xs font-medium text-brand-700">
                    进入审核 / 付款 →
                  </p>
                )}
              </Link>
            ))}
            {!channelPeriods.length && (
              <p className="col-span-2 py-10 text-center text-sm text-slate-500">
                暂无待处理付款记录。
              </p>
            )}
          </div>
        </section>
      )}
      {mainTab === "PAYMENT" && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <h2 className="font-semibold text-slate-900">渠道应付数据异常</h2>
              <p className="mt-1 text-xs text-slate-500">
                渠道应付数据关联、金额等校验问题，不表示银行付款失败；银行失败请在付款申请中人工登记。当前展示最近 50 条。
              </p>
            </div>
            <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-700">
              {payableExceptions.length} 条
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500">
                  <th className="px-5 py-3">客户</th>
                  <th>客户对账</th>
                  <th>异常原因</th>
                  <th>发生时间</th>
                  <th className="px-5 text-right">处理入口</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payableExceptions.map((row) => (
                  <tr key={row.id} className="align-top hover:bg-red-50/30">
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {row.customerName}
                    </td>
                    <td className="py-3 text-slate-600">
                      {row.reconciliationLabel}
                    </td>
                    <td className="max-w-xl py-3 pr-4 text-red-700">
                      {row.reason}
                    </td>
                    <td className="whitespace-nowrap py-3 text-slate-500">
                      {new Date(row.createdAt).toLocaleString("zh-CN")}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {row.customerId ? (
                        <Link
                          href={`/finance/customers/${row.customerId}`}
                          className="text-brand-700 hover:underline"
                        >
                          查看客户对账
                        </Link>
                      ) : (
                        <Link
                          href="/finance"
                          className="text-brand-700 hover:underline"
                        >
                          前往结算中心
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!payableExceptions.length && (
              <p className="p-10 text-center text-sm text-slate-500">
                暂无渠道应付数据异常。
              </p>
            )}
          </div>
        </section>
      )}
      {embeddedUrl && (
        <Modal
          open
          onClose={() => {
            setEmbeddedUrl(null);
            router.refresh();
          }}
          title="财务工作台处理"
          size="xl"
        >
          <iframe
            title="财务工作台内嵌处理"
            src={embeddedUrl}
            className="h-[75vh] w-full rounded-md border border-slate-200 bg-white"
          />
        </Modal>
      )}
      {reviewingBilling && (
        <Modal open onClose={() => !pending && setReviewingBilling(null)} title="审核开票申请" size="md">
          <div className="space-y-4"><div className="grid gap-3 rounded-lg bg-[#faf8ff] p-4 text-sm sm:grid-cols-2"><p><span className="text-xs text-slate-500">申请单</span><br />{reviewingBilling.requestNo}</p><p><span className="text-xs text-slate-500">客户 / 申请人</span><br />{reviewingBilling.customerName} · {reviewingBilling.applicantName}</p><p><span className="text-xs text-slate-500">票据方式</span><br />{reviewingBilling.documentType === "DOMESTIC" ? "国内发票" : "Invoice"} · {reviewingBilling.lineCount} 条</p><p><span className="text-xs text-slate-500">申请金额</span><br />{money(reviewingBilling.requestedAmount, reviewingBilling.currency)}</p><p className="sm:col-span-2"><span className="text-xs text-slate-500">关联合同</span><br />{reviewingBilling.contractNos.join("、") || "—"}</p>{visibleApplicantNote(reviewingBilling.applicantNote) && <p className="sm:col-span-2"><span className="text-xs text-slate-500">申请备注</span><br /><span className="whitespace-pre-wrap break-words">{visibleApplicantNote(reviewingBilling.applicantNote)}</span></p>}</div>{reviewingBilling.documentType === "DOMESTIC" && <DomesticBillingInfo details={reviewingBilling.domesticDetails} />}<BillingItemsTable row={reviewingBilling} /><AttachmentLinks urls={reviewingBilling.attachmentUrls ?? []} label="客户确认金额截图" /><label className="block text-sm"><span className="label">退回原因（选择退回时必填）</span><textarea className="input min-h-24" value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} placeholder="请说明需要申请人补充或修改的内容" /></label><div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={pending} onClick={() => setReviewingBilling(null)}>取消</button><button type="button" className="btn-secondary text-rose-700" disabled={pending || reviewReason.trim().length < 2} onClick={() => startTransition(async () => { const result = await decideFinanceRequest("BILLING_REQUEST", reviewingBilling.id, "REJECT", reviewReason); if (!result.ok) setError(result.error ?? "退回失败"); else { setReviewingBilling(null); router.refresh(); } })}>退回申请</button><button type="button" className="btn-primary" disabled={pending} onClick={() => startTransition(async () => { const result = await decideFinanceRequest("BILLING_REQUEST", reviewingBilling.id, "APPROVE"); if (!result.ok) setError(result.error ?? "审核失败"); else { setReviewingBilling(null); router.refresh(); } })}>审核通过</button></div></div>
        </Modal>
      )}
      {reviewingOutgoing && (
        <Modal open onClose={() => !pending && setReviewingOutgoing(null)} title={reviewingOutgoing.kind === "PAYMENT" ? "审核付款申请" : "审核费用报销"} size="md">
          <div className="space-y-4"><OutgoingDetails row={reviewingOutgoing} /><label className="block text-sm"><span className="label">退回原因（选择退回时必填）</span><textarea className="input min-h-24" value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} placeholder="请说明需要申请人补充或修改的内容" /></label><div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={pending} onClick={() => setReviewingOutgoing(null)}>取消</button><button type="button" className="btn-secondary text-rose-700" disabled={pending || reviewReason.trim().length < 2} onClick={() => startTransition(async () => { const result = await decideFinanceRequest(reviewingOutgoing.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM", reviewingOutgoing.id, "REJECT", reviewReason); if (!result.ok) setError(result.error ?? "退回失败"); else { setReviewingOutgoing(null); router.refresh(); } })}>退回申请</button><button type="button" className="btn-primary" disabled={pending} onClick={() => startTransition(async () => { const result = await decideFinanceRequest(reviewingOutgoing.kind === "PAYMENT" ? "PAYMENT_REQUEST" : "EXPENSE_CLAIM", reviewingOutgoing.id, "APPROVE"); if (!result.ok) setError(result.error ?? "审核失败"); else { setReviewingOutgoing(null); router.refresh(); } })}>审核通过</button></div></div>
        </Modal>
      )}
      {paying && (
        <Modal open onClose={() => !pending && !uploadingProof && setPaying(null)} title="登记付款并核销" size="sm">
          {paymentError && <p role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{paymentError}</p>}
          <div className="space-y-4"><p className="text-sm text-slate-700">{paying.requestNo} · {paying.objectName} · <strong>{money(paying.returnedAmount || paying.amount, paying.currency)}</strong></p>{paying.kind === "PAYMENT" && <><label className="block text-sm"><span className="label">实际付款账户</span><PaymentAccountSelector emptyAccountId={paying.baselinePayerAccountId} accounts={payerAccounts} currency={paying.currency} entity={paying.payerEntityKey||paying.payerEntity} value={actualPayerAccountId} onChange={setActualPayerAccountId} emptyLabel={`沿用原账户：${paying.actualPayerLabel||paying.originalPayerLabel||"历史未记录，请选择实际账户"}`}/></label><PaymentAccountDetails title="申请时付款账户（历史记录）" details={paying.originalPayerDetails}/><PaymentAccountDetails title="最近实际付款账户（历史记录）" details={paying.actualPayerDetails}/><label className="block text-sm"><span className="label">账户修正原因（更换账户时必填）</span><textarea className="input" value={accountCorrectionReason} onChange={e=>setAccountCorrectionReason(e.target.value)}/></label></>}<label className="block text-sm"><span className="label">付款日期 *</span><input type="date" className="input" value={paymentForm.paidAt} onChange={(event) => setPaymentForm({ ...paymentForm, paidAt: event.target.value })} /></label><label className="block text-sm"><span className="label">交易流水号 *</span><input className="input" value={paymentForm.transactionNo} onChange={(event) => setPaymentForm({ ...paymentForm, transactionNo: event.target.value })} /></label><label className="block text-sm"><span className="label">付款回单 *</span><input type="file" multiple className="input mb-2" disabled={uploadingProof || pending} onChange={(event) => void uploadPaymentProofs(Array.from(event.target.files ?? []))} /><textarea className="input min-h-24" value={paymentForm.proofUrls} onChange={(event) => setPaymentForm({ ...paymentForm, proofUrls: event.target.value })} placeholder="也可填写回单 URL，每行一条" />{uploadingProof && <span className="mt-1 block text-xs text-slate-500">正在上传付款回单…</span>}</label><label className="block text-sm"><span className="label">付款备注</span><textarea className="input min-h-20" value={paymentForm.comment} onChange={(event) => setPaymentForm({ ...paymentForm, comment: event.target.value })} /></label><div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={pending || uploadingProof} onClick={() => setPaying(null)}>取消</button><button type="button" className="btn-primary" disabled={pending || uploadingProof} onClick={submitPaymentSettlement}>{pending ? "处理中…" : "确认付款并核销"}</button></div></div>
        </Modal>
      )}
      {batchDialog && (
        <Modal open onClose={() => !pending && setBatchDialog(null)} title={batchDialog === "REJECT" ? "批量退回申请" : "批量删除申请"} size="sm">
          <div className="space-y-4">
            <p className="text-sm text-slate-700">已选择 <strong>{selectedOutgoing.length}</strong> 条记录。{batchDialog === "DELETE" ? "只有未产生付款事实的待审核或已退回记录可以删除。" : "退回原因会分别写入每条申请的审核记录并通知申请人。"}</p>
            <label className="block space-y-1.5 text-sm text-slate-700"><span className="font-medium">{batchDialog === "REJECT" ? "退回原因" : "删除原因"} *</span><textarea className="input min-h-24 resize-y" value={batchReason} onChange={(event) => setBatchReason(event.target.value)} autoFocus placeholder="请填写具体原因" /></label>
            <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={pending} onClick={() => setBatchDialog(null)}>取消</button><button type="button" className="btn-danger" disabled={pending || batchReason.trim().length < 2} onClick={() => batchOutgoing(batchDialog)}>{pending ? "处理中…" : "确认"}</button></div>
          </div>
        </Modal>
      )}
      {billingBatchDialog && (
        <Modal open onClose={() => !pending && setBillingBatchDialog(null)} title={billingBatchDialog === "REJECT" ? "批量退回开票申请" : "批量删除开票申请"} size="sm">
          <div className="space-y-4"><p className="text-sm text-slate-700">已选择 <strong>{selectedBilling.length}</strong> 条开票申请。操作结果会同步到申请人的财务流程记录和站内信。</p><label className="block space-y-1.5 text-sm text-slate-700"><span className="font-medium">{billingBatchDialog === "REJECT" ? "退回原因" : "删除原因"} *</span><textarea className="input min-h-24 resize-y" value={billingBatchReason} onChange={(event) => setBillingBatchReason(event.target.value)} autoFocus /></label><div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={pending} onClick={() => setBillingBatchDialog(null)}>取消</button><button type="button" className="btn-danger" disabled={pending || billingBatchReason.trim().length < 2} onClick={() => batchBilling(billingBatchDialog)}>{pending ? "处理中…" : "确认"}</button></div></div>
        </Modal>
      )}
      {deleting && (
        <Modal
          open
          onClose={() => !pending && setDeleting(null)}
          title="删除开票申请"
          size="sm"
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              将删除申请 <strong>{deleting.requestNo}</strong>
              。关联票据和应收入口会隐藏，财务历史与审计日志仍保留。
            </p>
            {deleting.status !== "SUBMITTED" && (
              <label className="block space-y-1.5 text-sm text-slate-700">
                <span className="font-medium">删除原因 *</span>
                <textarea
                  className="input min-h-24 resize-y"
                  value={deleteReason}
                  onChange={(event) => setDeleteReason(event.target.value)}
                  placeholder="说明删除原因，便于后续审计"
                  autoFocus
                />
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-secondary"
                disabled={pending}
                onClick={() => setDeleting(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                disabled={
                  pending ||
                  (deleting.status !== "SUBMITTED" &&
                    deleteReason.trim().length < 2)
                }
                onClick={remove}
              >
                {pending ? "删除中…" : "确认删除"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function BillingItemsTable({ row }: { row: BillingRow }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-lg border border-[#e7e0ef] bg-white">
      <table className="w-full min-w-[680px] text-sm">
        <thead><tr className="border-b bg-[#faf8ff] text-left text-xs text-slate-500"><th className="px-3 py-2">开票明细</th><th>费用期间</th><th className="text-right">数量</th><th className="text-right">单价</th><th className="text-right">税率</th><th className="px-3 text-right">金额</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{row.items.map((item, index) => <tr key={`${item.description}-${index}`}><td className="px-3 py-2"><span className="font-medium text-slate-800">{item.description}</span>{item.remark?.trim() && <span className="mt-1 block whitespace-pre-wrap break-words text-xs text-slate-500">备注：{item.remark}</span>}</td><td>{item.period || "—"}</td><td className="text-right">{item.quantity}</td><td className="text-right">{money(item.unitPrice, row.currency)}</td><td className="text-right">{item.taxRate == null ? "不适用" : `${(item.taxRate * 100).toFixed(2)}%`}</td><td className="px-3 text-right font-medium">{money(item.amount, row.currency)}</td></tr>)}</tbody>
      </table>
      {!row.items.length && <p className="p-4 text-center text-sm text-slate-500">暂无开票明细。</p>}
      <FinanceRequestTimeline events={row.timeline} />
    </div>
  );
}

function Tab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${active ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
    >
      {children}
    </button>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-40 flex-1 px-4 py-1 first:pl-0 last:pr-0">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
    </div>
  );
}
