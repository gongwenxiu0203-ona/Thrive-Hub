import assert from 'node:assert/strict';
import {sendFeishuNotification} from '../src/lib/feishuClient';
async function main(){
 Object.assign(process.env,{FEISHU_NOTIFY_ENABLED:'true',FEISHU_NOTIFY_APP_ID:'mock',FEISHU_NOTIFY_APP_SECRET:'mock-secret',FEISHU_NOTIFY_TENANT_KEY:'mock',NEXT_PUBLIC_APP_URL:'https://thrive.example.test'});
 const original=globalThis.fetch;
 const payloads:Array<{uuid:string;content:string}>=[];
 globalThis.fetch=async(input,init)=>{if(String(input).includes('/tenant_access_token/'))return Response.json({code:0,tenant_access_token:'mock',expire:7200});payloads.push(JSON.parse(String(init?.body)));return Response.json({code:0,data:{message_id:'mock'}});};
 try{
  const summary=Array.from({length:1000},(_,i)=>`客户${i}：3条 USD ${i}.00`).join('\n');
  const url='https://thrive.example.test/finance/workbench?customerId=fixture';
  await sendFeishuNotification('mock','应收提醒',url,'x'.repeat(64),summary);
  assert.ok(payloads.length>1);
  const first=[...payloads];let reconstructed='';
  for(const p of first){const body=JSON.parse(p.content).zh_cn;reconstructed+=body.content[0][0].text;assert.equal(body.content.at(-1)[0].href,url);assert.ok(p.uuid.length<=50);assert.ok(Buffer.byteLength(p.content)<20000);}
  assert.equal(reconstructed,summary);assert.equal(new Set(first.map(p=>p.uuid)).size,first.length);
  payloads.length=0;await sendFeishuNotification('mock','应收提醒',url,'x'.repeat(64),summary);assert.deepEqual(payloads.map(p=>p.uuid),first.map(p=>p.uuid));
  console.log('PASS long Feishu messages preserve all 1000 customers, links, bounded stable distinct UUIDs; zero real network');
 }finally{globalThis.fetch=original;}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
