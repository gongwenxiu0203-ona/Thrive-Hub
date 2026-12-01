import type { PrismaClient } from '@prisma/client';
import { DEFAULT_ROLE_PERMISSIONS } from './featurePermissions';
export const MANUAL_REMINDER_TYPES=['FOLLOWUP','MEETING','DELIVERY','STATUS_CHECK'];
export function isSystemReminder(type:string,content:string|null){return !MANUAL_REMINDER_TYPES.includes(type)||/\[\[(?:href|summary):/i.test(content||'');}
export function assertManualReminder(type:string,content:string){if(isSystemReminder(type,content))throw new Error('系统业务提醒不可手动创建或编辑');}
async function canRead(db:PrismaClient,userId:string,feature:string,ownerId?:string,entityType?:string,entityId?:string){
 const user=await db.user.findUnique({where:{id:userId},select:{role:true,status:true}});
 if(!user||user.status!=='APPROVED')return false;
 if(ownerId===userId)return true;
 if(entityType&&entityId&&await db.financeApprovalStep.findFirst({where:{entityType,entityId,OR:[{assigneeId:userId},{operatorId:userId}]},select:{id:true}}))return true;
 if(!['ADMIN','USER','LYNQ_STAFF'].includes(user.role))return false;
 const override=await db.userPermissionOverride.findUnique({where:{userId_feature:{userId,feature}}});
 const role=await db.rolePermission.findUnique({where:{role_feature:{role:user.role,feature}}});
 return ['READ','EDIT','MANAGE'].includes(override?.level??role?.level??DEFAULT_ROLE_PERMISSIONS[user.role]?.[feature]??'NONE');
}
export type NotificationSummary={subject?:string;time?:string;amount?:string;action?:string;lines?:string[]};
const clean=(value:unknown)=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').slice(0,300):'';
export function notificationSummaryMarker(summary:NotificationSummary){return `[[summary:${JSON.stringify(summary)}]]`;}
export function readNotificationSummary(content:string|null):string|null{
  const raw=content?.match(/\[\[summary:([\s\S]*?)\]\]/)?.[1];if(!raw)return null;
  try{const p=JSON.parse(raw);return [p.subject?`客户/对象：${clean(p.subject)}`:'',p.time?`时间：${clean(p.time)}`:'',p.amount?`金额：${clean(p.amount)}`:'',...(Array.isArray(p.lines)?p.lines.map(clean):[]),p.action?`待办：${clean(p.action)}`:''].filter(Boolean).join('\n')||null;}catch{return null;}
}
/** Query only approved business fields; never copy arbitrary reminder text or bank snapshots. */
export async function businessNotificationText(db:PrismaClient,reminder:{title:string;content:string|null;createdAt:Date;type?:string;id?:string;targetId?:string}){
 const fallback=()=>`事项：${reminder.title}\n时间：${reminder.createdAt.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}\n待办：打开对应业务记录查看并处理`;
 if(!reminder.id||!reminder.targetId)return fallback();
 if(reminder.type==='RECEIVABLE_WEEKLY'){const run=await db.weeklyReceivableRun.findFirst({where:{reminderId:reminder.id,recipientId:reminder.targetId}});return run?readNotificationSummary(`[[summary:${run.snapshot}]]`)||fallback():fallback();}
 const targetId=reminder.targetId;
 const content=reminder.content||'';const id=content.match(/[?&](?:focusBillingRequest|focusPaymentRequest|focusExpenseClaim|focusRequest)=([^\]&\s]+)/)?.[1];
 const time=reminder.createdAt.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
 if(id){
  if(content.includes('focusBillingRequest=')){
   const r=await db.billingRequest.findUnique({where:{id},include:{customer:{select:{brandName:true}}}});
   if(r&&await canRead(db,targetId,'finance.billing_requests',r.applicantId,'BILLING_REQUEST',r.id))return `客户：${r.customer.brandName}\n时间：${time}\n金额：${r.currency} ${r.requestedAmount.toFixed(2)}\n事项：${reminder.title}\n待办：${r.status==='COMPLETED'?'查看并下载票据':r.status==='SUBMITTED'?'审核或跟进开票申请':'查看开票处理结果'}`;
  }else{
   const payment=await db.paymentRequest.findUnique({where:{id},include:{supplier:{select:{name:true}}}});
   if(payment&&await canRead(db,targetId,'finance.payments',payment.applicantId,'PAYMENT_REQUEST',payment.id))return `收款对象：${payment.supplier?.name||'付款申请'}\n时间：${time}\n金额：${payment.currency} ${payment.amount.toFixed(2)}\n事项：${reminder.title}\n待办：${payment.status==='PAID'?'查看付款凭证':'审核或处理付款申请'}`;
   const expense=await db.expenseClaim.findUnique({where:{id}});
   if(expense&&await canRead(db,targetId,'finance.expenses',expense.employeeId,'EXPENSE_CLAIM',expense.id)){const employee=await db.user.findUnique({where:{id:expense.employeeId},select:{name:true}});return `报销人：${employee?.name||expense.reimbursementEntity}\n时间：${time}\n金额：${expense.currency} ${expense.totalAmount.toFixed(2)}\n事项：${reminder.title}\n待办：${expense.status==='PAID'?'查看报销付款凭证':'审核或处理报销申请'}`;}
  }
 }
 const pathId=(part:string)=>content.match(new RegExp('/'+part+'/([^?\\]\\s/]+)'))?.[1];
 const contractId=pathId('contracts');if(contractId){const r=await db.contract.findUnique({where:{id:contractId},include:{customer:{select:{brandName:true}}}});if(r&&await canRead(db,targetId,'contracts.records'))return `客户：${r.customer?.brandName||r.partyA||'合同主体'}\n合同：${r.contractNo}\n时间：${time}\n事项：${reminder.title}\n待办：查看合同并完成当前审核、签署或跟进事项`;}
 const reconciliationId=pathId('finance/reconciliations');if(reconciliationId){const r=await db.customerReconciliation.findUnique({where:{id:reconciliationId},include:{customer:{select:{brandName:true}}}});if(r&&await canRead(db,targetId,'finance.customer_reconciliation'))return `客户：${r.customer.brandName}\n期间：${r.periodStart.toISOString().slice(0,10)} 至 ${r.periodEnd.toISOString().slice(0,10)}\n固定费：${r.fixedFeeCurrency} ${(r.finalFeeAmount??r.feeAmount).toFixed(2)}\n佣金：${r.commissionCurrency} ${(r.finalCommissionAmount??r.commissionAmount).toFixed(2)}\n事项：${reminder.title}\n待办：核对客户对账并确认或反馈`;}
 const channelId=pathId('finance/channel-reconciliations');if(channelId){const r=await db.channelReconciliation.findUnique({where:{id:channelId},include:{customer:{select:{brandName:true}}}});if(r&&await canRead(db,targetId,'finance.channel_reconciliation'))return `客户：${r.customer.brandName}\n时间：${time}\n固定费分账：${r.fixedFeeShareCurrency} ${r.fixedFeeShareAmount.toFixed(2)}\n佣金分账：${r.commissionShareCurrency} ${r.commissionShareAmount.toFixed(2)}\n事项：${reminder.title}\n待办：核对渠道对账或处理付款`;}
 const taskId=pathId('tasks');if(taskId){const r=await db.task.findUnique({where:{id:taskId},include:{customer:{select:{brandName:true}}}});if(r&&await canRead(db,targetId,'tasks.board'))return `客户：${r.customer?.brandName||'未关联客户'}\n任务：${r.title}\n时间：${r.dueDate?.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})||time}\n待办：查看并处理任务`;}
 return `事项：${reminder.title}\n时间：${time}\n待办：打开对应业务记录查看并处理`;
}
