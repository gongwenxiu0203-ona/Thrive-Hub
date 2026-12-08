import type {Prisma} from '@prisma/client';
import {normalizeFinanceUrls} from './financeApproval';

/** Keep historical download authorization while removing a proof's current role. */
export async function archivePaymentProofs(tx:Prisma.TransactionClient,entityId:string,raw:string,actorId:string,attachmentType:'SUPERSEDED_PAYMENT_PROOF'|'VOIDED_PAYMENT_PROOF'|'REFUNDED_PAYMENT_PROOF',retained:string[]=[]){
 let parsed:unknown;try{parsed=JSON.parse(raw||'[]');}catch{parsed=[];}
 const urls=normalizeFinanceUrls(Array.isArray(parsed)?parsed:[]).filter(url=>!retained.includes(url));
 for(const fileUrl of urls){
  const where={entityType:'PAYMENT_REQUEST',entityId,fileUrl};
  await tx.financeAttachment.updateMany({where:{...where,attachmentType:{in:['PAYMENT_PROOF','PAYMENT_EXCEPTION_PROOF']}},data:{attachmentType}});
  if(!await tx.financeAttachment.findFirst({where:{...where,attachmentType}}))await tx.financeAttachment.create({data:{...where,attachmentType,uploadedById:actorId}});
 }
 return urls;
}
