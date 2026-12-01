import {timingSafeEqual} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {runWeeklyReceivableReminders} from '@/lib/weeklyReceivableReminder';
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 const expected=process.env.RECEIVABLE_CRON_SECRET?.trim();if(!expected)return NextResponse.json({error:'定时任务密钥尚未配置'},{status:503});
 const actual=request.headers.get('authorization')?.replace(/^Bearer /,'').trim()??request.headers.get('x-cron-secret')??'';
 const a=Buffer.from(actual),b=Buffer.from(expected);if(a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({error:'无效密钥'},{status:401});
 try{return NextResponse.json({ok:true,...await runWeeklyReceivableReminders()});}catch{return NextResponse.json({error:'应收提醒执行失败，请检查系统日志'},{status:500});}
}
