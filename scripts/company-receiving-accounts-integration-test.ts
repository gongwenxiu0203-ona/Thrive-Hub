import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
async function main(){
 const file=path.resolve(`backups/company-receiving-${randomUUID()}.db`);
 const {createVerifiedSqliteBackup}=require('./sqlite-backup-utils');
 createVerifiedSqliteBackup(path.resolve('prisma/dev.db'),file);
 process.env.DATABASE_URL='file:'+file.replaceAll('\\','/');
 const {prisma:db}=await import('../src/lib/prisma');
 try{
 const columns=await db.$queryRawUnsafe<Array<{name:string}>>('PRAGMA table_info("FinanceAccountProfile")');
 if(!columns.some(c=>c.name==='canReceive'))for(const statement of fs.readFileSync('prisma/migrations/20261207100000_company_accounts_payment_recovery/migration.sql','utf8').split(';').filter(s=>s.trim()))await db.$executeRawUnsafe(statement);
 const {ensureLegacyReceivingAccounts,receivingCompanyAccounts}=await import('../src/lib/companyAccounts');
 const snapshots=await db.invoice.findMany({select:{id:true,bankSnapshot:true}});
 const actor=await db.user.findFirstOrThrow({where:{role:'ADMIN',status:'APPROVED'},select:{id:true}});
 await db.$transaction(tx=>ensureLegacyReceivingAccounts(tx,actor.id));const count=await db.financeAccountProfile.count();
 await db.$transaction(tx=>ensureLegacyReceivingAccounts(tx,actor.id));assert.equal(await db.financeAccountProfile.count(),count);
 const rows=await receivingCompanyAccounts(db);assert.ok(rows.length>=3);
 assert.deepEqual(await db.invoice.findMany({select:{id:true,bankSnapshot:true}}),snapshots);
 assert.deepEqual(await db.$queryRawUnsafe('PRAGMA integrity_check'),[{integrity_check:'ok'}]);
 console.log('PASS isolated verified SQLite: legacy receiving initialization idempotent; original Invoice bank snapshots unchanged; receiving directory valid; integrity ok');
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
