// The hosted version uses lightweight incremental HTTP sync because the
// edge runtime does not run a persistent Socket.IO server. Local MERN builds
// still use real Socket.IO. Optimistic sends remain immediate in both.
class HostedSocket {
  listeners = new Map();
  connected = false;
  active = false;
  generation = 0;
  timer = null;
  cursor = null;
  on(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);return this;}
  off(type,fn){this.listeners.get(type)?.delete(fn);return this;}
  dispatch(type,data){for(const fn of this.listeners.get(type)||[])fn(data);}
  connect(){if(this.active)return;this.active=true;this.cursor=null;this.poll(++this.generation);}
  disconnect(){this.active=false;this.generation++;clearTimeout(this.timer);this.controller?.abort();if(this.connected){this.connected=false;this.dispatch('disconnect');}}
  async poll(generation){
    if(!this.active||generation!==this.generation)return;
    this.controller=new AbortController();
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(12000)]);
    let wait=1500;
    try{
      const qs=this.cursor===null?'':'?cursor='+this.cursor;
      const response=await fetch('/api/sync'+qs,{credentials:'same-origin',cache:'no-store',signal});
      if(generation!==this.generation)return;
      if(response.status===401){this.connected=false;this.active=false;this.dispatch('connect_error',new Error('Unauthorized'));return;}
      if(!response.ok)throw new Error('Sync unavailable');
      const result=await response.json();
      if(generation!==this.generation)return;
      this.cursor=result.cursor;
      if(!this.connected||result.reset){this.connected=true;this.dispatch('connect');}
      this.dispatch('presence',result.online);
      for(const event of result.events)this.dispatch(event.type,event.data);
      wait=result.events.length>=250?50:document.hidden?10000:1500;
    }catch(error){
      if(generation!==this.generation)return;
      if(this.connected){this.connected=false;this.dispatch('disconnect');}
      wait=4000;
    }finally{
      if(this.active&&generation===this.generation)this.timer=setTimeout(()=>this.poll(generation),wait);
    }
  }
  emit(type,data){
    if(type==='typing'&&this.connected)fetch('/api/typing',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(data),signal:AbortSignal.timeout(5000)}).catch(()=>{});
  }
}
export default HostedSocket;
