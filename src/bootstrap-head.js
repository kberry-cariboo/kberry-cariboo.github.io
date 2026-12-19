// Bumping this invalidates the service worker's cache. build.js reads the
// literal out of this line to stamp the generated sw.js, so the worker and the
// bundle it caches can never disagree about which version they are.
//
// BUMP THIS WITH EVERY USER-VISIBLE CHANGE. It isn't decoration: it's the only
// signal an installed PWA gets that there's anything new. Leave it alone and
// the generated sw.js is byte-identical, so the browser sees no new worker,
// never runs the install/activate cycle, and never fires the controllerchange
// that reloads the open app — users sit on the old bundle indefinitely. (This
// is exactly what happened across the notification work: four rounds of
// changes all shipped under v177, and the app kept showing the old Settings
// copy after the new one was live.)
const CF_VERSION='v209';
if('serviceWorker'in navigator){
try{
  const hadController=!!navigator.serviceWorker.controller;
  let refreshed=false;
  // Attached here — synchronously, before register() — and not inside its
  // .then(). The registration promise resolves on the main thread, which
  // immediately after this line is busy compiling the ~1.5MB of script that
  // makes up the rest of this page; measured at ~1.7s. A worker that finishes
  // installing inside that window fires controllerchange before a listener
  // added in the .then() exists, and the event is simply lost.
  //
  // That is not a hypothetical window: it is precisely the launch after a
  // deploy, which is the only launch this listener is for. It went unnoticed
  // while navigations were network-first, because then the page had already
  // fetched the new build itself and a missed reload cost nothing. Serving the
  // cached shell first made the reload the thing that delivers the update.
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    // The first-ever install also fires controllerchange (no controller -> controlled) —
    // that's not an update, so only reload when a controller already existed before this.
    if(!hadController) return;
    if(refreshed) return; refreshed=true; window.location.reload();
  });
  // The route that actually delivers an update. The worker revalidates the
  // page in the background on every launch and reports the build it got back;
  // if that isn't the build running here, the new one is already in the cache
  // and a reload lands on it.
  //
  // Deliberately not routed through activate/controllerchange: a new worker
  // can install and then sit in `waiting` while the outgoing one finishes its
  // requests, and then none of activate, clients.claim or controllerchange
  // ever fires. This works whatever the incoming worker does, because it is
  // the outgoing one doing the reporting.
  //
  // The version comparison is what makes it loop-proof: it reloads only when
  // the build on the wire differs from the build in this document, so the
  // reloaded page — which is that build — has nothing left to react to.
  navigator.serviceWorker.addEventListener('message',(ev)=>{
    const d=ev.data;
    if(!d||d.type!=='CF_BUILD'||!d.version) return;
    if(d.version===CF_VERSION) return;
    if(refreshed) return; refreshed=true; window.location.reload();
  });
  // A real same-origin script, not a blob: URL — see the header comment in
  // src/sw.js. Registered relative to the document so the worker's scope is
  // the app root whether that's a user site (/) or a project page (/repo/).
  navigator.serviceWorker.register('sw.js').then(reg=>{
    reg.update().catch(()=>{});
  }).catch((err)=>{
    // This is the catch that hid a real bug for months: registration was
    // failing outright (blob: URL) and nothing said so, which silently cost
    // offline caching and made push impossible. Never swallow it again.
    console.warn('CashFlow: service worker registration failed — offline caching and notifications are unavailable.', err);
  });
}catch(e){
  console.warn('CashFlow: could not register a service worker.', e);
}}
function showError(t,m){
  // Built with real DOM nodes + textContent (not innerHTML) since `m` is a
  // caught exception's message/stack — it can embed text this app didn't
  // author (e.g. from synced data that broke rendering) and must never be
  // parsed as HTML.
  const root=document.getElementById('root');
  root.innerHTML='';
  const wrap=document.createElement('div');
  wrap.style.cssText='font-family:sans-serif;padding:40px 20px;max-width:540px;margin:0 auto';
  const title=document.createElement('div');
  title.style.cssText='color:#E85D4A;font-size:18px;font-weight:700;margin-bottom:10px';
  title.textContent='⚠ '+t;
  const pre=document.createElement('pre');
  pre.style.cssText='background:#f8f8f8;border:1px solid #eee;border-radius:6px;padding:12px;font-size:10px;overflow-x:auto;color:#555;white-space:pre-wrap';
  pre.textContent=m;
  const hint=document.createElement('p');
  hint.style.cssText='color:#888;font-size:12px;margin-top:14px';
  hint.textContent='Hard-refresh: Ctrl+Shift+R / Cmd+Shift+R';
  wrap.appendChild(title);wrap.appendChild(pre);wrap.appendChild(hint);
  root.appendChild(wrap);
}
// Clickjacking guard. GitHub Pages can't send frame-ancestors or
// X-Frame-Options, and a <meta> CSP can't set frame-ancestors, so nothing
// stops another site from loading this page in a frame and laying its own
// buttons over ours. This is the part we can do from the page itself: when it
// isn't the top window, it never renders the app — no sign-in form, no
// buttons, nothing to trick a click onto — and says so instead, with a link
// that opens it in a tab of its own. It doesn't try to navigate the top
// window out: a sandboxed frame blocks that, and the page doesn't need it.
// If reading window.top fails for any reason, it counts as framed.
function isFramed(){
  try{ return window.top!==window.self; }catch(e){ return true; }
}
function showFramedNotice(){
  const root=document.getElementById('root');
  root.innerHTML='';
  const wrap=document.createElement('div');
  wrap.id='framed-notice';
  wrap.style.cssText='font-family:var(--font-ui),sans-serif;min-height:100vh;padding:64px 20px;text-align:center;background:var(--headerBg);color:var(--headerText)';
  const title=document.createElement('div');
  title.style.cssText='font-size:17px;font-weight:700;margin-bottom:10px';
  title.textContent='CashFlow can\u2019t open inside another website';
  const text=document.createElement('p');
  text.style.cssText='font-size:13px;opacity:0.75;max-width:420px;margin:0 auto 16px';
  text.textContent='To keep your finances safe, it only runs in its own tab.';
  const link=document.createElement('a');
  link.href=location.href;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.style.cssText='color:inherit;font-size:14px;font-weight:600;text-decoration:underline';
  link.textContent='Open CashFlow in a new tab';
  wrap.appendChild(title);wrap.appendChild(text);wrap.appendChild(link);
  root.appendChild(wrap);
}
document.addEventListener('DOMContentLoaded',function(){
  if(isFramed()){showFramedNotice();return;}
  if(typeof React==='undefined'||typeof ReactDOM==='undefined'){showError('React failed to initialize','Inline React bundle did not load.');return;}
  if(typeof window.Recharts==='undefined'){showError('Chart library failed','Inline Recharts failed to init.');return;}
  try{ (() => {
