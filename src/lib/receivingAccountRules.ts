import {accountCurrencies} from './accountCurrencies';
export {accountCurrencies} from './accountCurrencies';
import {companyAccountEntityKey,normalizePaymentCurrency,paymentCompanyKey} from './paymentAccountRules';
export function receivingAccountDisabledReasons(account:{status?:string;canReceive?:boolean;currency?:string;supportedCurrencies?:string|string[]|null;legalEntityKey?:string|null;legalEntity?:string|null},context:{currency?:string;currencies?:string[];legalEntityKey?:string|null}):string[]{
 const reasons:string[]=[];if(account.status!=='ACTIVE')reasons.push('账户已停用');if(!account.canReceive)reasons.push('未启用收款用途');
 const currencies=accountCurrencies(account);
 const requested=context.currencies?.length?[...new Set(context.currencies.map(normalizePaymentCurrency))]:context.currency&&context.currency!=='MIXED'?[normalizePaymentCurrency(context.currency)]:[];
 if(!currencies.length)reasons.push('未配置币种');
 else {const missing=requested.filter(c=>!currencies.includes(c));if(missing.length)reasons.push(`币种不匹配（不支持${missing.join('、')}）`);}
 if(context.currency==='MIXED'&&!requested.length)reasons.push('混合币种未提供完整明细币种');
 const entity=companyAccountEntityKey(account),wanted=paymentCompanyKey(context.legalEntityKey);if(!entity)reasons.push('未配置公司归属');if(context.legalEntityKey&&(!wanted||entity!==wanted))reasons.push('公司归属不匹配');return reasons;
}
