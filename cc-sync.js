
(function(){
  const SUPABASE_URL = 'https://mvjqfdlnjertvkrzigpp.supabase.co';
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12anFmZGxuamVydHZrcnppZ3BwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0OTAwNzIsImV4cCI6MjExMzA2NjA3Mn0.32js9NcLwYSnEdFsJTsaotgGm9jjyOrID0XwPK8YARs';
  const TABLE = 'cc_json_files';
  const DB_NAME = 'character_craft_5e';
  const DB_VERSION = 2;
  const STORE = 'json_files';
  const POLL_MS = 10000;
  const DEVICE = localStorage.getItem('cc_device_id') || (function(){ const id='dev_'+Math.random().toString(36).slice(2)+Date.now(); localStorage.setItem('cc_device_id',id); return id; })();
  let lastPush = {}; // name -> updated_at we last pushed/saw
  let applyingRemote = false;
  let ready = false;

  function headers(extra){
    return Object.assign({'apikey':SUPABASE_KEY,'Authorization':'Bearer '+SUPABASE_KEY,'Content-Type':'application/json'}, extra||{});
  }

  async function sbGetAll(){
    const r = await fetch(SUPABASE_URL + '/rest/v1/' + TABLE + '?select=name,content,updated_at', {headers: headers()});
    if(!r.ok) throw new Error('sb get '+r.status);
    return await r.json();
  }
  async function sbUpsert(name, content){
    const body = {name:name, content:content, updated_at: new Date().toISOString(), device: DEVICE};
    const r = await fetch(SUPABASE_URL + '/rest/v1/' + TABLE + '?on_conflict=name', {
      method:'POST', headers: headers({'Prefer':'resolution=merge-duplicates,return=representation'}), body: JSON.stringify(body)
    });
    if(!r.ok) throw new Error('sb upsert '+r.status+' '+await r.text());
    const rows = await r.json();
    if(rows && rows[0]) lastPush[name] = rows[0].updated_at;
    return rows;
  }

  function openDb(){
    return new Promise((res,rej)=>{
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function(){}; // don't create schema; app does it
      req.onsuccess = ()=>res(req.result);
      req.onerror = ()=>rej(req.error);
    });
  }
  function idbGetAll(db){
    return new Promise((res,rej)=>{
      const tx = db.transaction(STORE,'readonly');
      const st = tx.objectStore(STORE);
      const req = st.getAllKeys();
      const req2 = st.getAll();
      let keys, vals;
      req.onsuccess = ()=>{ keys=req.result; };
      req2.onsuccess = ()=>{ vals=req2.result; };
      tx.oncomplete = ()=>{
        const out = {};
        (keys||[]).forEach((k,i)=>{ out[k]=vals[i]; });
        res(out);
      };
      tx.onerror = ()=>rej(tx.error);
    });
  }
  function idbPut(db, name, value){
    return new Promise((res,rej)=>{
      const tx = db.transaction(STORE,'readwrite');
      tx.objectStore(STORE).put(value, name);
      tx.oncomplete = ()=>res();
      tx.onerror = ()=>rej(tx.error);
    });
  }

  function toStorable(content){
    // content comes from supabase as text; IDB stored strings
    return content;
  }

  async function initialSync(){
    try{
      const db = await openDb();
      const local = await idbGetAll(db);
      let remote = [];
      try { remote = await sbGetAll(); } catch(e){ console.warn('[cc-sync] remote fetch failed', e); }
      const remoteMap = {};
      remote.forEach(r=>{ remoteMap[r.name]=r; lastPush[r.name]=r.updated_at; });

      // push local-only to remote
      for(const name of Object.keys(local)){
        if(!remoteMap[name]){
          try {
            const content = typeof local[name] === 'string' ? local[name] : JSON.stringify(local[name]);
            await sbUpsert(name, content);
            console.log('[cc-sync] pushed local->remote', name);
          } catch(e){ console.warn('[cc-sync] push failed', name, e); }
        }
      }
      // pull remote into local (remote wins if local missing or we want consistency across browsers)
      let changed = false;
      for(const r of remote){
        const localVal = local[r.name];
        const localStr = typeof localVal === 'string' ? localVal : (localVal==null?null:JSON.stringify(localVal));
        if(localStr == null){
          await idbPut(db, r.name, r.content);
          changed = true;
          console.log('[cc-sync] pulled remote->local (new)', r.name);
        } else if(localStr !== r.content && r.content != null){
          // conflict: prefer remote if we don't have a local edit timestamp newer than remote
          // Simple rule: on startup, prefer remote for consistency across browsers
          // but keep a backup in localStorage
          try { localStorage.setItem('cc_backup_'+r.name, localStr); } catch(e){}
          await idbPut(db, r.name, r.content);
          changed = true;
          console.log('[cc-sync] pulled remote->local (update)', r.name);
        } else {
          // same
        }
      }
      db.close();
      // mark that we've synced so we don't loop reloads
      const syncMarker = 'cc_last_sync';
      const last = sessionStorage.getItem(syncMarker);
      if(changed && !last){
        sessionStorage.setItem(syncMarker, String(Date.now()));
        console.log('[cc-sync] remote data applied, reloading to pick up changes');
        location.reload();
        return false;
      }
      sessionStorage.setItem(syncMarker, String(Date.now()));
      return true;
    } catch(e){
      console.warn('[cc-sync] initial sync error', e);
      return true; // allow app to continue
    }
  }

  async function pushLocalChanges(){
    if(applyingRemote) return;
    try{
      const db = await openDb();
      const local = await idbGetAll(db);
      db.close();
      for(const name of Object.keys(local)){
        const content = typeof local[name] === 'string' ? local[name] : JSON.stringify(local[name]);
        const key = 'cc_pushed_hash_' + name;
        // simple hash to avoid redundant pushes
        let hash = 0; for(let i=0;i<content.length;i++){ hash = ((hash<<5)-hash) + content.charCodeAt(i); hash |= 0; }
        const sig = hash + ':' + content.length;
        if(localStorage.getItem(key) === sig) continue;
        try {
          await sbUpsert(name, content);
          localStorage.setItem(key, sig);
          console.log('[cc-sync] pushed change', name);
        } catch(e){ console.warn('[cc-sync] push change failed', name, e); }
      }
    } catch(e){ console.warn('[cc-sync] pushLocalChanges error', e); }
  }

  async function pollRemote(){
    if(applyingRemote) return;
    try{
      const remote = await sbGetAll();
      const db = await openDb();
      const local = await idbGetAll(db);
      let changed = false;
      for(const r of remote){
        const prev = lastPush[r.name];
        if(prev === r.updated_at) continue;
        const localVal = local[r.name];
        const localStr = typeof localVal === 'string' ? localVal : (localVal==null?null:JSON.stringify(localVal));
        if(localStr !== r.content && r.content != null){
          // check if local changed since we last pushed
          const key = 'cc_pushed_hash_' + r.name;
          let hash = 0; for(let i=0;i<(localStr||'').length;i++){ hash = ((hash<<5)-hash) + (localStr||'').charCodeAt(i); hash |= 0; }
          const sig = hash + ':' + (localStr||'').length;
          const lastSig = localStorage.getItem(key);
          const localWasPushed = (lastSig === sig) || localStr == null;
          if(localWasPushed){
            applyingRemote = true;
            await idbPut(db, r.name, r.content);
            // update hash so we don't push it back
            let hash2 = 0; const c=r.content; for(let i=0;i<c.length;i++){ hash2 = ((hash2<<5)-hash2) + c.charCodeAt(i); hash2 |= 0; }
            localStorage.setItem(key, hash2 + ':' + c.length);
            lastPush[r.name] = r.updated_at;
            changed = true;
            console.log('[cc-sync] polled remote change', r.name);
            applyingRemote = false;
          } else {
            // local also changed - remote wins for consistency (simpler)
            applyingRemote = true;
            try { localStorage.setItem('cc_conflict_'+r.name, localStr); } catch(e){}
            await idbPut(db, r.name, r.content);
            let hash2 = 0; const c=r.content; for(let i=0;i<c.length;i++){ hash2 = ((hash2<<5)-hash2) + c.charCodeAt(i); hash2 |= 0; }
            localStorage.setItem(key, hash2 + ':' + c.length);
            lastPush[r.name] = r.updated_at;
            changed = true;
            applyingRemote = false;
          }
        } else {
          lastPush[r.name] = r.updated_at;
        }
      }
      db.close();
      if(changed){
        // show a small non-intrusive banner
        showSyncNotice();
      }
    } catch(e){ /* silent */ }
  }

  function showSyncNotice(){
    if(document.getElementById('cc-sync-notice')) return;
    const d = document.createElement('div');
    d.id='cc-sync-notice';
    d.style.cssText='position:fixed;bottom:16px;right:16px;background:#2e7d32;color:#fff;padding:12px 16px;border-radius:8px;font:14px sans-serif;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,.4);cursor:pointer';
    d.textContent='Character data synced from another browser. Click to reload.';
    d.onclick=()=>location.reload();
    document.body.appendChild(d);
    setTimeout(()=>{ if(d.parentNode){ d.textContent='Character data synced. Reload to see changes.'; } }, 1000);
  }

  // hook IDB writes to trigger push
  function hookIDB(){
    const origPut = IDBObjectStore.prototype.put;
    const origAdd = IDBObjectStore.prototype.add;
    const origDelete = IDBObjectStore.prototype.delete;
    const origClear = IDBObjectStore.prototype.clear;
    function schedulePush(){ if(ready && !applyingRemote) { clearTimeout(window.__ccPushTimer); window.__ccPushTimer = setTimeout(pushLocalChanges, 1500); } }
    IDBObjectStore.prototype.put = function(){ const r = origPut.apply(this, arguments); try{ if(this.objectStore && this.objectStore.name===STORE || this.name===STORE) schedulePush(); }catch(e){} return r; };
    IDBObjectStore.prototype.add = function(){ const r = origAdd.apply(this, arguments); try{ if(this.objectStore && this.objectStore.name===STORE || this.name===STORE) schedulePush(); }catch(e){} return r; };
    IDBObjectStore.prototype.delete = function(){ const r = origDelete.apply(this, arguments); try{ if(this.objectStore && this.objectStore.name===STORE || this.name===STORE) schedulePush(); }catch(e){} return r; };
    IDBObjectStore.prototype.clear = function(){ const r = origClear.apply(this, arguments); try{ schedulePush(); }catch(e){} return r; };
  }

  async function start(){
    hookIDB();
    const ok = await initialSync();
    if(!ok) return false; // reloading
    ready = true;
    // initial push of any local-only data
    setTimeout(pushLocalChanges, 2000);
    setInterval(pollRemote, POLL_MS);
    setInterval(pushLocalChanges, 15000);
    return true;
  }

  window.__ccSyncReady = start().catch((e)=>{ console.warn('[cc-sync] start failed', e); return true; });
})();
