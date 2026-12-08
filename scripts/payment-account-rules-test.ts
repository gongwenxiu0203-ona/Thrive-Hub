import assert from 'node:assert/strict';
import {companyAccountEntityKey,paymentAccountDisabledReasons,paymentCompanyKey} from '../src/lib/paymentAccountRules';
const base={status:'ACTIVE',canPay:true,currency:'USD',accountType:'COMPANY_BANK',legalEntity:'HONG KONG THRAIVE DIGITAL MARKETING TECHNOLOGY CO LIMITED'};
assert.equal(companyAccountEntityKey(base),'THRAIVE');
assert.equal(paymentCompanyKey('HONG KONG THRAIVE DIGITAL MARKETING TECHNOLOGY CO., LIMITED'),'THRAIVE');
assert.equal(paymentCompanyKey('THRAIVE（香港）'),'THRAIVE');assert.equal(paymentCompanyKey('FOSHAN_LINGYUE'),'LINGYUE');
assert.deepEqual(paymentAccountDisabledReasons(base,{currency:'usd',payerEntity:'THRAIVE_HK'}),[]);
assert.deepEqual(paymentAccountDisabledReasons({...base,currency:'RMB',legalEntity:'佛山灵跃'},{currency:'CNY',payerEntity:'佛山市灵跃出海品牌策划有限公司'}),[]);
const reasons=paymentAccountDisabledReasons({...base,status:'INACTIVE',canPay:false,currency:'EUR'},{currency:'USD',payerEntity:'FOSHAN_LINGYUE'});assert.equal(reasons.length,4);assert.ok(reasons.includes('账户已停用'));assert.ok(reasons.includes('未启用付款用途'));assert.ok(reasons.some(x=>x.includes('币种不匹配')));assert.ok(reasons.some(x=>x.includes('所属公司')));
for(const entity of ['HK','some THRAIVE customer','灵跃合作方','unknown']){assert.equal(paymentCompanyKey(entity),null);assert.ok(paymentAccountDisabledReasons({...base,legalEntity:entity},{currency:'USD',payerEntity:entity}).includes('账户未配置公司归属'));}
assert.ok(paymentAccountDisabledReasons(base,{currency:'USD',payerEntity:'unknown'}).some(x=>x.includes('付款单主体未识别')));
assert.ok(paymentAccountDisabledReasons({...base,legalEntity:'unknown',subtitle:'THRAIVE 香港'},{currency:'USD',payerEntity:'THRAIVE_HK'}).includes('账户未配置公司归属'));
console.log('PASS precise company aliases/punctuation, RMB currency normalization, accumulated disabled reasons, unknown and substring cross-company rejection. Pure rules only.');
