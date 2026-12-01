import {NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {getSession,adminHasFeature} from '@/lib/session';
import {AppError,errorResponse} from '@/lib/appError';
import {runWeeklyReceivableReminders} from '@/lib/weeklyReceivableReminder';

async function authorize(level:'READ'|'MANAGE',request?:Request){
 const session=await getSession();if(!session)throw new AppError('请重新登录',401,'AUTH_REQUIRED');
 const user=await prisma.user.findUnique({where:{id:session.userId},select:{role:true,status:true}});
 if(user?.role!=='ADMIN'||user.status!=='APPROVED'||!await adminHasFeature(session,'admin.permissions',level))throw new AppError('仅有权限的启用管理员可管理提醒',403,'PERMISSION_DENIED');
 if(request){
  // Behind Nginx request.url can be HTTP/localhost; trust the configured public
  // origin, never a client-supplied Host or forwarded header.
  let expectedOrigin:string;
  try{const configured=new URL(process.env.NEXT_PUBLIC_APP_URL?.trim()||(process.env.NODE_ENV==='production'?'':request.url));if(!['http:','https:'].includes(configured.protocol)||configured.username||configured.password)throw new Error('Invalid public URL');expectedOrigin=configured.origin;}
  catch{throw new AppError('网站地址配置无效，请联系管理员',503,'ORIGIN_NOT_CONFIGURED');}
  if(request.headers.get('origin')!==expectedOrigin)throw new AppError('请求来源无效',403,'ORIGIN_INVALID');
 }
 return session;
}
export async function GET(){try{const session=await authorize('READ');const [users,saved,binding]=await Promise.all([prisma.user.findMany({where:{status:'APPROVED',role:{in:['ADMIN','USER']}},select:{id:true,name:true,email:true},orderBy:{name:'asc'}}),prisma.weeklyReceivableSetting.findUnique({where:{id:'default'}}),prisma.feishuBinding.findUnique({where:{userId:session.userId},select:{enabled:true}})]);let ids:unknown=[];try{ids=JSON.parse(saved?.managerIds||'[]');}catch{}return NextResponse.json({users,testRecipient:{name:users.find(user=>user.id===session.userId)?.name??'当前管理员',feishuEnabled:binding?.enabled??false},setting:{managerIds:Array.isArray(ids)?ids.filter(id=>typeof id==='string'):[],enabled:saved?.enabled??true,scheduleTime:saved?.scheduleTime??'09:00',version:saved?.version??0}});}catch(e){return errorResponse(e,'admin.receivable-reminders.read');}}
export async function PUT(request:Request){try{const session=await authorize('MANAGE',request);const body=await request.json().catch(()=>null);if(!body||!Array.isArray(body.managerIds)||body.managerIds.length>100||body.managerIds.some((id:unknown)=>typeof id!=='string'||!id.trim())||typeof body.enabled!=='boolean'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.scheduleTime)||!Number.isInteger(body.version)||body.version<0)throw new AppError('提醒配置格式无效',400,'INVALID_SETTING');const ids=[...new Set<string>(body.managerIds)];await prisma.$transaction(async tx=>{if(await tx.user.count({where:{id:{in:ids},role:{in:['ADMIN','USER']},status:'APPROVED'}})!==ids.length)throw new AppError('所选负责人不是已启用内部账号',400,'INVALID_RECIPIENT');const current=await tx.weeklyReceivableSetting.findUnique({where:{id:'default'}});if((current?.version??0)!==body.version)throw new AppError('配置已变化，请刷新后重试',409,'SETTING_CONFLICT');const data={managerIds:JSON.stringify(ids),enabled:body.enabled,scheduleTime:body.scheduleTime,updatedById:session.userId};if(current){const result=await tx.weeklyReceivableSetting.updateMany({where:{id:'default',version:body.version},data:{...data,version:{increment:1}}});if(result.count!==1)throw new AppError('配置已变化',409,'SETTING_CONFLICT');}else await tx.weeklyReceivableSetting.create({data:{id:'default',...data}});await tx.financeAuditLog.create({data:{entityType:'WEEKLY_RECEIVABLE_SETTING',entityId:'default',actorId:session.userId,action:'UPDATE_WEEKLY_RECEIVABLE_SETTING',note:'修改每周应收提醒设置',metadata:JSON.stringify({before:current,after:data})}});});return NextResponse.json({ok:true});}catch(e){return errorResponse(e,'admin.receivable-reminders.write');}}
export async function POST(request:Request){try{const session=await authorize('MANAGE',request);const result=await runWeeklyReceivableReminders({testRecipientId:session.userId,actorId:session.userId});return NextResponse.json({ok:true,...result});}catch(e){return errorResponse(e,'admin.receivable-reminders.test');}}
