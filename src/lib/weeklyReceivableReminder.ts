import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';
import { SHALLOW_FINANCE_EMAIL } from './financeApproval';
import { notificationSummaryMarker } from './businessNotificationSummary';

export async function runWeeklyReceivableReminders(options:{testRecipientId?:string;actorId?:string;now?:Date}={}) {
 const now=options.now??new Date();const local=new Date(now.getTime()+8*3600000);
 const day=local.toISOString().slice(0,10);const time=local.toISOString().slice(11,16);
 const setting=await prisma.weeklyReceivableSetting.findUnique({where:{id:'default'}});
 if(!options.testRecipientId&&((setting&&!setting.enabled)||local.getUTCDay()!==5||time<(setting?.scheduleTime??'09:00')))return {created:0,skipped:true,ambiguous:0};
 let managerIds:string[]=[];try{const value:unknown=JSON.parse(setting?.managerIds??'[]');if(Array.isArray(value))managerIds=value.filter((id):id is string=>typeof id==='string');}catch{}
 const users=await prisma.user.findMany({where:{status:'APPROVED',role:{in:['ADMIN','USER']}},select:{id:true,email:true}});
 const enabled=new Set(users.map(u=>u.id));const managers=new Set([...managerIds.filter(id=>enabled.has(id)),...users.filter(u=>u.email.toLowerCase()===SHALLOW_FINANCE_EMAIL).map(u=>u.id)]);
 const rows=await prisma.accountsReceivable.findMany({where:{status:{in:['NOT_DUE','PARTIAL','OVERDUE']},invoices:{some:{status:'ISSUED',deletedAt:null}}},include:{customer:{select:{brandName:true}},invoices:{where:{status:'ISSUED',deletedAt:null},select:{billingRequest:{select:{applicantId:true}}}}}});
 const eligible=rows.filter(r=>r.invoiceAmount-r.receivedAmount>0.005);
 let ambiguous=0;const owners=new Map<string,string>();
 for(const row of eligible){const ids=new Set(row.invoices.map(i=>i.billingRequest?.applicantId));if(ids.size===1&&!ids.has(undefined)){const id=[...ids][0]!;if(enabled.has(id))owners.set(row.id,id);}else ambiguous++;}
 const recipients=options.testRecipientId?[options.testRecipientId]:[...new Set([...managers,...owners.values()])];
 let created=0;
 for(const recipientId of recipients){
  if(!enabled.has(recipientId))continue;
  const full=managers.has(recipientId);const selected=eligible.filter(row=>full||owners.get(row.id)===recipientId);
  if(!selected.length&&!options.testRecipientId)continue;
  const groups=new Map<string,{customerId:string|null;customer:string;currency:string;count:number;balance:number}>();
  for(const row of selected){const key=JSON.stringify([row.customerId,row.currency]);const old=groups.get(key)??{customerId:row.customerId,customer:row.customer?.brandName??'未关联客户',currency:row.currency,count:0,balance:0};old.count++;old.balance+=Math.round((row.invoiceAmount-row.receivedAmount)*100);groups.set(key,old);}
  const lines=[...groups.values()].sort((a,b)=>a.customer.localeCompare(b.customer)||a.currency.localeCompare(b.currency)).map(g=>`${g.customer}：${g.count}条，剩余应收 ${g.currency} ${(g.balance/100).toFixed(2)}`);
  const scope=full?'all':'mine';const link=`/finance/workbench?arStatus=open&arScope=${scope}`;
  const links=[...groups.values()].filter(g=>g.customerId).map(g=>`${g.customer} ${g.currency} 明细：[[href:/finance/workbench?arStatus=open&arScope=${scope}&arCustomer=${encodeURIComponent(g.customerId!)}#receivables]]`);
  const action='跟进客户付款；已到账请登记并核销收款。';
  const summary={subject:'应收账款跟进',time:`${day} ${time}（北京时间）`,amount:'按客户及币种分别汇总',action,lines:lines.length?lines:['当前无未核销应收。']};
  const content=[`截至：${summary.time}`,`范围：${full?'全量应收':'本人关联应收'}`,...summary.lines,`待办：${action}`,`[[href:${link}#receivables]]`,...links,notificationSummaryMarker(summary)].join('\n');
  const weekKey=options.testRecipientId?`TEST:${randomUUID()}`:day;
  // Ordinary repeated cron scans should not produce constraint-error logs.
  // The unique index inside the transaction still protects concurrent scans.
  if(await prisma.weeklyReceivableRun.findUnique({where:{weekKey_recipientId:{weekKey,recipientId}},select:{id:true}}))continue;
  try{await prisma.$transaction(async tx=>{await tx.weeklyReceivableRun.create({data:{weekKey,recipientId,scope,snapshot:JSON.stringify(summary)}});const reminder=await tx.reminder.create({data:{title:`${options.testRecipientId?'【测试】':''}应收账款周五跟进提醒`,content,remindDate:now,type:'RECEIVABLE_WEEKLY',targetId:recipientId,createdById:options.actorId??recipientId}});await tx.weeklyReceivableRun.update({where:{weekKey_recipientId:{weekKey,recipientId}},data:{reminderId:reminder.id}});});created++;}catch(error){if((error as {code?:string}).code!=='P2002')throw error;}
 }
 return {created,skipped:false,ambiguous};
}
