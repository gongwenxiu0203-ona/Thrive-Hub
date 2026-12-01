import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

async function main(){
 const file=path.resolve(`backups/finance-am-workflow-20261112-01/weekly-ar-${randomUUID()}.db`);
 fs.copyFileSync(path.resolve('backups/finance-am-workflow-20261112-01/engine.db'),file,fs.constants.COPYFILE_EXCL);
 process.env.DATABASE_URL='file:'+file.replaceAll('\\','/');process.env.FEISHU_NOTIFY_ENABLED='false';
 const {prisma:db}=await import('../src/lib/prisma');
 const encode=(x:unknown)=>JSON.stringify(x,(_,v)=>typeof v==='bigint'?v.toString():v);
 try{
  const schema=await db.$queryRawUnsafe<Array<{name:string;sql:string}>>("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const before=new Map<string,string>();for(const table of schema)before.set(table.name,encode(await db.$queryRawUnsafe(`SELECT * FROM "${table.name.replaceAll('"','""')}" ORDER BY rowid`)));
  const sql=fs.readFileSync('prisma/migrations/20261201090000_weekly_receivable_reminders/migration.sql','utf8');
  assert.ok(!/\b(DROP|DELETE|TRUNCATE)\b/i.test(sql));
  for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean))await db.$executeRawUnsafe(statement);
  for(const table of schema){assert.equal(encode(await db.$queryRawUnsafe(`SELECT * FROM "${table.name.replaceAll('"','""')}" ORDER BY rowid`)),before.get(table.name),`Old rows preserved: ${table.name}`);const current=await db.$queryRawUnsafe<Array<{sql:string}>>(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`,table.name);assert.equal(current[0].sql,table.sql);}
  assert.deepEqual(await db.$queryRawUnsafe('PRAGMA integrity_check'),[{integrity_check:'ok'}]);
  const tag=randomUUID();
  const makeUser=(name:string,email:string)=>db.user.create({data:{name,email,passwordHash:'fixture',role:'USER',status:'APPROVED'}});
  const owner=await makeUser('Owner',`weekly-owner-${tag}@example.invalid`),other=await makeUser('Other',`weekly-other-${tag}@example.invalid`),manager=await makeUser('Manager',`weekly-manager-${tag}@example.invalid`);
  const shallow=await db.user.upsert({where:{email:'shallow.w@thraiveagency.com'},create:{name:'Shallow fixture',email:'shallow.w@thraiveagency.com',passwordHash:'fixture',role:'USER',status:'APPROVED'},update:{status:'APPROVED',role:'USER'}});
  await db.weeklyReceivableSetting.create({data:{id:'default',managerIds:JSON.stringify([manager.id,manager.id,shallow.id]),scheduleTime:'09:00',updatedById:manager.id}});
  const customer=await db.customer.create({data:{brandName:`Weekly fixture ${tag}`}});
  const request=async(applicantId:string)=>db.billingRequest.create({data:{requestNo:`W-${randomUUID()}`,applicantId,customerId:customer.id,legalEntityKey:'fixture',documentType:'INVOICE',mergeMode:'MERGED',status:'COMPLETED',currency:'USD',requestedAmount:100}});
  const ownRequest=await request(owner.id),otherRequest=await request(other.id);
  async function ar(currency:string,amount:number,received:number,requestIds:string[],status='PARTIAL'){
   const row=await db.accountsReceivable.create({data:{customerId:customer.id,invoiceNo:`AR-${randomUUID()}`,invoiceDate:new Date(),invoiceAmount:amount,currency,receivedAmount:received,dueDate:new Date(),status}});
   for(const billingRequestId of requestIds)await db.invoice.create({data:{invoiceNo:`INV-${randomUUID()}`,customerId:customer.id,accountsReceivableId:row.id,billingRequestId,status:'ISSUED',invoiceDate:new Date(),dueDate:new Date(),periodType:'MONTH',periodLabel:'2026-12',feeType:'MONTHLY_FEE',clientName:'fixture',currency,totalAmount:amount/requestIds.length}});
   return row;
  }
  await ar('USD',100,20,[ownRequest.id]);await ar('USD',50,10,[ownRequest.id]);await ar('EUR',70,0,[ownRequest.id],'NOT_DUE');await ar('USD',200,0,[ownRequest.id,otherRequest.id],'NOT_DUE');await ar('USD',99,99,[ownRequest.id],'PAID');
  const {runWeeklyReceivableReminders:run}=await import('../src/lib/weeklyReceivableReminder');
  assert.equal((await run({now:new Date('2026-12-03T01:00:00Z')})).created,0);
  assert.equal((await run({now:new Date('2026-12-04T00:59:00Z')})).created,0);
  const test=await run({testRecipientId:owner.id,actorId:manager.id,now:new Date('2026-12-03T01:00:00Z')});assert.equal(test.created,1);
  const result=await run({now:new Date('2026-12-04T01:00:00Z')});assert.ok(result.ambiguous>=1);
  const mine=await db.weeklyReceivableRun.findUniqueOrThrow({where:{weekKey_recipientId:{weekKey:'2026-12-04',recipientId:owner.id}}});const mineSummary=JSON.parse(mine.snapshot);assert.ok(mineSummary.lines.some((line:string)=>line.includes('2条')&&line.includes('USD 120.00')));assert.ok(mineSummary.lines.some((line:string)=>line.includes('EUR 70.00')));assert.ok(!mineSummary.lines.some((line:string)=>line.includes('320.00')));
  const full=await db.weeklyReceivableRun.findUniqueOrThrow({where:{weekKey_recipientId:{weekKey:'2026-12-04',recipientId:manager.id}}});assert.equal(full.scope,'all');assert.ok(JSON.parse(full.snapshot).lines.some((line:string)=>line.includes(customer.brandName)&&line.includes('USD 320.00')));
  assert.equal(await db.weeklyReceivableRun.count({where:{weekKey:'2026-12-04',recipientId:shallow.id}}),1);
  assert.equal((await run({now:new Date('2026-12-04T02:00:00Z')})).created,0);
  assert.equal(await db.weeklyReceivableRun.count({where:{weekKey:{startsWith:'TEST:'},recipientId:owner.id}}),1);
  assert.equal(await db.feishuNotificationDelivery.count(),0,'Test never sends or queues external HTTP');
  console.log('PASS: additive migration preserves all old schemas/rows; Friday time; customer/currency grouping; full/own/shared exclusion; manager dedup; formal/test idempotency; isolated SQLite only.');
 }finally{await db.$disconnect();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
