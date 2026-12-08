import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { INVOICE_BANK_ACCOUNTS, normalizeInvoiceBankKey, type InvoiceBankAccount } from './invoiceBankAccounts';

import {companyAccountEntityKey} from './paymentAccountRules';
export {companyAccountEntityKey} from './paymentAccountRules';

export async function receivingCompanyAccounts(db: Pick<Prisma.TransactionClient,'financeAccountProfile'> = prisma): Promise<InvoiceBankAccount[]> {
 const rows=(await db.financeAccountProfile.findMany({where:{accountType:{in:['COMPANY_BANK','COMPANY_PAYER']},canReceive:true,status:'ACTIVE'},orderBy:[{isDefault:'desc'},{name:'asc'}]})).map(row=>({...row,legalEntityKey:companyAccountEntityKey(row)}));
 return rows.map(row=>({key:row.payerAccountKey&&INVOICE_BANK_ACCOUNTS[normalizeInvoiceBankKey(row.payerAccountKey)]?.accountNo===row.accountNumber&&row.currency===(normalizeInvoiceBankKey(row.payerAccountKey)==='LINGYUE_BANK'?'CNY':'USD')?normalizeInvoiceBankKey(row.payerAccountKey):row.id,label:`${row.name}（${row.currency}）`,beneficiary:row.accountName,bankName:row.bankName||'',bankAddress:row.bankAddress||undefined,swiftCode:row.swiftCode||undefined,accountNo:row.accountNumber,currency:row.currency,legalEntityKey:row.legalEntityKey}));
}

/** Add missing legacy receiving accounts without rewriting existing account details. */
export async function ensureLegacyReceivingAccounts(db: Prisma.TransactionClient, actorId:string) {
 for(const bank of Object.values(INVOICE_BANK_ACCOUNTS)){
  const candidates=await db.financeAccountProfile.findMany({where:{accountType:{in:['COMPANY_BANK','COMPANY_PAYER']},accountNumber:bank.accountNo,currency:bank.key==='LINGYUE_BANK'?'CNY':'USD'}});
  const existing=candidates.find(row=>companyAccountEntityKey(row)===(bank.key==='LINGYUE_BANK'?'LINGYUE':'THRAIVE'));
  if(existing){if(!existing.canReceive)await db.financeAccountProfile.update({where:{id:existing.id},data:{canReceive:true,payerAccountKey:existing.payerAccountKey||bank.key}});continue;}
  await db.financeAccountProfile.create({data:{id:`legacy-receiving-${bank.key}`,profileNo:`LEGACY-${bank.key}`,name:bank.label,accountType:'COMPANY_BANK',legalEntity:bank.beneficiary,legalEntityKey:bank.key==='LINGYUE_BANK'?'LINGYUE':'THRAIVE',accountName:bank.beneficiary,accountNumber:bank.accountNo,bankName:bank.bankName,bankAddress:bank.bankAddress,swiftCode:bank.swiftCode,currency:bank.key==='LINGYUE_BANK'?'CNY':'USD',payerAccountKey:bank.key,canReceive:true,canPay:false,createdById:actorId}});
 }
}
