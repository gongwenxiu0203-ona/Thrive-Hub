import assert from 'node:assert/strict';
import Module from 'node:module';
async function main(){
 let role='ADMIN',status='APPROVED',allowed=true;let setting:any=null;let calls:any[]=[];
 class AppError extends Error{constructor(message:string,public status:number,public code:string){super(message);}}
 const db:any={user:{findUnique:async()=>({role,status}),findMany:async()=>[{id:'actor',name:'Fixture admin',email:'fixture@example.invalid'}],count:async({where}:any)=>where.id.in.every((id:string)=>['actor','manager'].includes(id))?where.id.in.length:0},weeklyReceivableSetting:{findUnique:async()=>setting,create:async({data}:any)=>(setting={...data,version:1}),updateMany:async({where,data}:any)=>{if(setting?.version!==where.version)return {count:0};setting={...setting,...data,version:setting.version+1};return {count:1};}},feishuBinding:{findUnique:async()=>({enabled:true})},financeAuditLog:{create:async()=>({})}};db.$transaction=async(fn:any)=>fn(db);
 const loader=Module as unknown as {_load:(name:string,...args:unknown[])=>unknown};const original=loader._load;
 loader._load=function(name,...args){if(name==='@/lib/prisma')return {prisma:db};if(name==='@/lib/session')return {getSession:async()=>({userId:'actor',role}),adminHasFeature:async()=>allowed};if(name==='@/lib/appError')return {AppError,errorResponse:(e:any)=>Response.json({error:e.message},{status:e.status??500})};if(name==='@/lib/weeklyReceivableReminder')return {runWeeklyReceivableReminders:async(opts:any)=>{calls.push(opts);return {created:1};}};return original.call(this,name,...args);};
 try{const api=await import('../src/app/api/admin/receivable-reminders/route');const request=(body:any={},origin='https://fixture.invalid')=>new Request('https://fixture.invalid/api/admin/receivable-reminders',{method:'PUT',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)});const valid={managerIds:['manager'],enabled:true,scheduleTime:'09:00',version:0};
 role='USER';assert.equal((await api.GET()).status,403);role='ADMIN';status='PENDING';assert.equal((await api.GET()).status,403);status='APPROVED';allowed=false;assert.equal((await api.PUT(request(valid))).status,403);allowed=true;
 assert.equal((await api.PUT(request(valid,'https://evil.invalid'))).status,403);assert.equal((await api.PUT(request({...valid,managerIds:['missing']}))).status,400);
 assert.equal((await api.PUT(request(valid))).status,200);assert.equal(setting.version,1);assert.equal((await api.PUT(request(valid))).status,409);
 const response=await api.GET();assert.equal(response.status,200);const json=await response.json();assert.equal(json.testRecipient.name,'Fixture admin');assert.equal(json.testRecipient.feishuEnabled,true);
 assert.equal((await api.POST(request({testRecipientId:'manager'}))).status,200);assert.deepEqual(calls,[{testRecipientId:'actor',actorId:'actor'}]);
 assert.equal((await api.POST(request({},'https://evil.invalid'))).status,403);assert.equal(calls.length,1);
 console.log('PASS admin weekly AR settings: role/status/permission/origin, recipient validation, CAS conflict, self-only test and binding metadata. Mock identity/database; no notifications sent.');
 }finally{loader._load=original;}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
