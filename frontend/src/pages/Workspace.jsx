import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, CheckCheck, Compass, Download, Ellipsis, File, Hash, Info, LogOut, MessageCircle, MessageSquarePlus, Moon, Paperclip, Pencil, Plus, Reply, Search, Send, Settings, Smile, Sun, Trash2, Users, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { api } from "../api";
import socket from "../socket";

const EMOJIS = ["👍", "❤️", "😂", "🎉", "🔥", "😮"];
const colors = ["#9ed4c6","#a6b4e6","#e9b8a1","#c7b5e6","#e8d591","#aacbe6"];
const same = (a,b) => String(a) === String(b);
const otherOf = (room, me) => room?.members?.find(m => !same(m._id,me));
const titleOf = (room, me) => room?.kind === "direct" ? otherOf(room,me)?.name || "Direct message" : room?.name || "Conversation";
const time = value => value ? new Date(value).toLocaleTimeString([], { hour:"numeric", minute:"2-digit" }) : "";
const date = value => new Date(value).toLocaleDateString([], { weekday:"short", month:"short", day:"numeric" });
const preview = m => !m ? "No messages yet" : m.deletedAt ? "Message deleted" : m.text || (m.attachment ? "📎 " + m.attachment.name : "");
const uniq = messages => {
  const map=new Map();
  for(const m of messages){const existing=map.get(m._id);if(!existing||new Date(m.updatedAt||m.createdAt)>=new Date(existing.updatedAt||existing.createdAt))map.set(m._id,m);}
  return [...map.values()].sort((a,b)=>a._id.localeCompare(b._id));
};
const sizeLabel = n => n < 1024 ? n+" B" : n < 1024*1024 ? Math.round(n/1024)+" KB" : (n/1024/1024).toFixed(1)+" MB";
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,"0")).join("");
function Avatar({ name = "?", kind = "direct", online = false, large = false }) {
  const letters = name.trim().split(/\s+/).slice(0,2).map(p=>p[0]?.toUpperCase()).join("") || "?";
  return <span className={"avatar "+(large?"large ":"")+(kind!=="direct"?"group-avatar":"")} style={{"--avatar":colors[[...name].reduce((n,c)=>n+c.charCodeAt(0),0)%colors.length]}}>
    {kind==="public"?<Hash size={large?30:21}/>:kind==="group"?<Users size={large?28:20}/>:letters}
    {online&&<i className="status-dot"/>}
  </span>;
}
function IconBtn({ label, onClick, children, disabled, className="" }) {
  return <button type="button" className={"icon-btn "+className} title={label} aria-label={label} onClick={onClick} disabled={disabled}>{children}</button>;
}
function Modal({ title, children, close }) {
  const ref=useRef(null);
  useEffect(()=>{
    const previous=document.activeElement;
    ref.current?.focus();
    const key=e=>{
      if(e.key==="Escape") close();
      if(e.key==="Tab"){
        const list=[...ref.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], select')];
        if(!list.length) return;
        if(e.shiftKey && (document.activeElement===list[0]||document.activeElement===ref.current)){e.preventDefault();list.at(-1).focus();}
        else if(!e.shiftKey && document.activeElement===list.at(-1)){e.preventDefault();list[0].focus();}
      }
    };
    document.addEventListener("keydown",key);
    return ()=>{document.removeEventListener("keydown",key);previous?.focus();};
  },[close]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}><header><h2>{title}</h2><IconBtn label="Close" onClick={close}><X size={20}/></IconBtn></header>{children}</section></div>;
}
function CreateDialog({ mode, room, me, close, done }) {
  const [tab,setTab]=useState(mode==="invite"?"invite":mode==="discover"?"discover":"direct");
  const [q,setQ]=useState("");
  const [results,setResults]=useState([]);
  const [selected,setSelected]=useState([]);
  const [name,setName]=useState("");
  const [description,setDescription]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState("");
  useEffect(()=>{
    if(tab==="public") return;
    let live=true; setLoading(true); setErr(""); setResults([]);
    const handle=setTimeout(async()=>{
      try{
        const data=await api((tab==="discover"?"/rooms/discover":"/users")+"?q="+encodeURIComponent(q));
        if(live) setResults(tab==="invite"?data.filter(u=>!room.members.some(m=>same(m._id,u._id))):data);
      }catch(e){if(live)setErr(e.message)}finally{if(live)setLoading(false)}
    },220);
    return()=>{live=false;clearTimeout(handle)};
  },[q,tab,room]);
  async function run(path, body) {
    setBusy(true);setErr("");
    try { done(await api(path,{method:"POST",body})); } catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  function toggle(person){setSelected(v=>v.some(u=>same(u._id,person._id))?v.filter(u=>!same(u._id,person._id)):[...v,person]);}
  const personPicker=tab==="direct"||tab==="group"||tab==="invite";
  return <Modal title={tab==="invite"?"Invite members":tab==="discover"?"Discover channels":"New conversation"} close={close}>
    {mode==="new"&&<div className="tabs">{[["direct","Direct"],["group","Private group"],["public","Public channel"]].map(([key,label])=><button key={key} className={tab===key?"active":""} onClick={()=>{setTab(key);setSelected([]);setQ("");setErr("")}}>{label}</button>)}</div>}
    {(tab==="group"||tab==="public")&&<div className="stack-fields"><label>Name<input value={name} maxLength={60} onChange={e=>setName(e.target.value)} placeholder={tab==="group"?"e.g. Weekend crew":"e.g. Design community"}/></label><label>Description<input value={description} maxLength={160} onChange={e=>setDescription(e.target.value)} placeholder="Optional"/></label></div>}
    {(personPicker||tab==="discover")&&<>
      <div className="search-field"><Search size={18}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder={tab==="discover"?"Search public channels":"Search by name"}/></div>
      {selected.length>0&&<div className="chips">{selected.map(u=><button className="chip" key={u._id} onClick={()=>toggle(u)}>{u.name}<X size={14}/></button>)}</div>}
      <div className="picker">{loading?<p className="muted">Searching…</p>:results.length===0?<p className="muted">No results. {tab==="discover"?"Try creating a channel.":"Try another name."}</p>:results.map(item=><button key={item._id} disabled={busy} className="picker-row" onClick={()=>tab==="direct"?run("/rooms/direct",{userId:item._id}):tab==="discover"?run("/rooms/"+item._id+"/join",{}):toggle(item)}>
        <Avatar name={item.name} kind={tab==="discover"?"public":"direct"}/><span><strong>{item.name}</strong><small>{tab==="discover"?item.count+" members · "+(item.description||"Public channel"):(item.bio||"NexChat member")}</small></span>{tab==="direct"||tab==="discover"?<ArrowRight size={18}/>:selected.some(u=>same(u._id,item._id))?<Check size={20} className="accent"/>:<Plus size={18}/>}
      </button>)}</div>
    </>}
    {err&&<p className="error" role="alert">{err}</p>}
    {tab==="group"||tab==="public"?<button className="primary full" disabled={busy||name.trim().length<2||(tab==="group"&&!selected.length)} onClick={()=>run("/rooms",{kind:tab,name,description,members:selected.map(u=>u._id)})}>{busy?"Creating…":"Create "+(tab==="group"?"group":"channel")}</button>:tab==="invite"?<button className="primary full" disabled={busy||!selected.length} onClick={()=>run("/rooms/"+room._id+"/invite",{members:selected.map(u=>u._id)})}>Invite {selected.length||""} {selected.length===1?"person":"people"}</button>:null}
  </Modal>;
}
function Profile({ close, user, update, logout, theme, toggleTheme }) {
  const [name,setName]=useState(user.name),[bio,setBio]=useState(user.bio||""),[busy,setBusy]=useState(false),[err,setErr]=useState("");
  return <Modal title="Profile & settings" close={close}><div className="profile-intro"><Avatar name={user.name} large/><div><strong>{user.name}</strong><p>{user.email}</p></div></div>
    <form className="stack-fields" onSubmit={async e=>{e.preventDefault();setBusy(true);setErr("");try{await update({name,bio});close()}catch(e){setErr(e.message)}finally{setBusy(false)}}}><label>Display name<input required minLength={2} maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><label>Bio<textarea maxLength={160} value={bio} onChange={e=>setBio(e.target.value)} placeholder="Tell others about yourself"/></label>{err&&<p className="error">{err}</p>}<button className="primary full" disabled={busy}>Save profile</button></form>
    <button className="setting-row" onClick={toggleTheme}>{theme==="dark"?<Sun size={19}/>:<Moon size={19}/>} {theme==="dark"?"Light appearance":"Dark appearance"}</button>
    <button className="setting-row danger" onClick={async()=>{setBusy(true);try{await logout()}catch(e){setErr(e.message);setBusy(false)}}} disabled={busy}><LogOut size={19}/> Sign out</button>
  </Modal>;
}
function MessageSearch({roomId,close}) {
  const [q,setQ]=useState(""),[results,setResults]=useState([]),[err,setErr]=useState(""),[loading,setLoading]=useState(false);
  useEffect(()=>{let live=true;setResults([]);setErr("");if(!q.trim()){setLoading(false);return}setLoading(true);
    const t=setTimeout(async()=>{try{const result=await api("/messages/"+roomId+"?q="+encodeURIComponent(q.trim()));if(live)setResults(result.messages.reverse())}catch(e){if(live)setErr(e.message)}finally{if(live)setLoading(false)}},250);
    return()=>{live=false;clearTimeout(t)};
  },[q,roomId]);
  return <Modal title="Search this conversation" close={close}><div className="search-field"><Search size={18}/><input value={q} maxLength={100} onChange={e=>setQ(e.target.value)} placeholder="Find a message…"/></div><div className="picker">{err?<p className="error">{err}</p>:loading?<p className="muted">Searching…</p>:results.length?results.map(m=><article className="search-result" key={m._id}><strong>{m.senderName}</strong><small>{date(m.createdAt)} · {time(m.createdAt)}</small><p>{m.text}</p></article>):<p className="muted">{q.trim()?"No matching messages.":"Search by words in a message."}</p>}</div></Modal>;
}
function Message({ message:m, me, room, onReply,onEdit,onDelete,onReact, messages }) {
  const mine=same(m.sender,me), [menu,setMenu]=useState(false), [reacting,setReacting]=useState(false);
  const parent=messages.find(p=>same(p._id,m.replyTo));
  const reactions=EMOJIS.map(emoji=>({emoji,users:m.reactions?.filter(r=>r.emoji===emoji)||[]})).filter(r=>r.users.length);
  const seen=mine&&room.members.some(u=>!same(u._id,me)&&room.readAt?.[u._id]&&new Date(room.readAt[u._id])>=new Date(m.createdAt));
  return <article className={"message-row "+(mine?"mine":"theirs")}>
    {!mine&&<Avatar name={m.senderName}/>}
    <div className="message-content">
      <div className="message-meta">{!mine&&<strong>{m.senderName}</strong>}<time>{time(m.createdAt)}</time>{m.editedAt&&!m.deletedAt&&<span>edited</span>}{mine&&!m.deletedAt&&(seen?<CheckCheck size={15} className="accent" aria-label="Read by a participant"/>:<Check size={14} aria-label="Sent"/>)}</div>
      <div className={"bubble "+(m.deletedAt?"deleted":"")}>
        {m.replyTo&&!m.deletedAt&&<div className="quote"><strong>{parent?.senderName||"Earlier message"}</strong><span>{parent?preview(parent):"Reply to a message"}</span></div>}
        {m.deletedAt?<em>Message deleted</em>:<>{m.text&&<p>{m.text}</p>}{m.attachment&&<a className="attachment" href={"/api/messages/"+m.room+"/"+m._id+"/attachment"} download><span className="file-icon"><File size={21}/></span><span><strong>{m.attachment.name}</strong><small>{sizeLabel(m.attachment.size)}</small></span><Download size={18}/></a>}</>}
      </div>
      {reactions.length>0&&<div className="reaction-list">{reactions.map(r=><button key={r.emoji} className={r.users.some(u=>same(u.user,me))?"selected":""} onClick={()=>onReact(m,r.emoji,!r.users.some(u=>same(u.user,me)))}>{r.emoji} {r.users.length}</button>)}</div>}
    </div>
    {!m.deletedAt&&<div className="msg-actions">
      <IconBtn label="Reply" onClick={()=>onReply(m)}><Reply size={16}/></IconBtn>
      <IconBtn label="React" onClick={()=>{setReacting(v=>!v);setMenu(false)}}><Smile size={16}/></IconBtn>
      {mine&&<IconBtn label="Message options" onClick={()=>{setMenu(v=>!v);setReacting(false)}}><Ellipsis size={19}/></IconBtn>}
      {reacting&&<div className="message-menu reactions-menu">{EMOJIS.map(emoji=><button key={emoji} aria-label={"React "+emoji} onClick={()=>{onReact(m,emoji,!m.reactions?.some(r=>r.emoji===emoji&&same(r.user,me)));setReacting(false)}}>{emoji}</button>)}</div>}
      {menu&&<div className="message-menu"><button onClick={()=>{onEdit(m);setMenu(false)}}><Pencil size={15}/> Edit</button><button className="danger" onClick={()=>{onDelete(m);setMenu(false)}}><Trash2 size={15}/> Delete</button></div>}
    </div>}
  </article>;
}
export default function Workspace(){
  const {user,logout,update,restore}=useAuth(), me=user._id;
  const {roomId}=useParams(), navigate=useNavigate();
  const [rooms,setRooms]=useState([]), [loading,setLoading]=useState(true), [connected,setConnected]=useState(false), [online,setOnline]=useState([]);
  const [filter,setFilter]=useState("all"), [q,setQ]=useState(""), [modal,setModal]=useState(null), [details,setDetails]=useState(false);
  const [messages,setMessages]=useState([]), [historyLoading,setHistoryLoading]=useState(false), [more,setMore]=useState(false), [olderBusy,setOlderBusy]=useState(false);
  const [text,setText]=useState(""), [file,setFile]=useState(null), [reply,setReply]=useState(null), [editing,setEditing]=useState(null), [pending,setPending]=useState(false);
  const [error,setError]=useState(""), [typing,setTyping]=useState({}), [visible,setVisible]=useState(!document.hidden);
  const [theme,setTheme]=useState(()=>localStorage.getItem("nexchat-theme")||"light");
  const [deleteTarget,setDeleteTarget]=useState(null),[actionBusy,setActionBusy]=useState(false);
  const activeId=useRef(roomId), listSequence=useRef(0), historySeq=useRef(0), scroller=useRef(null), scrollMode=useRef("bottom"), typingTimer=useRef(null), typingTimers=useRef({}), fileInput=useRef(null), compose=useRef(null), keyRef=useRef(newKey()), pendingRef=useRef(false);
  activeId.current=roomId;
  const room=rooms.find(r=>r._id===roomId);
  const close=useCallback(()=>{setModal(null);setDeleteTarget(null)},[]);
  const showError=useCallback(e=>{if(e.status===401){restore();return;}setError(e.message||"Something went wrong.")},[restore]);
  const refreshRooms=useCallback(async()=>{
    const seq=++listSequence.current;
    try{const list=await api("/rooms");if(seq===listSequence.current)setRooms(list)}
    catch(e){if(seq===listSequence.current)showError(e)}
    finally{if(seq===listSequence.current)setLoading(false)}
  },[showError]);
  const fetchHistory=useCallback(async(id,initial=false)=>{
    if(!id)return;
    const seq=++historySeq.current;
    if(initial)setHistoryLoading(true);
    try{const result=await api("/messages/"+id);if(activeId.current!==id||seq!==historySeq.current)return;
      setMessages(prev=>uniq([...prev.filter(m=>!result.messages.length||m._id>=result.messages[0]._id),...result.messages]));setMore(result.hasMore);
    }catch(e){if(activeId.current===id&&seq===historySeq.current)showError(e)}
    finally{if(seq===historySeq.current)setHistoryLoading(false)}
  },[showError]);
  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem("nexchat-theme",theme)},[theme]);
  useEffect(()=>{const fn=()=>setVisible(!document.hidden);document.addEventListener("visibilitychange",fn);return()=>document.removeEventListener("visibilitychange",fn)},[]);
  useEffect(()=>{
    const onConnect=()=>{setConnected(true);refreshRooms();fetchHistory(activeId.current)};
    const onDisconnect=()=>{setConnected(false);setOnline([]);};
    const onConnectError=e=>{setConnected(false);if(e.message==="Unauthorized")restore();};
    const onMessage=m=>{
      if(activeId.current===m.room){
        setTyping(prev=>{const next={...prev};delete next[m.sender];return next;});
        const el=scroller.current;
        if(same(m.sender,me)||!el||el.scrollHeight-el.scrollTop-el.clientHeight<140)scrollMode.current="bottom";
        setMessages(prev=>uniq([...prev,m]));
      }
      refreshRooms();
    };
    const onUpdate=m=>{if(activeId.current===m.room)setMessages(prev=>prev.map(p=>p._id===m._id?m:p));refreshRooms()};
    const onRead=({room:id,user:reader,at})=>{setRooms(prev=>prev.map(r=>r._id===id?{...r,readAt:{...r.readAt,[reader]:at},unread:same(reader,me)&&(!r.lastMessage||new Date(at)>=new Date(r.lastMessage.createdAt))?0:r.unread}:r));};
    const onTyping=({room:id,user:sender,name,active})=>{
      if(id!==activeId.current||same(sender,me))return;
      clearTimeout(typingTimers.current[sender]);
      setTyping(prev=>{const next={...prev};active?next[sender]=name:delete next[sender];return next});
      if(active)typingTimers.current[sender]=setTimeout(()=>setTyping(prev=>{const next={...prev};delete next[sender];return next}),4000);
    };
    socket.on("connect",onConnect);socket.on("disconnect",onDisconnect);socket.on("connect_error",onConnectError);socket.on("presence",setOnline);socket.on("message:new",onMessage);socket.on("message:update",onUpdate);socket.on("room:changed",refreshRooms);socket.on("room:read",onRead);socket.on("typing",onTyping);
    refreshRooms();socket.connect();
    return()=>{socket.off("connect",onConnect);socket.off("disconnect",onDisconnect);socket.off("connect_error",onConnectError);socket.off("presence",setOnline);socket.off("message:new",onMessage);socket.off("message:update",onUpdate);socket.off("room:changed",refreshRooms);socket.off("room:read",onRead);socket.off("typing",onTyping);socket.disconnect();Object.values(typingTimers.current).forEach(clearTimeout)};
  },[me,refreshRooms,fetchHistory,restore]);
  useEffect(()=>{
    setMessages([]);setMore(false);setText("");setFile(null);setReply(null);setEditing(null);setTyping({});setError("");keyRef.current=newKey();scrollMode.current="bottom";
    if(roomId)fetchHistory(roomId,true);else{historySeq.current++;setHistoryLoading(false)}
    return()=>{clearTimeout(typingTimer.current);if(roomId&&socket.connected)socket.emit("typing",{room:roomId,active:false});Object.values(typingTimers.current).forEach(clearTimeout)};
  },[roomId,fetchHistory]);
  useLayoutEffect(()=>{const el=scroller.current;if(!el)return;if(scrollMode.current==="bottom"){el.scrollTop=el.scrollHeight;scrollMode.current=null}else if(typeof scrollMode.current==="number"){el.scrollTop=el.scrollHeight-scrollMode.current;scrollMode.current=null}},[messages,historyLoading]);
  const lastMessage=messages.at(-1);
  useEffect(()=>{
    if(visible&&roomId&&lastMessage&&!historyLoading)api("/rooms/"+roomId+"/read",{method:"POST",body:{messageId:lastMessage._id}}).catch(()=>{});
  },[roomId,lastMessage?._id,visible,historyLoading]);
  const openRoom=r=>{setModal(null);setQ("");setError("");setRooms(prev=>[r,...prev.filter(p=>p._id!==r._id)]);navigate("/chat/"+r._id);refreshRooms()};
  async function loadOlder(){
    if(olderBusy||!messages.length)return;setOlderBusy(true);const id=roomId;
    try{const result=await api("/messages/"+id+"?before="+messages[0]._id);if(activeId.current!==id)return;const el=scroller.current;if(el)scrollMode.current=el.scrollHeight-el.scrollTop;setMessages(prev=>uniq([...result.messages,...prev]));setMore(result.hasMore)}catch(e){showError(e)}finally{setOlderBusy(false)}
  }
  function changeText(value) {
    setText(value);keyRef.current=newKey();
    if(socket.connected&&roomId){socket.emit("typing",{room:roomId,active:true});clearTimeout(typingTimer.current);typingTimer.current=setTimeout(()=>socket.emit("typing",{room:roomId,active:false}),1600)}
  }
  async function chooseFile(e){
    const selected=e.target.files?.[0];e.target.value="";
    if(!selected)return;
    if(selected.size>2*1024*1024||selected.size===0){setError("Choose a non-empty file of at most 2 MB.");return}
    const selectedRoom=activeId.current;
    try{
      const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(",")[1]);r.onerror=reject;r.readAsDataURL(selected)});
      if(activeId.current===selectedRoom){setFile({name:selected.name,size:selected.size,data});keyRef.current=newKey();}
    }catch{setError("Could not read that file.")}
  }
  async function send(e){
    e?.preventDefault();
    if(pendingRef.current||(!text.trim()&&!file)||!roomId||!room)return;
    pendingRef.current=true;setPending(true);setError("");
    const id=roomId;
    try{
      const m=editing?await api("/messages/"+id+"/"+editing._id,{method:"PATCH",body:{text}}):await api("/messages/"+id,{method:"POST",body:{text,clientId:keyRef.current,replyTo:reply?._id,attachment:file?{name:file.name,data:file.data}:undefined}});
      if(activeId.current===id){scrollMode.current="bottom";setMessages(prev=>uniq([...prev,m]));setText("");setFile(null);setReply(null);setEditing(null);keyRef.current=newKey();}
      clearTimeout(typingTimer.current);if(socket.connected)socket.emit("typing",{room:id,active:false});refreshRooms();
    }catch(e){if(activeId.current===id)showError(e)}finally{pendingRef.current=false;setPending(false)}
  }
  const react=async(m,emoji,active)=>{try{const changed=await api("/messages/"+m.room+"/"+m._id+"/reaction",{method:"PUT",body:{emoji,active}});if(activeId.current===m.room)setMessages(prev=>prev.map(p=>p._id===m._id?changed:p))}catch(e){showError(e)}};
  const beginReply=m=>{if(pending)return;keyRef.current=newKey();setEditing(null);setReply(m);compose.current?.focus()};
  const beginEdit=m=>{if(pending)return;setReply(null);setFile(null);setEditing(m);setText(m.text);compose.current?.focus()};
  const cancelCompose=()=>{keyRef.current=newKey();if(editing)setText("");setReply(null);setEditing(null)};
  async function deleteMessage(){setActionBusy(true);try{const m=await api("/messages/"+deleteTarget.room+"/"+deleteTarget._id,{method:"DELETE"});if(activeId.current===m.room)setMessages(prev=>prev.map(p=>p._id===m._id?m:p));close();refreshRooms()}catch(e){showError(e)}finally{setActionBusy(false)}}
  async function leave(){setActionBusy(true);try{await api("/rooms/"+roomId+"/leave",{method:"POST"});close();navigate("/rooms");refreshRooms()}catch(e){showError(e)}finally{setActionBusy(false)}}
  const filtered=rooms.filter(r=>(filter==="all"||(filter==="unread"?r.unread>0:filter==="groups"?r.kind!=="direct":r.kind==="direct"))&&titleOf(r,me).toLowerCase().includes(q.toLowerCase())).sort((a,b)=>new Date(b.lastMessage?.createdAt||b.updatedAt)-new Date(a.lastMessage?.createdAt||a.updatedAt));
  const title=titleOf(room,me), peer=otherOf(room,me), peerOnline=peer&&online.includes(peer._id);
  const status=room?.kind==="direct"?(peerOnline?"Online":peer?.lastSeenAt?"Last seen "+date(peer.lastSeenAt)+" "+time(peer.lastSeenAt):"Offline"):room?.members?.length+" members";
  const totalUnread=rooms.reduce((n,r)=>n+r.unread,0);
  return <main className={"workspace "+(roomId?"has-room":"")+" "+(details?"show-details":"")}>
    <nav className="rail" aria-label="Workspace">
      <button className="brand-mark" aria-label="NexChat home" onClick={()=>navigate("/rooms")}><MessageCircle size={23}/></button>
      <div className="rail-top"><IconBtn label="Messages" className="rail-active" onClick={()=>{setFilter("all");navigate("/rooms")}}><MessageCircle size={23}/>{totalUnread>0&&<span className="rail-badge"/>}</IconBtn><IconBtn label="New conversation" onClick={()=>setModal("new")}><MessageSquarePlus size={22}/></IconBtn><IconBtn label="Discover public channels" onClick={()=>setModal("discover")}><Compass size={23}/></IconBtn></div>
      <div className="rail-bottom"><IconBtn label="Toggle appearance" onClick={()=>setTheme(t=>t==="dark"?"light":"dark")}>{theme==="dark"?<Sun size={21}/>:<Moon size={21}/>}</IconBtn><IconBtn label="Settings" onClick={()=>setModal("profile")}><Settings size={22}/></IconBtn><button className="rail-avatar" aria-label="Your profile" onClick={()=>setModal("profile")}><Avatar name={user.name} online={connected}/></button></div>
    </nav>
    <aside className="inbox">
      <header className="inbox-heading"><div><div className="mini-brand">NexChat</div><h1>Messages {totalUnread>0&&<span className="count">{totalUnread}</span>}</h1></div><button className="square-primary" title="New conversation" aria-label="New conversation" onClick={()=>setModal("new")}><Plus size={22}/></button></header>
      <div className="inbox-search"><div className="search-field"><Search size={18}/><input placeholder="Search conversations" aria-label="Search conversations" value={q} onChange={e=>setQ(e.target.value)}/></div></div>
      <div className="filters">{[["all","All"],["unread","Unread"],["groups","Groups"],["direct","Direct"]].map(([key,label])=><button key={key} className={filter===key?"selected":""} onClick={()=>setFilter(key)}>{label}</button>)}</div>
      <div className="conversation-list">
        {loading?<div className="list-empty"><span className="loader"/> Loading conversations…</div>:filtered.length?filtered.map(r=>{
          const name=titleOf(r,me), other=otherOf(r,me);
          return <button className={"conversation "+(r._id===roomId?"active":"")} key={r._id} onClick={()=>navigate("/chat/"+r._id)}>
            <Avatar name={name} kind={r.kind} online={r.kind==="direct"&&online.includes(other?._id)}/><span className="conversation-text"><span className="conversation-line"><strong>{name}</strong><small>{time(r.lastMessage?.createdAt)}</small></span><span className="conversation-line"><span className={"preview "+(r.unread?"unread":"")}>{r.lastMessage&&same(r.lastMessage.sender,me)?"You: ":""}{preview(r.lastMessage)}</span>{r.unread>0&&<span className="unread-badge">{r.unread>99?"99+":r.unread}</span>}</span></span>
          </button>
        }):<div className="list-empty"><MessageCircle size={30}/><strong>{q||filter!=="all"?"No matching conversations":"Your inbox is empty"}</strong><p>{q||filter!=="all"?"Try another filter.":"Start a direct message, group, or join a public channel."}</p>{!q&&filter==="all"&&<button className="secondary" onClick={()=>setModal("new")}>Start chatting</button>}</div>}
      </div>
      <footer className="inbox-footer"><span className={"connection-dot "+(connected?"online":"")}/>{connected?"Connected":"Reconnecting…"}<button onClick={()=>setModal("discover")}>Explore channels <ArrowRight size={14}/></button></footer>
    </aside>
    <section className="chat-panel">
      {room?<><header className="chat-header"><IconBtn label="Back to conversations" className="mobile-back" onClick={()=>navigate("/rooms")}><ArrowLeft size={22}/></IconBtn><Avatar name={title} kind={room.kind} online={room.kind==="direct"&&peerOnline}/><div className="chat-title"><h2>{title}</h2><span className={peerOnline&&room.kind==="direct"?"accent":""}>{status}</span></div><div className="header-actions"><IconBtn label="Search messages" onClick={()=>setModal("search")}><Search size={21}/></IconBtn><IconBtn label="Conversation information" className={details?"active-icon":""} onClick={()=>setDetails(v=>!v)}><Info size={22}/></IconBtn></div></header>
        {!connected&&<div className="connection-banner">Real-time connection interrupted. Reconnecting automatically.</div>}
        <div className="chat-scroll" ref={scroller}>
          {historyLoading?<div className="full-center"><span className="loader"/>Loading messages…</div>:<>
          {more&&<div className="load-older"><button className="secondary" disabled={olderBusy} onClick={loadOlder}>{olderBusy?"Loading…":"Load earlier messages"}</button></div>}
          {!messages.length&&<div className="chat-empty"><Avatar name={title} kind={room.kind} large/><h2>{title}</h2><p>{room.description||"This is the beginning of your conversation. Say hello!"}</p></div>}
          {messages.map((m,i)=><div key={m._id}>{(i===0||date(messages[i-1].createdAt)!==date(m.createdAt))&&<div className="date-divider"><span>{date(m.createdAt)}</span></div>}<Message message={m} me={me} room={room} messages={messages} onReply={beginReply} onEdit={beginEdit} onDelete={m=>{setDeleteTarget(m);setModal("delete")}} onReact={react}/></div>)}
          </>}
          {Object.keys(typing).length>0&&<div className="typing"><span className="typing-dots"><i/><i/><i/></span>{Object.values(typing).join(", ")} {Object.keys(typing).length===1?"is":"are"} typing</div>}
        </div>
        <footer className="composer-area">
          {error&&<div className="error inline-error" role="alert">{error}<IconBtn label="Dismiss error" onClick={()=>setError("")}><X size={15}/></IconBtn></div>}
          {(reply||editing)&&<div className="composer-preview"><div><strong>{editing?"Editing message":"Replying to "+reply.senderName}</strong><p>{preview(editing||reply)}</p></div><IconBtn label="Cancel" onClick={cancelCompose}><X size={18}/></IconBtn></div>}
          {file&&<div className="composer-preview"><File size={19}/><div><strong>{file.name}</strong><p>{sizeLabel(file.size)}</p></div><IconBtn label="Remove attachment" onClick={()=>{setFile(null);keyRef.current=newKey()}}><X size={18}/></IconBtn></div>}
          <form className="composer" onSubmit={send}><input type="file" ref={fileInput} hidden onChange={chooseFile}/><IconBtn label="Attach file (up to 2 MB)" disabled={pending||!!editing} onClick={()=>fileInput.current?.click()}><Paperclip size={22}/></IconBtn><textarea ref={compose} rows={1} maxLength={4000} aria-label="Message" placeholder={"Message "+title+"…"} disabled={pending} value={text} onChange={e=>changeText(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send()}}}/><IconBtn label="Add emoji" disabled={pending} onClick={()=>setModal("emoji")}><Smile size={22}/></IconBtn><button className="send-btn" type="submit" aria-label={editing?"Save edit":"Send message"} disabled={pending||(!text.trim()&&!file)}>{editing?<Check size={21}/>:<Send size={21}/>}</button></form>
          <div className="composer-footer"><span>Enter to send · Shift+Enter for a new line</span>{pending?<span>Sending…</span>:<span>{text.length>3500?text.length+"/4000":""}</span>}</div>
        </footer>
      </>:<div className="workspace-empty">{error&&<p className="error">{error}</p>}<div className="empty-mark"><MessageCircle size={58}/></div><h2>{roomId&&!loading?"Conversation unavailable":"Every conversation starts with a hello."}</h2><p>{roomId&&!loading?"You may not have access to this conversation.":"Choose a conversation or start something new."}</p><button className="primary" onClick={()=>roomId?navigate("/rooms"):setModal("new")}>{roomId?"Back to inbox":"New conversation"}<ArrowRight size={17}/></button></div>}
    </section>
    {room&&details&&<aside className="details"><header><h2>Conversation info</h2><IconBtn label="Close details" onClick={()=>setDetails(false)}><X size={21}/></IconBtn></header><div className="details-profile"><Avatar name={title} kind={room.kind} large online={room.kind==="direct"&&peerOnline}/><h3>{title}</h3><p>{room.kind==="direct"?peer?.bio||status:room.description||status}</p><span className="detail-tag">{room.kind==="direct"?"Direct message":room.kind==="group"?"Private group":"Public channel"}</span></div><div className="details-members"><div className="section-heading"><strong>Members ({room.members.length})</strong>{room.kind==="group"&&same(room.creator,me)&&<IconBtn label="Invite members" onClick={()=>setModal("invite")}><Plus size={18}/></IconBtn>}</div>{room.members.map(u=><div className="member" key={u._id}><Avatar name={u.name} online={online.includes(u._id)}/><div><strong>{u.name}{same(u._id,me)?" (you)":""}</strong><small>{same(u._id,room.creator)&&room.kind!=="direct"?"Creator":online.includes(u._id)?"Online":"Member"}</small></div></div>)}</div>{room.kind!=="direct"&&!same(room.creator,me)&&<button className="setting-row danger" onClick={()=>setModal("leave")}><LogOut size={18}/> Leave conversation</button>}</aside>}
    {(modal==="new"||modal==="discover"||modal==="invite")&&<CreateDialog mode={modal} room={room} me={me} close={close} done={openRoom}/>}
    {modal==="profile"&&<Profile close={close} user={user} update={update} logout={logout} theme={theme} toggleTheme={()=>setTheme(t=>t==="dark"?"light":"dark")}/>}
    {modal==="search"&&room&&<MessageSearch roomId={roomId} close={close}/>}
    {modal==="emoji"&&<Modal title="Add an emoji" close={close}><div className="emoji-grid">{["😊","😂","❤️","👍","🙌","🔥","🎉","👋","🤔","💯","🚀","✨","😎","🥳","🙏","💚"].map(e=><button key={e} onClick={()=>{changeText((text+e).slice(0,4000));close();compose.current?.focus()}}>{e}</button>)}</div></Modal>}
    {modal==="delete"&&deleteTarget&&<Modal title="Delete message?" close={close}><p>This removes the message and its attachment for everyone. This cannot be undone.</p><button className="danger-btn full" disabled={actionBusy} onClick={deleteMessage}>Delete message</button></Modal>}
    {modal==="leave"&&<Modal title="Leave this conversation?" close={close}><p>You will no longer receive messages or access its history.</p><button className="danger-btn full" disabled={actionBusy} onClick={leave}>Leave conversation</button></Modal>}
  </main>;
}
