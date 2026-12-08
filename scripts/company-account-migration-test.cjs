const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const file=path.resolve('backups',`company-accounts-migration-${randomUUID()}.db`);
// Use a pre-change fixture so the migration is actually exercised after local deploy.
fs.copyFileSync(path.resolve(process.argv[2]||'backups/finance-am-workflow-20261112-01/engine.db'),file,fs.constants.COPYFILE_EXCL);
const db=new DatabaseSync(file);
try {
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
 const before=tables.map(({name})=>{
  const quote=s=>'"'+s.replaceAll('"','""')+'"';
  const cols=db.prepare(`PRAGMA table_info(${quote(name)})`).all().map(c=>quote(c.name));
  const query=`SELECT ${cols.join(',')} FROM ${quote(name)} ORDER BY rowid`;
  return {name,query,rows:JSON.stringify(db.prepare(query).all())};
 });
 const sql=fs.readFileSync('prisma/migrations/20261207100000_company_accounts_payment_recovery/migration.sql','utf8');
 assert.ok(!/\b(DROP|DELETE|TRUNCATE)\b/i.test(sql));db.exec(sql);
 for(const t of before)assert.equal(JSON.stringify(db.prepare(t.query).all()),t.rows,`Existing values preserved: ${t.name}`);
 assert.equal(Object.values(db.prepare('PRAGMA integrity_check').get())[0],'ok');
 console.log('PASS additive account/payment migration preserves every existing field and row; integrity ok; isolated SQLite only.');
}finally{db.close();}
