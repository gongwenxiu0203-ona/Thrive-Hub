"use client";

import React, { useEffect } from "react";
import { paymentAccountDisabledReasons, paymentCompanyKey } from "@/lib/paymentAccountRules";

export type PaymentAccountChoice = { id:string; label:string; currency?:string; legalEntityKey?:string|null; status?:string; canPay?:boolean; bankName?:string; accountNumber?:string; subtitle?:string; legalEntity?:string };
export type AccountDetail = {label:string;value:string};

export function paymentEntityKey(value?:string|null){return paymentCompanyKey(value);}
export function paymentAccountReasons(account:PaymentAccountChoice,currency:string,entity?:string|null){return paymentAccountDisabledReasons(account,{currency,payerEntity:entity??undefined});}
export function PaymentAccountSelector({accounts,currency,entity,value,onChange,emptyLabel='请选择付款账户',disabled=false}:{accounts:PaymentAccountChoice[];currency:string;entity?:string|null;value:string;onChange:(value:string)=>void;emptyLabel?:string;disabled?:boolean}){
  useEffect(()=>{if(!value)return;const selected=accounts.find(a=>a.id===value);if(!selected||paymentAccountReasons(selected,currency,entity).length)onChange("");},[accounts,currency,entity,value,onChange]);
  return <select className="input" value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}><option value="">{emptyLabel}</option>{accounts.map(account=>{const reasons=paymentAccountReasons(account,currency,entity);return <option key={account.id} value={account.id} disabled={reasons.length>0}>{[account.label,account.bankName,account.currency,account.accountNumber?`尾号${account.accountNumber.slice(-4)}`:''].filter(Boolean).join(' · ')}{reasons.length?`（${reasons.join('；')}）`:''}</option>;})}</select>;
}

export function PaymentAccountDetails({title,details}:{title:string;details?:AccountDetail[]}){
  return <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><p className="mb-2 font-medium">{title}</p>{details?.length?<dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{details.map((detail,index)=><div key={`${detail.label}-${index}`}><dt className="text-xs text-slate-500">{detail.label}</dt><dd className="break-all">{detail.value||'未记录'}</dd></div>)}</dl>:<p className="text-slate-600">历史未保存完整账户资料，无法还原；请核对原回单后选择实际付款账户。</p>}</div>;
}
