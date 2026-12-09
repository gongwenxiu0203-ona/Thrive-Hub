import {accountCurrencies} from './receivingAccountRules';
import type {Prisma} from '@prisma/client';
import {receivingCompanyAccounts} from './companyAccounts';
import {normalizeInvoiceBankKey} from './invoiceBankAccounts';
export async function validatedInvoiceReceivingNote(tx:Prisma.TransactionClient,note:string|null|undefined,contractId:string|null|undefined,currency:string){
 let meta:Record<string,unknown>={};try{if(note?.startsWith('INVOICE_META:'))meta=JSON.parse(note.slice('INVOICE_META:'.length));}catch{throw Error('开票收款账户信息格式无效');}
 const key=typeof meta.bankAccountKey==='string'?normalizeInvoiceBankKey(meta.bankAccountKey):'';
 const account=(await receivingCompanyAccounts(tx)).find(row=>row.key===key);
 if(!account)throw Error('请选择启用的可收款公司账户');
 if(!accountCurrencies(account).includes(currency==='RMB'?'CNY':currency))throw Error('收款账户币种与开票币种不一致');
 const contract=contractId?await tx.contract.findUnique({where:{id:contractId},select:{partyBCompany:true}}):null;
 if(!contract||account.legalEntityKey!==contract.partyBCompany)throw Error('收款账户所属公司与合同开票主体不一致');
 return 'INVOICE_META:'+JSON.stringify({...meta,bankAccountKey:account.key,bankSnapshot:account});
}
