"use server";
import {assertPaymentAccountEligible} from '@/lib/paymentAccountRules';
import {prisma} from '@/lib/prisma';
import {requireSession} from '@/lib/session';
import {requireFeaturePermission} from '@/lib/permissionGuard';
import {normalizeFinanceUrls} from '@/lib/financeApproval';
import {captureFinanceRevision,recordFinanceEvent} from '@/lib/financeRequestHistory';
import {revalidatePath} from 'next/cache';
import {archivePaymentProofs} from '@/lib/paymentProofHistory';
export async function submitPaymentException(input:{paymentRequestId:string;type:'CORRECTION'|'FAILED'|'REFUND';amount?:number;reason:string;proofUrls:string[];actualPayerAccountId?:string;transactionNo?:string;paidAt?:string;version:number}){
 try{const s=await requireSession();const user=await prisma.user.findUnique({where:{id:s.userId}});if(!user||user.status!=='APPROVED'||!['ADMIN','USER'].includes(user.role))throw Error('仅启用内部用户可操作');
 await prisma.$transaction(async tx=>{const r=await tx.paymentRequest.findUniqueOrThrow({where:{id:input.paymentRequestId}});if(r.applicantId===s.userId)await requireFeaturePermission(s,'finance.payment_requests','EDIT');else await requireFeaturePermission(s,'finance.payments','MANAGE');
 const urls=normalizeFinanceUrls(input.proofUrls);if(r.status!=='PAID'||!input.reason.trim()||!urls.length||!['CORRECTION','FAILED','REFUND'].includes(input.type))throw Error('仅已付款记录可提交异常，原因和凭证必填');
 if(await tx.paymentException.count({where:{paymentRequestId:r.id,status:'PENDING'}}))throw Error('已有待处理异常');
 const amount=input.type==='CORRECTION'?0:Math.round((input.amount??0)*100)/100;if(!Number.isFinite(amount)||(input.type!=='CORRECTION'&&(amount<=0||amount>r.amount-r.returnedAmount)))throw Error('异常金额超出实际付款余额');
 const claimed=await tx.paymentRequest.updateMany({where:{id:r.id,version:input.version,status:'PAID'},data:{version:{increment:1}}});if(claimed.count!==1)throw Error('记录已变化，请刷新');
 await captureFinanceRevision(tx,'PAYMENT_REQUEST',r.id,s.userId);
 if(input.type==='CORRECTION'){
 await archivePaymentProofs(tx,r.id,r.paymentProofUrls,s.userId,'SUPERSEDED_PAYMENT_PROOF',urls);
 for(const fileUrl of normalizeFinanceUrls(JSON.parse(r.paymentProofUrls||'[]'))){if(!await tx.financeAttachment.findFirst({where:{entityType:'PAYMENT_REQUEST',entityId:r.id,fileUrl}}))await tx.financeAttachment.create({data:{entityType:'PAYMENT_REQUEST',entityId:r.id,attachmentType:'PAYMENT_PROOF',fileUrl,uploadedById:s.userId}});}
 const payer=input.actualPayerAccountId?await tx.financeAccountProfile.findFirst({where:{id:input.actualPayerAccountId}}):null;
 if(input.actualPayerAccountId)assertPaymentAccountEligible(payer,{currency:r.currency,payerEntity:r.payerEntity});
 if(input.paidAt&&!/^\d{4}-\d{2}-\d{2}$/.test(input.paidAt))throw Error('日期格式无效');
 await tx.paymentRequest.update({where:{id:r.id},data:{...(payer?{actualPayerSnapshot:JSON.stringify(payer)}:{}),...(input.transactionNo?{transactionNo:input.transactionNo.trim()}:{}),...(input.paidAt?{paidAt:new Date(input.paidAt+'T00:00:00Z')}:{}),paymentProofUrls:JSON.stringify(urls)}});
 }
 await tx.paymentException.create({data:{paymentRequestId:r.id,type:input.type,amount,reason:input.reason.trim(),proofUrls:JSON.stringify(urls),status:input.type==='CORRECTION'?'CONFIRMED':'PENDING',submittedById:s.userId,beforeSnapshot:JSON.stringify(r),revision:input.version}});
 await tx.financeAttachment.createMany({data:urls.map(fileUrl=>({entityType:'PAYMENT_REQUEST',entityId:r.id,attachmentType:'PAYMENT_EXCEPTION_PROOF',fileUrl,uploadedById:s.userId}))});
 await recordFinanceEvent(tx,'PAYMENT_REQUEST',r.id,s.userId,input.type==='CORRECTION'?'PAYMENT_CORRECTION':'PAYMENT_EXCEPTION_SUBMIT',input.reason);
 });revalidatePath('/finance/workbench');return {ok:true};}catch(e){return {ok:false,error:e instanceof Error?e.message:'操作失败'};}
}
export async function reviewPaymentException(input:{id:string;approve:boolean;comment?:string}){
 try{const s=await requireSession();await requireFeaturePermission(s,'finance.payments','MANAGE');const user=await prisma.user.findUnique({where:{id:s.userId}});if(!user||user.status!=='APPROVED'||!['ADMIN','USER'].includes(user.role))throw Error('仅启用财务用户可操作');
 await prisma.$transaction(async tx=>{const e=await tx.paymentException.findUniqueOrThrow({where:{id:input.id}});if(e.status!=='PENDING'||e.submittedById===s.userId)throw Error('不能重复确认或确认本人提交的资金异常');const r=await tx.paymentRequest.findUniqueOrThrow({where:{id:e.paymentRequestId}});
 if(input.approve){
 if(r.status!=='PAID'||e.amount<=0||e.amount>r.amount-r.returnedAmount)throw Error('付款余额已变化');
 const period=r.note?.match(/\[CHANNEL_PERIOD:([^\]]+)\]/)?.[1];if(period&&await tx.channelPayment.count({where:{channelPeriodId:period,status:'PAID'}}))throw Error('该申请关联渠道独立付款记录，须先由财务核对渠道付款并冲正，禁止自动恢复重复应付');
 await captureFinanceRevision(tx,'PAYMENT_REQUEST',r.id,s.userId);
 await archivePaymentProofs(tx,r.id,r.paymentProofUrls,s.userId,e.type==='FAILED'?'VOIDED_PAYMENT_PROOF':'REFUNDED_PAYMENT_PROOF');
 const changed=await tx.paymentRequest.updateMany({where:{id:r.id,version:r.version,status:'PAID'},data:{status:'APPROVED',paymentProofUrls:'[]',returnedAmount:{increment:e.amount},version:{increment:1}}});if(changed.count!==1)throw Error('付款已变化');
 await tx.financeApprovalStep.updateMany({where:{entityType:'PAYMENT_REQUEST',entityId:r.id,stepNo:2,status:'APPROVED'},data:{status:'PENDING',actedAt:null,operatorId:null,comment:'资金异常确认，待补付 '+e.amount+' '+r.currency}});
 }
 const changed=await tx.paymentException.updateMany({where:{id:e.id,status:'PENDING'},data:{status:input.approve?'CONFIRMED':'REJECTED',reviewedById:s.userId,reviewedAt:new Date()}});if(changed.count!==1)throw Error('异常已处理');
 await recordFinanceEvent(tx,'PAYMENT_REQUEST',r.id,s.userId,input.approve?'PAYMENT_EXCEPTION_CONFIRMED':'PAYMENT_EXCEPTION_REJECTED',input.comment);
 });revalidatePath('/finance/workbench');return {ok:true};}catch(e){return {ok:false,error:e instanceof Error?e.message:'操作失败'};}
}
