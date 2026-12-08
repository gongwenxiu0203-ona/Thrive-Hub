import {loadEnvConfig} from '@next/env';
import {existsSync} from 'node:fs';
import path from 'node:path';
async function main(){
 loadEnvConfig(process.cwd());
 const url=process.env.DATABASE_URL;
 if(!url?.startsWith('file:'))throw new Error('DATABASE_URL必须明确配置为现有SQLite数据库');
 const location=decodeURIComponent(url.slice(5).split('?')[0]);
 const file=path.isAbsolute(location)?location:path.resolve(process.cwd(),'prisma',location);
 if(!existsSync(file))throw new Error('配置的数据库文件不存在，已停止初始化');
 const {prisma}=await import('../src/lib/prisma');
 const {ensureLegacyReceivingAccounts}=await import('../src/lib/companyAccounts');
 try{
 const actor=await prisma.user.findFirst({where:{role:'ADMIN',status:'APPROVED'},orderBy:{createdAt:'asc'},select:{id:true}});
 if(!actor)throw new Error('没有启用管理员，不能初始化账户');
 if(!process.argv.includes('--apply')){console.log('PREVIEW: map/add three legacy receiving accounts; existing payment purposes/details retained. Run --apply only after verified backup.');return;}
 await prisma.$transaction(tx=>ensureLegacyReceivingAccounts(tx,actor.id));
 console.log('Legacy receiving accounts initialized (idempotent).');
 }finally{await prisma.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
