import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { businessNotificationText } from "@/lib/businessNotificationSummary";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterBar, SearchFilter } from "@/components/ui/Filters";
import { MultiSelectFilter } from "@/components/ui/MultiSelectFilter";
import { REMINDER_TYPE_LABELS } from "@/lib/constants";
import { ReminderFormModal } from "./ReminderFormModal";
import { ReminderItem } from "./ReminderItem";
import { MarkAllReadButton } from "./MarkAllReadButton";
import { hasPermissionLevel } from "@/lib/permissionGuard";
import { resolveUserPermission } from "@/lib/permissionResolver";
import { isStaff } from "@/lib/dataScope";

export const metadata = { title: "提醒管理 · Thraive联盟营销系统" };

function csv(sp: Record<string, string | undefined>, key: string): string[] {
  return (sp[key] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export default async function RemindersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const permission = await resolveUserPermission(session.userId, "reminders.records");
  if (!hasPermissionLevel(permission, "READ")) return null;
  const canEdit = hasPermissionLevel(permission, "EDIT");
  const canManage = hasPermissionLevel(permission, "MANAGE");
  const sp = await searchParams;

  const typeFilter = csv(sp, "type");
  const scopeFilter = csv(sp, "scope");
  const readFilter = csv(sp, "read");
  const q = sp.q?.trim() ?? "";

  // Build base where clause
  const isCreatedScope = scopeFilter.includes("created") && !scopeFilter.includes("received");
  const receivedOnly = scopeFilter.includes("received") && !scopeFilter.includes("created");
  const baseWhere = isCreatedScope
    ? { createdById: session.userId, deletedAt: null }
    : receivedOnly || !isStaff(session.role)
      ? { targetId: session.userId, deletedAt: null }
      : { deletedAt: null };

  const [rawReminders, users, unreadCount] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    prisma.reminder.findMany({
      where: { ...baseWhere, OR: [{ type: { not: 'RECEIVABLE_WEEKLY' } }, { targetId: session.userId }] } as any,
      // Message chronology is based on when it was created, not its scheduled reminder date or read state.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { target: true, createdBy: true },
    }),
    canEdit
      ? prisma.user.findMany({ where: { status: "APPROVED" }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    prisma.reminder.count({ where: { targetId: session.userId, isRead: false, deletedAt: null } as any }),
  ]);

  const allReminders = await Promise.all(rawReminders.map(async r => {
    if (!r.content?.includes('[[href:')) return r;
    const original = (r.content ?? '').replace(/\[\[summary:[\s\S]*?\]\]/g,'').trim();
    if(r.targetId !== session.userId || r.type === 'RECEIVABLE_WEEKLY') return {...r,content:original};
    const summary = await businessNotificationText(prisma,r);
    return {...r,content:r.type==='RECEIVABLE_WEEKLY'?original:`${summary}\n\n${original}`};
  }));
  const reminders = allReminders.filter((r) => {
    if (typeFilter.length && !typeFilter.includes(r.type)) return false;
    if (readFilter.length) {
      const wantUnread = readFilter.includes("unread");
      const wantRead = readFilter.includes("read");
      if (wantUnread && !wantRead && r.isRead) return false;
      if (wantRead && !wantUnread && !r.isRead) return false;
    }
    if (q) {
      const ql = q.toLowerCase();
      if (!r.title.toLowerCase().includes(ql) && !(r.content?.toLowerCase().includes(ql))) return false;
    }
    return true;
  });

  const userOptions = users.map((u) => ({ id: u.id, name: u.name }));
  const typeOptions = Object.entries(REMINDER_TYPE_LABELS).map(([value, label]) => ({ value, label }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="提醒管理"
        description="设置关键节点提醒，到期通知相关人员"
        actions={
          <>
            {canEdit && unreadCount > 0 && <MarkAllReadButton count={unreadCount} />}
            {canEdit && <ReminderFormModal users={userOptions} canDelete={false} />}
          </>
        }
      />

      <FilterBar>
        <SearchFilter placeholder="搜索提醒标题 / 内容" />
        <MultiSelectFilter
          paramKey="scope"
          placeholder="发给我的"
          options={[
            { value: "received", label: "发给我的" },
            { value: "created", label: "我创建的" },
          ]}
        />
        <MultiSelectFilter paramKey="type" placeholder="全部类型" options={typeOptions} />
        <MultiSelectFilter
          paramKey="read"
          placeholder="全部状态"
          options={[
            { value: "unread", label: "未读" },
            { value: "read", label: "已读" },
          ]}
        />
      </FilterBar>

      {unreadCount > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50/50 px-4 py-2.5 text-sm text-brand-700">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">
            {unreadCount}
          </span>
          条未读提醒
        </div>
      )}

      {reminders.length === 0 ? (
        <EmptyState title="暂无提醒" description="点击右上角新建提醒" />
      ) : (
        <div className="space-y-2">
          {reminders.map((r) => (
            <ReminderItem
              key={r.id}
              reminder={{
                id: r.id,
                title: r.title,
                content: r.content,
                remindDate: r.remindDate.toISOString(),
                type: r.type,
                targetId: r.targetId,
                isRead: r.isRead,
              }}
              targetName={r.target.name}
              creatorName={r.createdBy.name}
              canEdit={canEdit}
              canModify={canEdit}
              canManage={canManage}
              users={userOptions}
            />
          ))}
        </div>
      )}

      <p className="text-xs text-slate-400">
        共 {reminders.length} / {allReminders.length} 条提醒
      </p>
    </div>
  );
}
