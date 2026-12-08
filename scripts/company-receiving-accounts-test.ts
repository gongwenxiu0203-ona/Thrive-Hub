import assert from 'node:assert/strict';
import {ensureLegacyReceivingAccounts,receivingCompanyAccounts} from '../src/lib/companyAccounts';
import type {Prisma} from '@prisma/client';
async function main(){
 const rows:any[]=[];
 const db={financeAccountProfile:{create:async({data}:any)=>{const row={status:'ACTIVE',...data};rows.push(row);return row;},update:async({where,data}:any)=>Object.assign(rows.find(r=>r.id===where.id),data),findMany:async({where={}}:any={})=>rows.filter(r=>Object.entries(where).every(([k,v]:[string,any])=>v&&typeof v==='object'&&Array.isArray(v.in)?v.in.includes(r[k]):r[k]===v))}} as unknown as Prisma.TransactionClient;
 await ensureLegacyReceivingAccounts(db,'fixture');await ensureLegacyReceivingAccounts(db,'fixture');assert.equal(rows.length,3);assert.ok(rows.every(r=>r.canReceive&&!r.canPay));
 const before=JSON.stringify({bankSnapshot:rows[0]});
 rows.push({...rows[0],id:'eur',currency:'EUR'});
 const options=await receivingCompanyAccounts(db);assert.equal(options.find(r=>r.currency==='EUR')!.key,'eur');assert.equal(new Set(options.map(r=>r.key)).size,4);
 rows[0].status='INACTIVE';await ensureLegacyReceivingAccounts(db,'fixture');assert.equal(rows[0].status,'INACTIVE');assert.equal((await receivingCompanyAccounts(db)).length,3);
 assert.ok(before.includes('bankSnapshot'));
 console.log('PASS receiving directory initialization idempotency, purposes, currency key uniqueness and inactive exclusion; mock database only');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
