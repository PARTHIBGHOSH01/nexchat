import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Eye, EyeOff, MessageCircle, Orbit, ShieldCheck, Users, Zap } from "lucide-react";
import { useAuth } from "../context/AuthContext";
export default function Auth({ mode }) {
  const register = mode === "register";
  const passwordMin = import.meta.env.VITE_NEXCHAT_TRANSPORT === "sync" ? 12 : 8;
  const { signIn } = useAuth();
  const [name,setName] = useState("");
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [visible,setVisible] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError("");
    try { await signIn(mode, { name,email,password }); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <main className="auth-layout">
    <section className="auth-left">
      <div className="brand"><span className="brand-mark"><Orbit size={23}/></span>NexChat</div>
      <div className="auth-content">
        <div className="auth-heading"><h1>{register ? "Make room for conversation." : "Good to see you again."}</h1><p>{register ? "Create your account and start a conversation." : "Sign in to pick up where you left off."}</p></div>
        <form onSubmit={submit} className="auth-form">
          {register && <label>Display name<input required value={name} minLength={2} maxLength={60} onChange={e=>setName(e.target.value)} autoComplete="name" placeholder="Your name"/></label>}
          <label>Email<input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>
          <label>Password<div className="password-field"><input required type={visible?"text":"password"} minLength={register?passwordMin:undefined} autoComplete={register?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder={register?`At least ${passwordMin} characters`:"Enter your password"}/><button type="button" className="icon-btn" aria-label={visible?"Hide password":"Show password"} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button></div></label>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="primary auth-submit" disabled={busy}>{busy?"Please wait…":register?"Create account":"Sign in"}<ArrowRight size={18}/></button>
        </form>
        {register && <p className="muted" style={{fontSize:13,lineHeight:1.5}}>Your account stays signed in on this device for up to 30 days. Email verification and password reset are not yet available. Messages are stored on the server, not end-to-end encrypted.</p>}
        <p className="auth-switch">{register?"Already a member?":"New to NexChat?"} <Link to={register?"/login":"/register"}>{register?"Sign in":"Create an account"}</Link></p>
      </div>
      <small>© {new Date().getFullYear()} NexChat · Built by Parthib Ghosh</small>
    </section>
    <section className="auth-art">
      <div className="auth-art-inner"><div className="art-bubbles">
        <div className="art-card art-first"><span className="art-avatar"><Users size={25}/></span><div><strong>Private group</strong><p>Everyone's here. Let's get started!</p></div></div>
        <div className="art-card art-second"><span className="art-avatar mint"><MessageCircle size={25}/></span><div><strong>Direct message</strong><p>Hey! Are you free to chat?</p></div></div>
        <div className="art-card art-third"><span className="art-avatar amber"><Zap size={25}/></span><div><strong>Real-time connection</strong><p>Message delivered</p></div></div>
      </div><h2>Closer conversations.<br/>Less distance.</h2><p>Direct messages, groups and community channels in one place.</p><div className="art-foot"><ShieldCheck size={18}/> Membership-protected conversations</div></div>
    </section>
  </main>;
}
