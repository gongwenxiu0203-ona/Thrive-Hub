const normalizePaymentCurrency=(v:string)=>v.trim().toUpperCase()==='RMB'?'CNY':v.trim().toUpperCase();
export const COMMON_ACCOUNT_CURRENCIES: string[]=['CNY','USD','HKD','EUR','GBP','JPY','CAD','AUD','NZD','SGD','CHF','AED','INR','KRW','THB','MYR','PHP','IDR','TWD','VND','BRL','MXN','ZAR','SEK','NOK','DKK','PLN','CZK','HUF','TRY','SAR','ILS'];
export function accountCurrencies(row:{supportedCurrencies?:string|string[]|null;currency?:string|null}):string[]{
 let list:unknown=row.supportedCurrencies;try{if(typeof list==='string')list=JSON.parse(list);}catch{list=[];}
 if(Array.isArray(list)&&list.length)return [...new Set(list.filter((v):v is string=>typeof v==='string').map(normalizePaymentCurrency).filter(Boolean))];
 return row.currency?[normalizePaymentCurrency(row.currency)]:[];
}
