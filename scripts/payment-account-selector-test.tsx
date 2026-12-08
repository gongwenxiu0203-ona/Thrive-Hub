import React from 'react';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {PaymentAccountSelector,PaymentAccountDetails} from '../src/components/finance/PaymentAccountSelector';
const accounts=[
 {id:'usable',label:'可用账户',status:'ACTIVE',canPay:true,currency:'USD',legalEntityKey:'THRAIVE'},
 {id:'receive-only',label:'仅收款',status:'ACTIVE',canPay:false,currency:'USD',legalEntityKey:'THRAIVE'},
 {id:'eur',label:'欧元账户',status:'ACTIVE',canPay:true,currency:'EUR',legalEntityKey:'THRAIVE'},
 {id:'other-company',label:'其他主体',status:'ACTIVE',canPay:true,currency:'USD',legalEntityKey:'LINGYUE'},
 {id:'inactive',label:'停用账户',status:'INACTIVE',canPay:false,currency:'USD',legalEntityKey:'THRAIVE'},
];
const html=renderToStaticMarkup(<PaymentAccountSelector accounts={accounts} currency="USD" entity="THRAIVE_HK" value="usable" onChange={()=>{}}/>);
assert.equal((html.match(/<option /g)||[]).length,accounts.length+1,'All accounts remain visible including incompatible accounts');
assert.equal((html.match(/disabled=""/g)||[]).length,4);
for(const reason of ['未启用付款用途','币种不匹配','账户所属公司与付款主体不一致','账户已停用'])assert.ok(html.includes(reason));
assert.ok(!/<option[^>]*value="usable"[^>]*disabled/.test(html));
const detail=renderToStaticMarkup(<PaymentAccountDetails title="原付款账户" details={[{label:'户名',value:'Fixture company'},{label:'账号',value:'FIXTURE-001'},{label:'资料来源',value:'原申请账户快照'}]}/>);
assert.ok(detail.includes('FIXTURE-001')&&detail.includes('原申请账户快照'));
console.log('PASS all payer options visible, incompatible options disabled with explicit reasons, original details rendered. No data changes.');
