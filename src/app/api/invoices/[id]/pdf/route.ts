import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isStaff } from "@/lib/permissions";
import {
  generateInvoicePdf,
  invoicePdfFilename,
  type InvoicePdfData,
} from "@/lib/invoicePdf";
import {
  FeaturePermissionError,
  requireFeaturePermission,
} from "@/lib/permissionGuard";
import { getSession } from "@/lib/session";
import { errorResponse } from "@/lib/appError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseBankSnapshot(value: string): InvoicePdfData["bankSnapshot"] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const source = parsed as Record<string, unknown>;
    const text = (key: string) =>
      typeof source[key] === "string" ? source[key] as string : null;
    return {
      supportedCurrencies: Array.isArray(source.supportedCurrencies) ? (source.supportedCurrencies as unknown[]).filter((value): value is string => typeof value === "string" && /^[A-Z]{3}$/.test(value)) : undefined,
      issuerName: text("issuerName"),
      beneficiary: text("beneficiary"),
      bankName: text("bankName"),
      bankAddress: text("bankAddress"),
      swiftCode: text("swiftCode"),
      accountNo: text("accountNo"),
      sortCode: text("sortCode"), routingNumber: text("routingNumber"), iban: text("iban"), bic: text("bic"),
    };
  } catch {
    return {};
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  if (!isStaff(session.role)) {
    return NextResponse.json(
      { error: "仅内部员工可以下载 Invoice" },
      { status: 403 },
    );
  }

  const { id } = await params;
  let invoice;
  try {
    invoice = await prisma.invoice.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        billingRequest: { select: { applicantId: true } },
      },
    });
  } catch (error) {
    return errorResponse(error, "invoices.pdf.lookup");
  }
  if (!invoice) {
    return NextResponse.json({ error: "Invoice 不存在" }, { status: 404 });
  }

  // The applicant can download the document produced from their own request
  // even when their role does not grant general Invoice browsing. Every other
  // internal user still needs the normal Invoice read permission.
  const isRequestApplicant =
    invoice.billingRequest?.applicantId === session.userId;
  if (!isRequestApplicant) {
    try {
      await requireFeaturePermission(session, "finance.invoices", "READ");
    } catch (error) {
      if (error instanceof FeaturePermissionError) {
        return NextResponse.json(
          { error: "无权访问 Invoice" },
          { status: 403 },
        );
      }
      return errorResponse(error, "invoices.pdf.authorization");
    }
  }

  const pdfInvoice: InvoicePdfData = {
    invoiceNo: invoice.invoiceNo,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    periodLabel: invoice.periodLabel,
    feeType: invoice.feeType,
    clientName: invoice.clientName,
    clientAddress: invoice.clientAddress,
    currency: invoice.currency,
    totalAmount: invoice.totalAmount,
    currencyTotals: Array.from(
      invoice.items.reduce((totals, item) => {
        const currency = item.currency.trim().toUpperCase();
        totals.set(currency, (totals.get(currency) ?? 0) + item.amount);
        return totals;
      }, new Map<string, number>()),
      ([currency, amount]) => ({ currency, amount }),
    ).sort((left, right) => left.currency.localeCompare(right.currency)),
    bankSnapshot: parseBankSnapshot(invoice.bankSnapshot),
    terms: invoice.terms,
    items: invoice.items.map((item) => ({
      feeType: item.feeType,
      currency: item.currency,
      periodType: item.periodType,
      periodLabel: item.periodLabel,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      amount: item.amount,
    })),
  };

  try {
    const pdf = await generateInvoicePdf(pdfInvoice);
    const filename = invoicePdfFilename(pdfInvoice);
    const fallback = `invoice-${invoice.invoiceNo}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error, `invoices.pdf:${invoice.id}`);
  }
}
