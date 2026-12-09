import {accountCurrencies} from './accountCurrencies';
import {PARTY_B_COMPANIES,type PartyBCompanyKey} from './partyB';
const normalized=(s:string)=>s.trim().toLowerCase().replace(/[\s.,，。()（）_\-]/g,'');
export function normalizePaymentCurrency(value:string|undefined|null){const c=(value||'').trim().toUpperCase();return c==='RMB'?'CNY':c;}
export function paymentCompanyKey(value:string|null|undefined):PartyBCompanyKey|null{
 if(!value?.trim())return null;const key=normalized(value);
 for(const c of Object.values(PARTY_B_COMPANIES)){const aliases=[c.key,c.name,c.label,...(c.key==='THRAIVE'?['THRAIVE_HK','Thraive 势来']:['FOSHAN_LINGYUE','佛山灵跃'])];if(aliases.some(a=>normalized(a)===key))return c.key;}return null;
}
export function companyAccountEntityKey(row:{legalEntityKey?:string|null;legalEntity?:string|null}):PartyBCompanyKey|null{return paymentCompanyKey(row.legalEntityKey)||paymentCompanyKey(row.legalEntity);}
export type PaymentAccountEligibility={supportedCurrencies?:string|string[]|null;legalEntity?:string|null;legalEntityKey?:string|null;subtitle?:string;status?:string;canPay?:boolean;currency?:string;accountType?:string};
export function paymentAccountDisabledReasons(account:PaymentAccountEligibility,context:{currency?:string;payerEntity?:string|null;payerEntityKey?:string|null}):string[]{
 const reasons:string[]=[];
 if(account.status!=='ACTIVE')reasons.push('账户已停用');
 if(account.canPay!==true)reasons.push('未启用付款用途');
 if(account.accountType&&!['COMPANY_BANK','COMPANY_PAYER'].includes(account.accountType))reasons.push('不是公司账户');
 const curr=normalizePaymentCurrency(context.currency);if(!accountCurrencies(account).length)reasons.push('账户未配置币种');else if(curr&&!accountCurrencies(account).includes(curr))reasons.push(`币种不匹配（账户${normalizePaymentCurrency(account.currency)}，本单${curr}）`);
 const key=companyAccountEntityKey(account);if(!key)reasons.push('账户未配置公司归属');
 const requested=paymentCompanyKey(context.payerEntityKey)||paymentCompanyKey(context.payerEntity);
 if((context.payerEntityKey||context.payerEntity)&&!requested)reasons.push('付款单主体未识别，请核对公司归属');
 else if(requested&&key&&requested!==key)reasons.push('账户所属公司与付款主体不一致');
 return reasons;
}
export function assertPaymentAccountEligible(account:PaymentAccountEligibility|null,context:{currency?:string;payerEntity?:string|null;payerEntityKey?:string|null}){if(!account)throw Error('付款账户不存在，请重新选择');const reasons=paymentAccountDisabledReasons(account,context);if(reasons.length)throw Error(reasons.join('；'));}
