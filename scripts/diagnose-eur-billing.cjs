// Read-only diagnostic. Never updates requests, invoices, receivables or reminders.
require('@next/env').loadEnvConfig(process.cwd());
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
async function main(){
 const rows=await db.billingRequest.findMany({where:{requestNo:{in:['BR-20261204060039-ADFE26','BR-20261204055954-D92851']}},select:{id:true,requestNo:true,status:true,currency:true,requestedAmount:true,sourceType:true,invoices:{where:{deletedAt:null,status:'ISSUED'},select:{id:true,invoiceNo:true,currency:true,totalAmount:true,issuedAt:true,accountsReceivableId:true,reconciliationLinks:{select:{reconciliationId:true}}}}}});
 console.log(JSON.stringify(rows.map(r=>({...r,issuedTotal:r.invoices.reduce((s,i)=>s+i.totalAmount,0),proposedStatus:r.invoices.length&&r.invoices.every(i=>i.currency===r.currency)&&r.invoices.reduce((s,i)=>s+i.totalAmount,0)+0.01>=r.requestedAmount?'COMPLETED':'REVIEW_REQUIRED',missingReceivables:r.invoices.filter(i=>!i.accountsReceivableId).map(i=>i.id)})),null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
