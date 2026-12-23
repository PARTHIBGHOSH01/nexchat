import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {apiFetch} from './worker.mjs';
function dbAdapter(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../drizzle/0000_nexchat.sql',import.meta.url),'utf8'));
 const prep=(sql,args=[])=>({
   bind:(...a)=>prep(sql,a),
   first:async()=>db.prepare(sql).get(...args)||null,
   all:async()=>({results:db.prepare(sql).all(...args)}),
   run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}}),
   _call:()=>{const stmt=db.prepare(sql);return /^\s*SELECT/i.test(sql)?{results:stmt.all(...args)}:{meta:{changes:Number(stmt.run(...args).changes)}};}
 });
 return {prepare:prep,batch:async stmts=>{db.exec('BEGIN');try{const rows=stmts.map(s=>s._call());db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
test('real account sessions, 2-user messaging, isolation, retry, typing, files and updates',async()=>{
 const contents=new Map();
 const env={DB:dbAdapter(),NEXCHAT_PASSWORD_PEPPER:'local-test-only-pepper-not-for-production',BUCKET:{put:async(k,b)=>contents.set(k,b),get:async k=>contents.has(k)?{body:contents.get(k)}:null,delete:async k=>contents.delete(k)}};
 const origin='https://nexchat.example.test';
 async function req(path,method='GET',body,token='',status=200,cross=false){
  const res=await apiFetch(new Request(origin+'/api'+path,{method,headers:{'Origin':cross?'https://other.example':origin,'Cookie':token,'Content-Type':'application/json','CF-Connecting-IP':'127.0.0.1'},body:body===undefined?undefined:JSON.stringify(body)}),env);
  const obj=res.headers.get('Content-Type')?.includes('application/json')?await res.json():null;
  assert.equal(res.status,status,path+' '+JSON.stringify(obj));
  return {obj,token:res.headers.get('Set-Cookie')?.split(';')[0],response:res};
 }
 const password='MyTestPassword123';
 await req('/auth/me','GET',undefined,'',401);
 await req('/auth/register','POST',{name:'Alice',email:'alice@example.test',password:'12345678'},'',400);
 const a=await req('/auth/register','POST',{name:'Alice',email:'alice@example.test',password},'',201);
 assert.match(a.response.headers.get('Set-Cookie'),/Max-Age=2592000; HttpOnly; Secure; SameSite=Lax/);
 const b=await req('/auth/register','POST',{name:'Bob',email:'bob@example.test',password},'',201);
 const c=await req('/auth/register','POST',{name:'Charlie',email:'charlie@example.test',password},'',201);
 await req('/auth/register','POST',{name:'Duplicate',email:'alice@example.test',password},'',409);
 await req('/auth/login','POST',{email:'alice@example.test',password:'badpassword'},'',401);
 assert.equal((await req('/auth/me','GET',undefined,a.token)).obj.email,'alice@example.test');
 const r=await req('/rooms/direct','POST',{userId:b.obj._id},a.token);
 const rid=r.obj._id;
 assert.equal((await req('/rooms','GET',undefined,b.token)).obj.length,1);
 await req('/messages/'+rid,'GET',undefined,c.token,404);
 const initial=await req('/sync','GET',undefined,b.token);
 const m=await req('/messages/'+rid,'POST',{text:'Hi Bob',clientId:'testmessage-001'},a.token,201);
 const duplicate=await req('/messages/'+rid,'POST',{text:'Hi Bob',clientId:'testmessage-001'},a.token,200);
 assert.equal(m.obj._id,duplicate.obj._id);
 assert.equal((await req('/messages/'+rid,'GET',undefined,b.token)).obj.messages.length,1);
 const updates=await req('/sync?cursor='+initial.obj.cursor,'GET',undefined,b.token);
 assert.equal(updates.obj.events.filter(e=>e.type==='message:new')[0].data.text,'Hi Bob');
 await req('/messages/'+rid+'/'+m.obj._id,'PATCH',{text:'Spoof'},b.token,403);
 await req('/messages/'+rid+'/'+m.obj._id,'PATCH',{text:'Edited'},a.token);
 await req('/messages/'+rid+'/'+m.obj._id+'/reaction','PUT',{emoji:'👍',active:true},b.token);
 await req('/rooms/'+rid+'/read','POST',{messageId:m.obj._id},b.token,204);
 await req('/typing','POST',{room:rid,active:true},b.token,204);
 const f=await req('/messages/'+rid,'POST',{text:'File',clientId:'testmessage-002',attachment:{name:'hello.txt',data:btoa('hello')}},b.token,201);
 const download=await req('/messages/'+rid+'/'+f.obj._id+'/attachment','GET',undefined,a.token);
 assert.equal(await download.response.text(),'hello');
 await req('/messages/'+rid+'/'+f.obj._id+'/attachment','GET',undefined,c.token,404);
 await req('/messages/'+rid+'/'+m.obj._id,'DELETE',undefined,a.token);
 const synced=await req('/sync?cursor='+initial.obj.cursor,'GET',undefined,b.token);
 assert(synced.obj.events.filter(e=>e.data?._id===m.obj._id).every(e=>e.data.text===''));
 await req('/rooms','POST',{name:'Group room',kind:'group',members:[b.obj._id]},a.token,201);
 await req('/rooms','POST',{name:'Public channel',kind:'public'},a.token,201);
 assert.equal((await req('/rooms/discover','GET',undefined,b.token)).obj.length,1);
 await req('/auth/logout','POST',undefined,a.token,403,true);
 await req('/auth/logout','POST',undefined,a.token,204);
 await req('/auth/me','GET',undefined,a.token,401);
 const again=await req('/auth/login','POST',{email:'alice@example.test',password});
 assert.equal(again.obj._id,a.obj._id);
 assert.equal((await req('/messages/'+rid,'GET',undefined,again.token)).obj.messages.length,2);
});
