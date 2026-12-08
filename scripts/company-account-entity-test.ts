import assert from 'node:assert/strict';
import {companyAccountEntityKey} from '../src/lib/companyAccounts';
assert.equal(companyAccountEntityKey({legalEntity:'HONG KONG THRAIVE DIGITAL MARKETING TECHNOLOGY CO LIMITED',legalEntityKey:null}),'THRAIVE');
assert.equal(companyAccountEntityKey({legalEntity:'佛山市灵跃出海品牌策划有限公司',legalEntityKey:null}),'LINGYUE');
assert.equal(companyAccountEntityKey({legalEntity:'THRAIVE_HK'}),'THRAIVE');
assert.equal(companyAccountEntityKey({legalEntity:'unrelated company mentioning THRAIVE'}),null);
assert.equal(companyAccountEntityKey({legalEntity:'unknown',legalEntityKey:'THRAIVE'}),'THRAIVE');
console.log('PASS exact legacy company identity mapping; no substring cross-company matching');
