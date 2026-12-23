// NexChat's public hosted adapter. The original Express/MongoDB backend remains
// available for self-hosting; this adapter uses D1 and R2 on Cloudflare Workers.
const encoder = new TextEncoder();
const DAY = 86400000;
const COOKIE = 'nexchat_session';
const SESSION_AGE = 30 * DAY;
const EMOJIS = ['👍','❤️','😂','🎉','🔥','😮'];
const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');
const random = count => hex(crypto.getRandomValues(new Uint8Array(count)));
const id = () => Date.now().toString(16).padStart(12,'0') + random(6);
const now = () => new Date().toISOString();
const sha = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const str = (value,min,max,label) => { if(typeof value!=='string') fail(400,label+' is required.'); const s=value.trim(); if(s.length<min||s.length>max) fail(400,label+' must be '+min+'–'+max+' characters.'); return s; };
const validId = value => { if(typeof value!=='string'||! /^[a-f0-9]{24}$/.test(value))fail(400,'Invalid identifier.'); return value; };
function fail(status,message){throw Object.assign(new Error(message),{status});}
const emailOf = value => {const email=str(value,3,254,'Email').toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Enter a valid email address.');return email;};
const publicUser = u => ({_id:u.id,name:u.name,bio:u.bio,createdAt:u.created_at});
const ownUser = u => ({...publicUser(u),email:u.email});
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const json = (data,status=200,extra={}) => new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...extra}});
const empty = (extra={}) => new Response(null,{status:204,headers:{...headers,...extra}});
const cookie = (token,age) => COOKIE+'='+token+'; Path=/; Max-Age='+age+'; HttpOnly; Secure; SameSite=Lax';
const tokenOf = req => {const t=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);return /^[a-f0-9]{64}$/.test(t||'')?t:null;};
async function passwordHash(password,salt,pepper){
  if(!pepper||pepper.length<32)throw new Error('Password pepper unavailable');
  // Native PBKDF2 limit on Workers is 100,000 iterations; prehash using a
  // private server-side HMAC pepper, then salt and stretch each credential.
  const secret=await crypto.subtle.importKey('raw',encoder.encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const pre=await crypto.subtle.sign('HMAC',secret,encoder.encode(password));
  const key=await crypto.subtle.importKey('raw',pre,'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256));
}
function equal(a,b){let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;}
const words = values => values.map(()=>'?').join(',');
function database(env){
  const stmt=(sql,...args)=>env.DB.prepare(sql).bind(...args);
  return {stmt,one:(s,...a)=>stmt(s,...a).first(),all:async(s,...a)=>(await stmt(s,...a).all()).results,run:(s,...a)=>stmt(s,...a).run(),batch:stmts=>env.DB.batch(stmts)};
}
async function rate(db,key,limit,window){
  const t=Date.now(), expires=t+window;
  const row=await db.one('INSERT INTO rate_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING count',key,expires,t,t);
  if(row.count>limit)fail(429,'Too many requests. Please try again later.');
}
async function session(db,req){
  const t=tokenOf(req);if(!t)fail(401,'Please sign in.');
  const d=await sha(t), u=await db.one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=? AND s.expires_at>?',d,Date.now());
  if(!u)fail(401,'Please sign in.');return u;
}
async function startSession(db,u,req,status){
  const t=random(32), d=await sha(t),old=tokenOf(req);
  const ops=[db.stmt('INSERT INTO sessions(digest,user_id,expires_at) VALUES(?,?,?)',d,u.id,Date.now()+SESSION_AGE)];
  if(old)ops.push(db.stmt('DELETE FROM sessions WHERE digest=?',await sha(old)));
  ops.push(db.stmt('DELETE FROM sessions WHERE expires_at<=?',Date.now()));
  await db.batch(ops);
  return json(ownUser(u),status,{'Set-Cookie':cookie(t,SESSION_AGE/1000)});
}
async function parse(req){
  const raw=await req.text();if(raw.length>2900000)fail(413,'Request too large.');
  try{const body=JSON.parse(raw||'{}');if(!body||typeof body!=='object'||Array.isArray(body))throw 0;return body;}catch{fail(400,'Invalid request.');}
}
async function memberRoom(db,rid,uid){
  const r=await db.one('SELECT r.* FROM rooms r JOIN members m ON m.room_id=r.id WHERE r.id=? AND m.user_id=?',validId(rid),uid);
  if(!r)fail(404,'Conversation not found.');return r;
}
function messageView(m,reactions=[]){
  return {_id:m.id,room:m.room_id,sender:m.sender,senderName:m.sender_name,text:m.deleted_at?'':m.text,createdAt:m.created_at,updatedAt:m.updated_at,editedAt:m.edited_at,deletedAt:m.deleted_at,clientId:m.client_id,replyTo:m.reply_to||undefined,attachment:!m.deleted_at&&m.attachment_name?{name:m.attachment_name,size:m.attachment_size,type:'application/octet-stream'}:null,reactions:m.deleted_at?[]:reactions};
}
async function views(db,list){
  if(!list.length)return [];
  const rs=await db.all('SELECT message_id AS mid,user_id AS user,emoji FROM reactions WHERE message_id IN ('+words(list)+')',...list.map(m=>m.id));
  const by=new Map();for(const r of rs){const rows=by.get(r.mid)||[];rows.push({user:r.user,emoji:r.emoji});by.set(r.mid,rows);}
  return list.map(m=>messageView(m,by.get(m.id)||[]));
}
async function messageBy(db,rid,mid){
  const m=await db.one('SELECT * FROM messages WHERE room_id=? AND id=?',rid,validId(mid));if(!m)fail(404,'Message not found.');return m;
}
async function roomViews(db,rooms,uid){
  if(!rooms.length)return [];
  const ids=rooms.map(r=>r.id), marks=words(ids);
  const [people,lasts,counts]=await db.batch([
    db.stmt('SELECT m.room_id,m.read_at,u.id,u.name,u.bio,u.created_at FROM members m JOIN users u ON u.id=m.user_id WHERE m.room_id IN ('+marks+')',...ids),
    db.stmt('SELECT m.* FROM messages m JOIN (SELECT room_id,MAX(id) AS mid FROM messages WHERE room_id IN ('+marks+') GROUP BY room_id) a ON a.mid=m.id',...ids),
    db.stmt('SELECT m.room_id,COUNT(*) AS n FROM messages m JOIN members b ON b.room_id=m.room_id AND b.user_id=? WHERE m.room_id IN ('+marks+') AND m.sender<>? AND m.deleted_at IS NULL AND (b.read_at IS NULL OR m.created_at>b.read_at) GROUP BY m.room_id',uid,...ids,uid)
  ]);
  const lastViews=await views(db,lasts.results), latest=new Map(lastViews.map(m=>[m.room,m])), unread=new Map(counts.results.map(r=>[r.room_id,r.n])), members=new Map(),reads=new Map();
  for(const p of people.results){const list=members.get(p.room_id)||[];list.push(publicUser(p));members.set(p.room_id,list);if(p.read_at){const read=reads.get(p.room_id)||{};read[p.id]=p.read_at;reads.set(p.room_id,read);}}
  return rooms.map(r=>({_id:r.id,name:r.kind==='direct'?'':r.name,description:r.description,kind:r.kind,creator:r.creator,members:members.get(r.id)||[],readAt:reads.get(r.id)||{},lastMessage:latest.get(r.id)||null,unread:unread.get(r.id)||0,updatedAt:r.updated_at}));
}
const roomView=async(db,r,uid)=>(await roomViews(db,[r],uid))[0];
const eventStmt=(db,rid,type,payload)=>db.stmt('INSERT INTO events(room_id,type,payload,created_at) VALUES(?,?,?,?)',rid,type,JSON.stringify(payload),Date.now());
async function event(db,rid,type,payload){await eventStmt(db,rid,type,payload).run();}
async function membersOf(db,values,uid){
  if(!Array.isArray(values)||values.length>29)fail(400,'Choose up to 29 other members.');
  const ids=[...new Set(values.map(validId))].filter(v=>v!==uid);
  if(ids.length&&(await db.one('SELECT COUNT(*) AS n FROM users WHERE id IN ('+words(ids)+')',...ids)).n!==ids.length)fail(400,'One or more people do not exist.');
  return ids;
}
const like = q => '%'+q.replace(/[\\%_]/g,'\\$&')+'%';
async function findUsers(db,uid,q){
  return (await db.all("SELECT id,name,bio,created_at FROM users WHERE id<>? AND name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 50",uid,like(str(q||'',0,60,'Search')))).map(publicUser);
}
function attachment(value){
  if(!value)return null;
  const name=str(value.name,1,150,'File name').replace(/[\x00-\x1f\x7f/\\]/g,'_'),data=value.data;
  if(typeof data!=='string'||data.length>Math.ceil(2097152/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))fail(400,'Invalid file or file exceeds 2 MB.');
  let decoded;try{decoded=atob(data);}catch{fail(400,'Invalid file.');}
  if(!decoded.length||decoded.length>2097152||btoa(decoded)!==data)fail(400,'Invalid file.');
  return {name,size:decoded.length,data:Uint8Array.from(decoded,c=>c.charCodeAt(0))};
}
async function sync(db,uid,u){
  const t=Date.now(),cursor=u.searchParams.get('cursor');
  // Limit presence writes to once every 15 seconds per user.
  await db.run('UPDATE users SET seen_at=? WHERE id=? AND seen_at<?',t,uid,t-15000);
  const limits=await db.one('SELECT COALESCE(MAX(id),0) AS n, COALESCE(MIN(id),0) AS lo FROM events');
  const top=limits.n;
  let next=top,rows=[];
  if(cursor!==null){
    const n=Number(cursor);
    if(!Number.isSafeInteger(n)||n<0)fail(400,'Invalid sync cursor.');
    if(n>top||n<Math.max(0,limits.lo-1,top-50000))return json({reset:true,cursor:top,events:[],online:[]});
    rows=await db.all('SELECT e.id,e.type,e.payload,e.created_at FROM events e JOIN members m ON e.room_id=m.room_id AND m.user_id=? WHERE e.id>? AND e.id<=? ORDER BY e.id LIMIT 250',uid,n,top);
    if(rows.length===250)next=rows[249].id;
  }
  const online=await db.all('SELECT DISTINCT u.id FROM users u JOIN members a ON a.user_id=u.id JOIN members b ON b.room_id=a.room_id WHERE b.user_id=? AND u.seen_at>? LIMIT 1000',uid,t-35000);
  const decoded=rows.filter(r=>r.type!=='typing'||r.created_at>t-4000).map(r=>({type:r.type,data:JSON.parse(r.payload)}));
  const ids=[...new Set(decoded.filter(r=>r.type.startsWith('message:')).map(r=>r.data.messageId))];
  const current=new Map();
  // D1 permits at most 100 bound parameters per statement.
  for(let i=0;i<ids.length;i+=50){
    const part=ids.slice(i,i+50);
    for(const m of await views(db,await db.all('SELECT * FROM messages WHERE id IN ('+words(part)+')',...part)))current.set(m._id,m);
  }
  return json({cursor:next,events:decoded.map(r=>r.type.startsWith('message:')?{type:r.type,data:current.get(r.data.messageId)}:r).filter(r=>r.data),online:online.map(r=>r.id)});
}
async function handleApi(req,env,url){
  const db=database(env),path=url.pathname.replace(/\/$/,''),p=path.split('/').slice(2),method=req.method;
  if(method!=='GET'&&method!=='HEAD'){
    const origin=req.headers.get('Origin');
    if(origin!==url.origin || req.headers.get('Sec-Fetch-Site')==='cross-site')fail(403,'Invalid request origin.');
  }
  if(path==='/api/health'&&method==='GET')return json({status:'ok',service:'NexChat',transport:'sync'});
  if(p[0]==='auth'&&['register','login'].includes(p[1])&&method==='POST'){
    if(!env.NEXCHAT_PASSWORD_PEPPER)fail(503,'Sign-in is temporarily unavailable.');
    const b=await parse(req),email=emailOf(b.email),pw=b.password;
    if(typeof pw!=='string'||pw.length<1||encoder.encode(pw).length>128)fail(400,'Invalid password.');
    const ip=req.headers.get('CF-Connecting-IP')||'unknown';
    const ipKey=await sha(ip),emailKey=await sha(email);
    await rate(db,'auth:ip:'+ipKey,30,15*60000);
    await rate(db,'auth:email:'+emailKey,12,15*60000);
    await db.run('DELETE FROM rate_limits WHERE expires_at<=?',Date.now());
    if(p[1]==='register'){
      const name=str(b.name,2,60,'Name');if(pw.length<12)fail(400,'Use a password of at least 12 characters.');
      const salt=random(16),hash=await passwordHash(pw,salt,env.NEXCHAT_PASSWORD_PEPPER),created=now(),uid=id();
      const result=await db.run('INSERT OR IGNORE INTO users(id,name,email,password_hash,salt,created_at) VALUES(?,?,?,?,?,?)',uid,name,email,hash,salt,created);
      if(!result.meta.changes)fail(409,'An account with this email already exists. Sign in instead.');
      return startSession(db,{id:uid,name,email,bio:'',created_at:created},req,201);
    }
    const u=await db.one('SELECT * FROM users WHERE email=?',email);
    const hash=await passwordHash(pw,u?.salt||'00000000000000000000000000000000',env.NEXCHAT_PASSWORD_PEPPER);
    if(!u||!equal(hash,u.password_hash))fail(401,'Invalid email or password.');
    return startSession(db,u,req,200);
  }
  if(path==='/api/auth/logout'&&method==='POST'){
    const t=tokenOf(req);if(t)await db.run('DELETE FROM sessions WHERE digest=?',await sha(t));return empty({'Set-Cookie':cookie('',0)});
  }
  const me=await session(db,req),uid=me.id;
  if(method!=='GET'&&method!=='HEAD'){await rate(db,'write:'+uid,180,60000);if(Math.random()<0.01){await db.batch([db.stmt('DELETE FROM events WHERE created_at<?',Date.now()-DAY),db.stmt('DELETE FROM rate_limits WHERE expires_at<?',Date.now())]);}}
  if(path==='/api/auth/me'){
    if(method==='GET')return json(ownUser(me));
    if(method==='PATCH'){const b=await parse(req),name=str(b.name,2,60,'Name'),bio=str(b.bio??'',0,160,'Bio');await db.run('UPDATE users SET name=?,bio=? WHERE id=?',name,bio,uid);return json(ownUser({...me,name,bio}));}
  }
  if(path==='/api/users'&&method==='GET')return json(await findUsers(db,uid,url.searchParams.get('q')));
  if(path==='/api/sync'&&method==='GET')return sync(db,uid,url);
  if(path==='/api/typing'&&method==='POST'){
    const b=await parse(req);await memberRoom(db,b.room,uid);if(typeof b.active!=='boolean')fail(400,'Invalid typing state.');
    await event(db,b.room,'typing',{room:b.room,user:uid,name:me.name,active:b.active});return empty();
  }
  if(p[0]==='rooms'){
    if(p.length===1&&method==='GET'){
      const rooms=await db.all('SELECT r.* FROM rooms r JOIN members m ON m.room_id=r.id WHERE m.user_id=? ORDER BY r.updated_at DESC LIMIT 90',uid);
      return json(await roomViews(db,rooms,uid));
    }
    if(p[1]==='discover'&&method==='GET'){
      const rows=await db.all("SELECT r.id,r.name,r.description,COUNT(m.user_id) AS count,MAX(CASE WHEN m.user_id=? THEN 1 ELSE 0 END) AS joined FROM rooms r LEFT JOIN members m ON m.room_id=r.id WHERE r.kind='public' AND r.name LIKE ? ESCAPE '\\' GROUP BY r.id ORDER BY r.updated_at DESC LIMIT 100",uid,like(str(url.searchParams.get('q')||'',0,60,'Search')));
      return json(rows.map(r=>({_id:r.id,name:r.name,description:r.description,count:r.count,joined:!!r.joined})));
    }
    if(p[1]==='direct'&&method==='POST'){
      const b=await parse(req),other=validId(b.userId);if(other===uid)fail(400,'Choose another person.');if(!await db.one('SELECT id FROM users WHERE id=?',other))fail(404,'Person not found.');
      const key=[uid,other].sort().join(':'),rid=id(),created=now();
      await db.batch([db.stmt('INSERT OR IGNORE INTO rooms(id,name,kind,creator,updated_at,direct_key) VALUES(?,?,?,?,?,?)',rid,'','direct',uid,created,key),... [uid,other].map(a=>db.stmt('INSERT OR IGNORE INTO members(room_id,user_id) SELECT id,? FROM rooms WHERE direct_key=?',a,key))]);
      const r=await db.one('SELECT * FROM rooms WHERE direct_key=?',key);await event(db,r.id,'room:changed',{room:r.id});return json(await roomView(db,r,uid));
    }
    if(p.length===1&&method==='POST'){
      const b=await parse(req),name=str(b.name,2,60,'Conversation name'),kind=b.kind;
      if(!['group','public'].includes(kind)||name.startsWith('dm:'))fail(400,'Choose a valid group or public channel.');
      const others=kind==='group'?await membersOf(db,b.members||[],uid):[];if(kind==='group'&&!others.length)fail(400,'Choose at least one other person.');
      const rid=id(),r={id:rid,name,kind,creator:uid,description:str(b.description??'',0,160,'Description'),updated_at:now()};
      await db.batch([db.stmt('INSERT INTO rooms(id,name,kind,description,creator,updated_at) VALUES(?,?,?,?,?,?)',r.id,r.name,r.kind,r.description,r.creator,r.updated_at),...[uid,...others].map(a=>db.stmt('INSERT INTO members(room_id,user_id) VALUES(?,?)',rid,a)),eventStmt(db,rid,'room:changed',{room:rid})]);return json(await roomView(db,r,uid),201);
    }
    if(p[1]&&p[2]==='join'&&method==='POST'){
      const rid=validId(p[1]),r=await db.one("SELECT * FROM rooms WHERE id=? AND kind='public'",rid);if(!r)fail(404,'Public channel not found.');
      await db.batch([db.stmt('INSERT OR IGNORE INTO members(room_id,user_id) VALUES(?,?)',rid,uid),eventStmt(db,rid,'room:changed',{room:rid})]);return json(await roomView(db,r,uid));
    }
    const r=await memberRoom(db,p[1],uid),rid=r.id;
    if(p.length===2&&method==='GET')return json(await roomView(db,r,uid));
    if(p[2]==='invite'&&method==='POST'){
      if(r.kind!=='group'||r.creator!==uid)fail(403,'Only the group creator can invite.');
      const b=await parse(req),others=await membersOf(db,b.members,uid),current=(await db.all('SELECT user_id FROM members WHERE room_id=?',rid)).map(m=>m.user_id);
      if(new Set([...current,...others]).size>30)fail(400,'Groups support up to 30 members.');
      await db.batch([...others.map(a=>db.stmt('INSERT OR IGNORE INTO members(room_id,user_id) SELECT ?,? WHERE (SELECT COUNT(*) FROM members WHERE room_id=?)<30',rid,a,rid)),eventStmt(db,rid,'room:changed',{room:rid})]);return json(await roomView(db,r,uid));
    }
    if(p[2]==='leave'&&method==='POST'){
      if(r.kind==='direct'||r.creator===uid)fail(400,'You cannot leave this conversation.');
      await db.batch([db.stmt('DELETE FROM members WHERE room_id=? AND user_id=?',rid,uid),eventStmt(db,rid,'room:changed',{room:rid})]);return empty();
    }
    if(p[2]==='read'&&method==='POST'){
      const b=await parse(req),m=await messageBy(db,rid,b.messageId);
      const result=await db.run('UPDATE members SET read_at=? WHERE room_id=? AND user_id=? AND (read_at IS NULL OR read_at<?)',m.created_at,rid,uid,m.created_at);
      if(result.meta.changes)await event(db,rid,'room:read',{room:rid,user:uid,at:m.created_at});return empty();
    }
  }
  if(p[0]==='messages'){
    const r=await memberRoom(db,p[1],uid),rid=r.id;
    if(p.length===2&&method==='GET'){
      const filters=['room_id=?'],args=[rid],before=url.searchParams.get('before'),q=url.searchParams.get('q');
      if(before){filters.push('id<?');args.push(validId(before));}if(q!==null){filters.push("text LIKE ? ESCAPE '\\' AND deleted_at IS NULL");args.push(like(str(q,1,100,'Search')));}
      const results=await db.all('SELECT * FROM messages WHERE '+filters.join(' AND ')+' ORDER BY id DESC LIMIT 51',...args);
      return json({messages:await views(db,results.slice(0,50).reverse()),hasMore:results.length>50});
    }
    if(p.length===2&&method==='POST'){
      const b=await parse(req),text=str(b.text??'',0,4000,'Message'),clientId=str(b.clientId,8,80,'Message key');
      if(!/^[A-Za-z0-9_-]+$/.test(clientId))fail(400,'Invalid message key.');
      const key=[rid,uid,clientId];let m=await db.one('SELECT * FROM messages WHERE room_id=? AND sender=? AND client_id=?',...key);
      if(m)return json((await views(db,[m]))[0]);
      const file=attachment(b.attachment);if(!text&&!file)fail(400,'Write a message or attach a file.');
      let reply=null;if(b.replyTo){const target=await messageBy(db,rid,b.replyTo);if(target.deleted_at)fail(400,'Reply target not found.');reply=target.id;}
      const mid=id(),time=now(),fileKey=file?'attachments/'+rid+'/'+mid:null;
      if(file)await env.BUCKET.put(fileKey,file.data);
      // Persist the event and message in the same atomic D1 batch, making
      // retry idempotent even when acknowledgement is lost.
      const data={id:mid,room_id:rid,sender:uid,sender_name:me.name,text,client_id:clientId,reply_to:reply,created_at:time,updated_at:time,attachment_name:file?.name||null,attachment_size:file?.size||null};
      let result;
      try{result=await db.batch([
        db.stmt('INSERT OR IGNORE INTO messages(id,room_id,sender,sender_name,text,client_id,reply_to,created_at,updated_at,attachment_name,attachment_size,attachment_key) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM members WHERE room_id=? AND user_id=?)',mid,rid,uid,me.name,text,clientId,reply,time,time,file?.name||null,file?.size||null,fileKey,rid,uid),
        db.stmt('UPDATE rooms SET updated_at=MAX(updated_at,?) WHERE id=? AND EXISTS(SELECT 1 FROM messages WHERE id=?)',time,rid,mid),
        db.stmt('INSERT INTO events(room_id,type,payload,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM messages WHERE id=?)',rid,'message:new',JSON.stringify({messageId:mid}),Date.now(),mid)
      ]);}catch(e){if(file)await env.BUCKET.delete(fileKey);throw e;}
      if(result[0].meta.changes)return json(messageView(data),201);
      if(file)await env.BUCKET.delete(fileKey);
      m=await db.one('SELECT * FROM messages WHERE room_id=? AND sender=? AND client_id=?',...key);
      if(!m)fail(404,'Conversation not found.');return json((await views(db,[m]))[0]);
    }
    const m=await messageBy(db,rid,p[2]);
    if(p[3]==='attachment'&&method==='GET'){
      if(!m.attachment_key||m.deleted_at)fail(404,'Attachment not found.');
      const object=await env.BUCKET.get(m.attachment_key);if(!object)fail(404,'Attachment not found.');
      return new Response(object.body,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(m.attachment_name)}});
    }
    if(m.deleted_at)fail(404,'Message has been deleted.');
    if(p.length===3&&['PATCH','DELETE'].includes(method)){
      if(m.sender!==uid)fail(403,'You can only change your messages.');
      if(method==='PATCH'){const b=await parse(req),text=str(b.text,m.attachment_name?0:1,4000,'Message'),time=now();await db.run('UPDATE messages SET text=?,edited_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL',text,time,time,m.id);}
      else {const time=now();await db.batch([db.stmt("UPDATE messages SET text='',deleted_at=?,updated_at=?,attachment_name=NULL,attachment_size=NULL,attachment_key=NULL,reply_to=NULL WHERE id=?",time,time,m.id),db.stmt('DELETE FROM reactions WHERE message_id=?',m.id)]);if(m.attachment_key)await env.BUCKET.delete(m.attachment_key);}
      const view=(await views(db,[await messageBy(db,rid,m.id)]))[0];await event(db,rid,'message:update',{messageId:m.id});return json(view);
    }
    if(p[3]==='reaction'&&method==='PUT'){
      const b=await parse(req);if(!EMOJIS.includes(b.emoji)||typeof b.active!=='boolean')fail(400,'Invalid reaction.');
      if(b.active)await db.run('INSERT OR IGNORE INTO reactions(message_id,user_id,emoji) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM messages WHERE id=? AND deleted_at IS NULL)',m.id,uid,b.emoji,m.id);
      else await db.run('DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?',m.id,uid,b.emoji);
      const view=(await views(db,[await messageBy(db,rid,m.id)]))[0];await event(db,rid,'message:update',{messageId:m.id});return json(view);
    }
  }
  fail(404,'Not found.');
}
export async function apiFetch(req,env){
  try{return await handleApi(req,env,new URL(req.url));}
  catch(err){if(!err.status)console.error('NexChat API error',err.message);return json({message:err.status?err.message:'Something went wrong. Please try again.'},err.status||500);}
}
export default {fetch(req,env){
  const url=new URL(req.url);
  if(url.pathname.startsWith('/api/'))return apiFetch(req,env);
  if(req.method!=='GET'&&req.method!=='HEAD')return json({message:'Not found.'},404);
  // BUILD_ASSETS is attached by the deterministic cloud build script.
  const asset=BUILD_ASSETS[url.pathname]||(!url.pathname.startsWith('/assets/')?BUILD_ASSETS['/index.html']:null);
  if(!asset)return new Response('Not found',{status:404,headers});
  return new Response(req.method==='HEAD'?null:asset.body,{headers:{...headers,'Content-Type':asset.type,'Cache-Control':url.pathname.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
}};
