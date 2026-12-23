const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { io: client } = require("socket.io-client");
const { createApp } = require("../server");
const Message = require("../models/Message");
let mongo, api, base, alice, bob, charlie, room, aSocket, bSocket, cSocket;
const sockets = [];
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function req(path, session, method="GET", body, extra={}) {
  const r = await fetch(base+"/api"+path,{method,headers:{...(session?{cookie:session.cookie}:{}),...(body?{"content-type":"application/json"}:{}),...extra},body:body?JSON.stringify(body):undefined});
  return {status:r.status,body:r.headers.get("content-type")?.includes("json")?await r.json():await r.arrayBuffer(),cookie:r.headers.get("set-cookie")?.split(";")[0],headers:r.headers};
}
async function register(name) {
  const result = await req("/auth/register",null,"POST",{name,email:name.toLowerCase()+"@example.test",password:"Test-password-123"});
  assert.equal(result.status,201,JSON.stringify(result.body)); assert.match(result.headers.get("set-cookie"),/HttpOnly/i);
  return {...result.body,cookie:result.cookie};
}
function connect(user) {
  const socket=client(base,{transports:["websocket"],extraHeaders:user?{Cookie:user.cookie}:{},reconnection:false,autoConnect:false});
  sockets.push(socket);
  return new Promise((resolve,reject)=>{socket.once("connect",()=>resolve(socket));socket.once("connect_error",reject);socket.connect()});
}
function event(socket,name,timeout=3000) {
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{socket.off(name,handler);reject(new Error("Missing event "+name))},timeout);const handler=value=>{clearTimeout(timer);resolve(value)};socket.once(name,handler)});
}
before(async()=>{
  mongo=await MongoMemoryServer.create({binary:{version:"7.0.24"},instance:{args:["--nounixsocket","--setParameter","diagnosticDataCollectionEnabled=false"]}});
  await mongoose.connect(mongo.getUri());
  await Promise.all(["User","Session","Room","Message"].map(name=>require("../models/"+name).init()));
  api=createApp(); await new Promise(resolve=>api.server.listen(0,"127.0.0.1",resolve));base="http://127.0.0.1:"+api.server.address().port;
});
after(async()=>{sockets.forEach(s=>s.disconnect());if(api)await new Promise(resolve=>api.io.close(resolve));await mongoose.disconnect();if(mongo)await mongo.stop()});

test("accounts, session cookie, validation, and cross-origin rejection",async()=>{
  assert.equal((await req("/rooms")).status,401);
  assert.equal((await req("/auth/register",null,"POST",{name:"X",email:"bad",password:"x"})).status,400);
  alice=await register("Alice");bob=await register("Bob");charlie=await register("Charlie");
  assert.equal((await req("/auth/me",alice)).body.name,"Alice");
  assert.equal((await req("/auth/login",null,"POST",{email:"alice@example.test",password:"wrong"})).status,401);
  assert.equal((await req("/auth/login",null,"POST",{email:"ALICE@example.test",password:"Test-password-123"})).status,200);
  assert.equal((await req("/auth/register",null,"POST",{name:"Different",email:"ALICE@example.test",password:"Test-password-123"})).status,409);
  assert.equal((await req("/auth/me",alice,"PATCH",{name:"Malicious",bio:""},{origin:"https://untrusted.invalid"})).status,403);
  const people=await req("/users?q=Bob",alice); assert.equal(people.body.length,1);assert.equal(people.body[0].name,"Bob");assert.equal(people.body[0].email,undefined);
});
test("private direct conversation and authenticated realtime connection",async()=>{
  const direct=await req("/rooms/direct",alice,"POST",{userId:bob._id});assert.equal(direct.status,200);room=direct.body;
  assert.equal((await req("/rooms/direct",bob,"POST",{userId:alice._id})).body._id,room._id);
  assert.equal((await req("/rooms",charlie)).body.length,0);
  assert.equal((await req("/messages/"+room._id,charlie)).status,404);
  assert.equal((await req("/rooms/"+room._id+"/join",charlie,"POST",{})).status,404);
  await assert.rejects(connect(null),/Unauthorized/);
  aSocket=await connect(alice);bSocket=await connect(bob);cSocket=await connect(charlie);
});
test("send persists, deduplicates and cannot spoof sender or leak to outsiders",async()=>{
  let leaked=false;cSocket.once("message:new",()=>{leaked=true});
  const realtime = event(bSocket,"message:new");
  const sent=await req("/messages/"+room._id,alice,"POST",{text:"Hello Bob!",clientId:"send-key-0001",sender:bob._id,senderName:"Bob"});
  assert.equal(sent.status,201,JSON.stringify(sent.body));assert.equal(sent.body.sender,alice._id);assert.equal(sent.body.senderName,"Alice");assert.equal((await realtime)._id,sent.body._id);
  assert.equal((await req("/messages/"+room._id,alice,"POST",{text:"Hello Bob!",clientId:"send-key-0001"})).status,200);
  assert.equal((await req("/messages/"+room._id,bob)).body.messages.length,1);
  assert.equal((await req("/messages/"+room._id,charlie,"POST",{text:"Intrusion",clientId:"send-key-0002"})).status,404);
  await wait(100);assert.equal(leaked,false);
  const bobRooms=await req("/rooms",bob);assert.equal(bobRooms.body[0].unread,1);
});
test("typing membership, replies, edits, reactions, read receipt and file download",async()=>{
  const original=(await req("/messages/"+room._id,bob)).body.messages[0];
  const typing=event(bSocket,"typing");aSocket.emit("typing",{room:room._id,active:true,user:bob._id,name:"spoof"});assert.equal((await typing).user,alice._id);
  let outsiderTyping=false;const check=()=>{outsiderTyping=true};bSocket.on("typing",check);cSocket.emit("typing",{room:room._id,active:true});await wait(150);bSocket.off("typing",check);assert.equal(outsiderTyping,false);
  const reply=await req("/messages/"+room._id,bob,"POST",{text:"Hi!",clientId:"send-key-0003",replyTo:original._id,attachment:{name:"notes.txt",data:Buffer.from("hello file").toString("base64")}});
  assert.equal(reply.status,201,JSON.stringify(reply.body));assert.equal(reply.body.replyTo,original._id);assert.equal(reply.body.attachment.data,undefined);
  const file=await req("/messages/"+room._id+"/"+reply.body._id+"/attachment",alice);assert.equal(file.status,200);assert.equal(Buffer.from(file.body).toString(),"hello file");assert.match(file.headers.get("content-disposition"),/attachment/);
  assert.equal((await req("/messages/"+room._id+"/"+reply.body._id+"/attachment",charlie)).status,404);
  assert.equal((await req("/messages/"+room._id+"/"+original._id,bob,"PATCH",{text:"Spoof"})).status,403);
  const edit=await req("/messages/"+room._id+"/"+original._id,alice,"PATCH",{text:"Hello again!"});assert.equal(edit.body.text,"Hello again!");assert.ok(edit.body.editedAt);
  const react=await req("/messages/"+room._id+"/"+original._id+"/reaction",bob,"PUT",{emoji:"👍",active:true});assert.equal(react.body.reactions.length,1);
  assert.equal((await req("/messages/"+room._id+"/"+original._id+"/reaction",bob,"PUT",{emoji:"👍",active:true})).body.reactions.length,1);
  assert.equal((await req("/messages/"+room._id+"/"+original._id+"/reaction",bob,"PUT",{emoji:"👍",active:false})).body.reactions.length,0);
  const receipt=event(aSocket,"room:read");assert.equal((await req("/rooms/"+room._id+"/read",bob,"POST",{messageId:reply.body._id})).status,204);assert.equal((await receipt).user,bob._id);
  assert.equal((await req("/rooms",bob)).body[0].unread,0);
  assert.equal((await req("/messages/"+room._id+"?q=again",bob)).body.messages[0]._id,original._id);
  assert.equal((await req("/messages/"+room._id+"?q="+encodeURIComponent(".*"),bob)).body.messages.length,0);
  const deleted=await req("/messages/"+room._id+"/"+reply.body._id,bob,"DELETE");assert.ok(deleted.body.deletedAt);assert.equal(deleted.body.attachment,null);
  assert.equal((await req("/messages/"+room._id+"/"+reply.body._id+"/attachment",alice)).status,404);
});
test("history pagination starts with latest messages and returns older page",async()=>{
  await Message.insertMany(Array.from({length:53},(_,i)=>({room:room._id,sender:alice._id,senderName:"Alice",text:"history "+i})));
  const latest=(await req("/messages/"+room._id,bob)).body;assert.equal(latest.messages.length,50);assert.equal(latest.hasMore,true);assert.equal(latest.messages.at(-1).text,"history 52");
  const older=(await req("/messages/"+room._id+"?before="+latest.messages[0]._id,bob)).body;assert.equal(older.messages.length,5);assert.equal(older.hasMore,false);
});
test("public join and private group invitations enforce membership",async()=>{
  const pub=(await req("/rooms",alice,"POST",{kind:"public",name:"Community",description:"Hello"})).body;
  assert.ok((await req("/rooms/discover",charlie)).body.some(r=>r._id===pub._id));
  assert.equal((await req("/messages/"+pub._id,charlie)).status,404);
  assert.equal((await req("/rooms/"+pub._id+"/join",charlie,"POST",{})).status,200);
  assert.equal((await req("/messages/"+pub._id,charlie)).status,200);
  const group=(await req("/rooms",alice,"POST",{kind:"group",name:"Private friends",members:[bob._id]})).body;
  assert.ok(group._id);assert.ok(!(await req("/rooms/discover",charlie)).body.some(r=>r._id===group._id));
  assert.equal((await req("/rooms/"+group._id+"/invite",bob,"POST",{members:[charlie._id]})).status,403);
  assert.equal((await req("/rooms/"+group._id+"/join",charlie,"POST",{})).status,404);
  assert.equal((await req("/rooms/"+group._id+"/invite",alice,"POST",{members:[charlie._id]})).status,200);
  assert.equal((await req("/messages/"+group._id,charlie)).status,200);
  assert.equal((await req("/rooms/"+group._id+"/leave",charlie,"POST",{})).status,204);
  assert.equal((await req("/messages/"+group._id,charlie)).status,404);
});
test("logout revokes the server session and disconnects realtime client",async()=>{
  const disconnected=event(aSocket,"disconnect");assert.equal((await req("/auth/logout",alice,"POST")).status,204);await disconnected;
  assert.equal((await req("/auth/me",alice)).status,401);
  await assert.rejects(connect(alice),/Unauthorized/);
});
