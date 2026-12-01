// Invoke from the production project directory after deployment. Never print credentials.
require('@next/env').loadEnvConfig(process.cwd());
const secret=process.env.RECEIVABLE_CRON_SECRET?.trim();
if(!secret){console.error('RECEIVABLE_CRON_SECRET missing');process.exit(1);}
fetch('http://127.0.0.1:3000/api/cron/weekly-receivables',{method:'POST',headers:{authorization:`Bearer ${secret}`},signal:AbortSignal.timeout(55000)})
 .then(async response=>{if(!response.ok)throw Error(`HTTP ${response.status}`);console.log(JSON.stringify(await response.json()));})
 .catch(error=>{console.error(`Weekly receivables failed: ${error.message}`);process.exitCode=1;});
