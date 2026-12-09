import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import Module from 'node:module';
import {randomUUID} from 'node:crypto';
import {accountCurrencies} from '../src/lib/accountCurrencies';
import {paymentAccountDisabledReasons} from '../src/lib/paymentAccountRules';
async function main(){
 assert.deepEqual(accountCurrencies({currency:'USD',supportedCurrencies:'["EUR","GBP"]'}),['EUR','GBP']);
 assert.deepEqual(accountCurrencies({currency:'USD',supportedCurrencies:'[]'}),['USD']);
 const file=path.resolve(`backups/company-details-${randomUUID()}.db`);require('./sqlite-backup-utils').createVerifiedSqliteBackup(path.resolve('prisma/dev.db'),file);process.env.DATABASE_URL='file:'+file.replaceAll('\\','/');
 const {prisma:db}=await import('../src/lib/prisma');
 try{
 const old=await db.invoice.findMany({select:{id:true,bankSnapshot:true}});
 const columns=await db.$queryRawUnsafe<Array<{name:string}>>('PRAGMA table_info("FinanceAccountProfile")');
 if(!columns.some(c=>c.name==='supportedCurrencies'))for(const sql of fs.readFileSync('prisma/migrations/20261208100000_company_account_currency_details/migration.sql','utf8').split(';').filter(x=>x.trim()))await db.$executeRawUnsafe(sql);
 const actor=await db.user.findFirstOrThrow({where:{role:'ADMIN'},select:{id:true}});
 const row=await db.financeAccountProfile.create({data:{profileNo:randomUUID(),name:'Fixture multi',accountType:'COMPANY_BANK',legalEntity:'THRAIVE',legalEntityKey:'THRAIVE',accountName:'Old name',beneficiary:'New beneficiary',bankName:'Fixture bank',accountNumber:'fixture',currency:'USD',supportedCurrencies:'["EUR","GBP"]',sortCode:'12-34-56',iban:'GB00TEST',bic:'TESTBIC',canReceive:true,canPay:true,createdById:actor.id}});
 const {companyAccountChoices}=await import('../src/lib/companyAccounts');const option=(await companyAccountChoices(db)).find(a=>a.key===row.id)!;
 assert.equal(option.beneficiary,'New beneficiary');assert.equal(option.sortCode,'12-34-56');assert.equal(option.iban,'GB00TEST');assert.equal(option.bic,'TESTBIC');assert.deepEqual(option.supportedCurrencies,['EUR','GBP']);
 assert.equal(paymentAccountDisabledReasons(row,{currency:'EUR',payerEntity:'THRAIVE'}).length,0);assert.ok(paymentAccountDisabledReasons(row,{currency:'USD',payerEntity:'THRAIVE'}).length);
 const loader=Module as unknown as {_load:(name:string,...args:unknown[])=>unknown};const originalLoad=loader._load;
 loader._load=function(name,...args){if(name==='@/lib/session')return {requireSession:async()=>({userId:actor.id,role:'ADMIN',status:'APPROVED'})};if(name==='@/lib/permissionGuard')return {requireFeaturePermission:async()=> 'MANAGE'};if(name==='next/cache')return {revalidatePath:()=>{}};if(name==='@/lib/prisma')return {prisma:db};return originalLoad.call(this,name,...args);};
 try{
 const {saveFinanceAccountProfile}=await import('../src/actions/financeUnified');
 const input={name:'Action fixture',accountType:'COMPANY_BANK',legalEntity:'THRAIVE',legalEntityKey:'THRAIVE',accountName:'Action holder',accountNumber:`action-${randomUUID()}`,currency:'USD',supportedCurrencies:['TWD','CZK','HUF','TRY','ILS'],sortCode:'11-22-33',iban:'gb99fixture',bic:'testbic',beneficiary:' Action beneficiary ',canReceive:true,canPay:true};
 const saved=await saveFinanceAccountProfile(input);assert.equal(saved.ok,true,JSON.stringify(saved));
 const stored=await db.financeAccountProfile.findFirstOrThrow({where:{accountNumber:input.accountNumber}});
 assert.deepEqual(JSON.parse(stored.supportedCurrencies),input.supportedCurrencies);assert.equal(stored.sortCode,'11-22-33');assert.equal(stored.iban,'GB99FIXTURE');assert.equal(stored.bic,'TESTBIC');assert.equal(stored.beneficiary,'Action beneficiary');
 const actionOption=(await companyAccountChoices(db)).find(a=>a.key===stored.id)!;assert.deepEqual(actionOption.supportedCurrencies,input.supportedCurrencies);assert.equal(actionOption.beneficiary,'Action beneficiary');
 const denied=await saveFinanceAccountProfile({...input,id:stored.id,supportedCurrencies:[]});assert.equal(denied.ok,false,'Explicit company currency empty list must fail');
 assert.deepEqual(JSON.parse((await db.financeAccountProfile.findUniqueOrThrow({where:{id:stored.id}})).supportedCurrencies),input.supportedCurrencies);
 }finally{loader._load=originalLoad;}
 assert.deepEqual(await db.invoice.findMany({select:{id:true,bankSnapshot:true}}),old);
 console.log('PASS isolated additive migration, multi-currency rules, bank fields roundtrip, old invoice snapshots unchanged');
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
