import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import {randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
async function main(){
 const target=path.resolve(`backups/finance-am-workflow-20261112-01/withdraw-${randomUUID()}.db`);
 fs.copyFileSync(path.resolve('backups/finance-am-workflow-20261112-01/engine.db'),target,fs.constants.COPYFILE_EXCL);
 process.env.DATABASE_URL='file:'+target.replaceAll('\\','/');process.env.FEISHU_NOTIFY_ENABLED='false';
 let identity={userId:'',role:'USER'};
 const identities=new AsyncLocalStorage<typeof identity>();
 const loader=Module as unknown as {_load:(name:string,...args:unknown[])=>unknown};const original=loader._load;
 loader._load=function(name,...args){if(name==='next/cache')return {revalidatePath:()=>{}};if(name==='@/lib/session')return {requireSession:async()=>({...identities.getStore()??identity}),getSession:async()=>({...identities.getStore()??identity})};if(name==='@/lib/permissionGuard')return {requireFeaturePermission:async()=> 'MANAGE'};return original.call(this,name,...args);};
 const {prisma:db}=await import('../src/lib/prisma');
 try{
  const a=await import('../src/actions/financeUnified');const e=await import('../src/actions/financeResubmit');const tag=randomUUID();
  const owner=await db.user.create({data:{name:'Fixture owner',email:`withdraw-${tag}@example.invalid`,passwordHash:'test'}});
  const reviewer=await db.user.create({data:{name:'Fixture reviewer',email:`review-${tag}@example.invalid`,passwordHash:'test'}});
  const customer=await db.customer.create({data:{brandName:`Fixture ${tag}`}});
  const binding=await db.feishuBinding.create({data:{userId:reviewer.id,appId:'fixture',tenantKey:tag,openId:tag,displayName:'Fixture'}});
  const payer=await db.financeAccountProfile.create({data:{profileNo:`W-${tag}`,name:'Fixture',accountType:'COMPANY_BANK',legalEntity:'Fixture',accountName:'Fixture',accountNumber:'TEST',currency:'USD',createdById:owner.id}});
  const inputs=[
   ['BILLING_REQUEST',{customerId:customer.id,documentType:'INVOICE',items:[{description:'Service',feeType:'MONTHLY_FEE',currency:'USD',periodType:'MONTH',periodLabel:'2026-11',quantity:1,unitPrice:10}]},a.submitManualBillingRequest,e.resubmitManualBillingRequest],
   ['PAYMENT_REQUEST',{supplierName:'Fixture supplier',supplierType:'SUPPLIER',accountName:'Fixture',accountNumber:'',payerAccountProfileId:payer.id,reason:'Fixture reason',currency:'USD',amount:10},a.createSupplierAndPaymentRequest,e.resubmitSupplierPaymentRequest],
   ['EXPENSE_CLAIM',{reimbursementEntity:'Fixture',currency:'USD',accountName:'Fixture',accountNumber:'TEST',items:[{description:'Fixture',expenseType:'OTHER',expenseDate:'2026-11-30',amount:10}]},a.createExpenseClaim,e.resubmitEmployeeExpenseClaim],
  ] as const;
  for(const [kind,input,create,resubmit] of inputs){
   await db.financeApprovalPolicy.upsert({where:{entityType:kind},create:{entityType:kind,reviewRequired:true,defaultReviewerId:reviewer.id,updatedById:reviewer.id},update:{reviewRequired:true,defaultReviewerId:reviewer.id,defaultProcessorId:null}});
   identity={userId:owner.id,role:'USER'};
   const created=await (create as Function)(input);assert.equal(created.ok,true,JSON.stringify(created));const id=created.id??created.request?.id;
   const record=async()=>kind==='BILLING_REQUEST'?db.billingRequest.findUniqueOrThrow({where:{id}}):kind==='PAYMENT_REQUEST'?db.paymentRequest.findUniqueOrThrow({where:{id}}):db.expenseClaim.findUniqueOrThrow({where:{id}});
   const before=await record();const number='claimNo'in before?before.claimNo:before.requestNo;
   const reminder=await db.reminder.create({data:{title:'Fixture review',content:id,remindDate:new Date(),type:kind==='BILLING_REQUEST'?'BILLING_REVIEW':kind==='PAYMENT_REQUEST'?'PAYMENT_REVIEW':'EXPENSE_REVIEW',targetId:reviewer.id,createdById:owner.id}});
   const delivery=await db.feishuNotificationDelivery.create({data:{bindingId:binding.id,reminderId:reminder.id,status:'PROCESSING',leaseToken:'fixture',leaseUntil:new Date(Date.now()+60000)}});
   identity={userId:reviewer.id,role:'USER'};assert.equal((await e.withdrawFinanceRequest(kind,id)).ok,false);
   identity={userId:owner.id,role:'USER'};const withdrawn=await e.withdrawFinanceRequest(kind,id);assert.equal(withdrawn.ok,true,JSON.stringify(withdrawn));assert.equal((await record()).status,'WITHDRAWN');
   assert.ok((await db.reminder.findUniqueOrThrow({where:{id:reminder.id}})).deletedAt,'Old review reminder is removed');
   const cancelled=await db.feishuNotificationDelivery.findUniqueOrThrow({where:{id:delivery.id}});assert.equal(cancelled.status,'CANCELLED');assert.equal(cancelled.leaseToken,null);
   identity={userId:reviewer.id,role:'USER'};assert.equal((await a.decideFinanceRequest(kind,id,'APPROVE')).ok,false);
   identity={userId:owner.id,role:'USER'};const dto=await e.getFinanceRequestEditData(kind,id);if(!dto.ok)throw Error(dto.error);
   const result=await (resubmit as Function)(id,dto.data.input);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.id,id);
   const after=await record();assert.equal('claimNo'in after?after.claimNo:after.requestNo,number);
   const history=await db.financeRequestRevision.findMany({where:{entityType:kind,entityId:id}});assert.ok(history.some(r=>r.snapshot.includes('WITHDRAWN')));
   identity={userId:reviewer.id,role:'USER'};assert.equal((await a.decideFinanceRequest(kind,id,'APPROVE')).ok,true);
   identity={userId:owner.id,role:'USER'};assert.equal((await e.withdrawFinanceRequest(kind,id)).ok,false);
   const concurrent=await (create as Function)(input);assert.equal(concurrent.ok,true);const concurrentId=concurrent.id??concurrent.request?.id;
   const race=await Promise.all([identities.run({userId:owner.id,role:'USER'},()=>e.withdrawFinanceRequest(kind,concurrentId)),identities.run({userId:reviewer.id,role:'USER'},()=>a.decideFinanceRequest(kind,concurrentId,'APPROVE'))]);
   assert.equal(race.filter(r=>r.ok).length,1,JSON.stringify(race));
   await db.financeApprovalPolicy.update({where:{entityType:kind},data:{reviewRequired:false}});
   const exempt=await (create as Function)(input);assert.equal(exempt.ok,true);assert.equal((await e.withdrawFinanceRequest(kind,exempt.id??exempt.request?.id)).ok,false,'Exempt requests cannot withdraw');
   console.log(`PASS ${kind}: withdraw, owner guard, stale approval, same ID/number resubmit, history and approved lock`);
  }
  identity={userId:owner.id,role:'USER'};await db.financeApprovalPolicy.update({where:{entityType:'BILLING_REQUEST'},data:{reviewRequired:true}});
  const created=await (a.submitManualBillingRequest as Function)(inputs[0][1]);const id=created.id??created.request?.id;
  const contract=await db.contract.create({data:{contractNo:`RECON-${tag}`,customerId:customer.id,type:'BRAND',createdById:owner.id}});
  const reconciliation=await db.customerReconciliation.create({data:{customerId:customer.id,contractId:contract.id,createdById:owner.id,periodStart:new Date('2026-11-01'),periodEnd:new Date('2026-11-30'),status:'CONFIRMED'}});
  await db.billingRequest.update({where:{id},data:{sourceType:'RECONCILIATION',lines:{create:{reconciliationId:reconciliation.id,requestedAmount:10,feeType:'FIXED_FEE',currency:'USD'}}}});
  const before=await db.billingRequest.findUniqueOrThrow({where:{id},include:{lines:true}});
  assert.equal((await e.withdrawFinanceRequest('BILLING_REQUEST',id)).ok,true);
  const result=await e.resubmitReconciliationBillingRequest(id,{note:'Updated only note'});assert.equal(result.ok,true,JSON.stringify(result));
  const after=await db.billingRequest.findUniqueOrThrow({where:{id},include:{lines:true}});assert.equal(after.requestNo,before.requestNo);assert.equal(after.requestedAmount,before.requestedAmount);assert.deepEqual(after.lines,before.lines);
  console.log('PASS reconciliation same-ID resubmit keeps source lines/amount; cancelled Feishu queues and soft-deleted reminders');
 }finally{await db.$disconnect();loader._load=original;}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
