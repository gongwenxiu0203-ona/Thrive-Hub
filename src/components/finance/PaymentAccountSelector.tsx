"use client";

import React, { useEffect } from "react";
import { paymentAccountDisabledReasons, paymentCompanyKey } from "@/lib/paymentAccountRules";

export type PaymentAccountChoice = { id:string; label:string; currency?:string; supportedCurrencies?:string[]; legalEntityKey?:string|null; status?:string; canPay?:boolean; bankName?:string; accountNumber?:string; subtitle?:string; legalEntity?:string; accountName?:string; swiftCode?:string; sortCode?:string; routingNumber?:string; iban?:string; bic?:string; beneficiary?:string; bankAddress?:string };
export type AccountDetail = {label:string;value:string};
export const BANK_ACCOUNT_FIELD_LABELS={swiftCode:'SWIFT Code',sortCode:'排序代码 Sort code',routingNumber:'路由 ABA',iban:'IBAN',bic:'BIC',beneficiary:'受益人姓名 BENEFICIARY',bankAddress:'银行地址'};

export function paymentEntityKey(value?:string|null){return paymentCompanyKey(value);}
export function paymentAccountReasons(account:PaymentAccountChoice,currency:string,entity?:string|null){return paymentAccountDisabledReasons(account,{currency,payerEntity:entity??undefined});}
export function PaymentAccountSelector({accounts,currency,entity,value,onChange,emptyLabel='请选择付款账户',disabled=false,emptyAccountId}:{emptyAccountId?:string;accounts:PaymentAccountChoice[];currency:string;entity?:string|null;value:string;onChange:(value:string)=>void;emptyLabel?:string;disabled?:boolean}){
  useEffect(()=>{if(!value)return;const selected=accounts.find(a=>a.id===value);if(!selected||paymentAccountReasons(selected,currency,entity).length)onChange("");},[accounts,currency,entity,value,onChange]);
  const selected=accounts.find(account=>account.id===(value||emptyAccountId)); const inheritedReasons=!value&&emptyAccountId?selected?paymentAccountReasons(selected,currency,entity):["原关联账户已不存在，请重新选择"]:[];
  return <><select className="input" value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}><option value="">{emptyLabel}{inheritedReasons.length?`（当前目录不可用：${inheritedReasons.join("；")}）`:""}</option>{accounts.map(account=>{const reasons=paymentAccountReasons(account,currency,entity);return <option key={account.id} value={account.id} disabled={reasons.length>0}>{[account.label,account.bankName,account.supportedCurrencies?.join("/")||account.currency,account.accountNumber?`尾号${account.accountNumber.slice(-4)}`:''].filter(Boolean).join(' · ')}{reasons.length?`（${reasons.join('；')}）`:''}</option>;})}</select>{selected&&<PaymentAccountDetails title={value?"本次所选账户（当前目录资料）":"沿用账户（当前目录校验资料，非历史快照）"} details={[{label:"户名",value:selected.accountName||"未配置"},{label:"Bank Name",value:selected.bankName||"未配置"},{label:"银行账号",value:selected.accountNumber||"未配置"},{label:"支持货币",value:selected.supportedCurrencies?.join("、")||selected.currency||"未配置"},{label:"公司主体",value:selected.legalEntity||selected.subtitle||"未配置"},...(["swiftCode","sortCode","routingNumber","iban","bic","beneficiary","bankAddress"] as const).map(key=>({label:BANK_ACCOUNT_FIELD_LABELS[key],value:selected[key]||"未配置"}))]}/>}</>;
}

export function PaymentAccountDetails({title,details}:{title:string;details?:AccountDetail[]}){
  return <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"><p className="mb-2 font-medium">{title}</p>{details?.length?<dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{details.map((detail,index)=><div key={`${detail.label}-${index}`}><dt className="text-xs text-slate-500">{detail.label}</dt><dd className="break-all">{detail.value||'未记录'}</dd></div>)}</dl>:<p className="text-slate-600">历史未保存完整账户资料，无法还原；请核对原回单后选择实际付款账户。</p>}</div>;
}
