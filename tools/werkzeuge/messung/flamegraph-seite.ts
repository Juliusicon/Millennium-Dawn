/** The self-contained flamegraph page; the tree JSON, `__REPO__` and `__TOTAL__` are filled in per run. */
export const SEITE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MD Tick Profiler</title>
<style>
  :root{
    --bg:#0f1620; --panel:#172231; --line:#243244; --ink:#e7edf5; --mut:#8595a9;
    --cadence:#c7d2e0; --hook:#e0a340; --effect:#3fb6a8; --event:#e5644e;
    --random:#b57edc; --track:#101a26;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font:13px/1.5 ui-monospace,"Cascadia Code","Consolas",monospace}
  header{padding:20px 22px 14px;border-bottom:1px solid var(--line)}
  h1{margin:0 0 6px;font-size:17px;letter-spacing:.2px}
  .sub{color:var(--mut);max-width:82ch;font-size:12px}
  .warn{color:#f0c674}
  .legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:10px;font-size:11px;color:var(--mut)}
  .legend span{display:inline-flex;align-items:center;gap:6px}
  .sw{width:10px;height:10px;border-radius:2px;display:inline-block}
  .tools{display:flex;gap:8px;align-items:center;margin-top:12px}
  .tools input{background:var(--track);border:1px solid var(--line);color:var(--ink);
    padding:6px 9px;border-radius:6px;font:inherit;width:260px}
  .tools button{background:var(--panel);border:1px solid var(--line);color:var(--ink);
    padding:6px 10px;border-radius:6px;font:inherit;cursor:pointer}
  .tools button:hover{border-color:var(--hook)}
  #tree{padding:10px 14px 60px}
  .node>.row{position:relative;display:flex;align-items:center;gap:8px;
    padding:2px 8px;border-radius:5px;cursor:default;white-space:nowrap;
    overflow:hidden}
  .node>.row.hask{cursor:pointer}
  .node>.row .fill{position:absolute;left:0;top:0;bottom:0;width:var(--w);
    opacity:.16;border-right:1px solid currentColor}
  .kind-cadence>.row{color:var(--cadence)} .kind-hook>.row{color:var(--hook)}
  .kind-effect>.row{color:var(--effect)} .kind-event>.row{color:var(--event)}
  .kind-random_event>.row{color:var(--random)}
  .node>.row:hover{background:#1b2838}
  .caret{width:12px;color:var(--mut);flex:0 0 auto}
  .nm{color:var(--ink);font-weight:600}
  .kind-event .nm,.kind-random_event .nm{color:inherit;font-weight:600}
  .meta{color:var(--mut);font-size:11px}
  .ops{color:var(--ink);font-variant-numeric:tabular-nums}
  .pct{color:var(--mut);font-variant-numeric:tabular-nums;min-width:52px;text-align:right}
  a.loc{color:var(--mut);text-decoration:none;font-size:11px}
  a.loc:hover{color:var(--hook);text-decoration:underline}
  .kids{margin-left:15px;border-left:1px solid var(--line);padding-left:3px}
  .tag{color:var(--mut)}
  .rec{color:#f0c674;font-size:11px}
  mark{background:#3a4a1e;color:#e7edf5;border-radius:2px}
  #tip{position:fixed;z-index:50;max-width:340px;background:#0b1119;
    border:1px solid var(--line);color:var(--ink);padding:9px 11px;
    border-radius:8px;font-size:12px;line-height:1.5;pointer-events:none;
    display:none;box-shadow:0 8px 26px rgba(0,0,0,.55)}
  #tip b{color:#fff} #tip .m{color:var(--mut)}
  .snote{padding:12px 16px 0;color:var(--mut);font-size:11.5px}
  #summary{display:flex;gap:12px;flex-wrap:wrap;padding:8px 14px 4px}
  .card{flex:1 1 240px;background:var(--panel);border:1px solid var(--line);
    border-left:3px solid var(--hook);border-radius:10px;padding:12px 15px}
  .card h3{margin:0 0 7px;font-size:11px;letter-spacing:1.5px;color:var(--mut)}
  .card .big{font-size:23px;font-weight:700;color:var(--ink);
    font-variant-numeric:tabular-nums}
  .card .big small{font-size:12px;color:var(--mut);font-weight:400}
  .card .brk{font-size:11px;color:var(--mut);margin-top:5px;
    font-variant-numeric:tabular-nums}
  .card .stmt{font-size:11px;color:var(--effect);margin-top:3px;
    font-variant-numeric:tabular-nums}
</style></head><body>
<header>
  <h1>Millennium&nbsp;Dawn — recurring tick profiler</h1>
  <div class="sub"><span class="warn">Static estimate.</span> The in-game
  profiler is useful for bounded in-game spot tests, while this reconstructs
  what each recurring tick runs by reading the scripts. Every node is sized by <b>ops</b> — the
  count of <code>key = …</code> statements it runs (effects <i>and</i>
  limit/trigger checks), including everything it calls. It's a proxy for cost,
  not measured milliseconds. Click a row to open what it calls; click a file to
  jump to it in VS&nbsp;Code.</div>
  <div class="legend">
    <span><i class="sw" style="background:var(--hook)"></i>on_action hook</span>
    <span><i class="sw" style="background:var(--effect)"></i>scripted_effect</span>
    <span><i class="sw" style="background:var(--event)"></i>event fired</span>
    <span><i class="sw" style="background:var(--random)"></i>random_events pool</span>
  </div>
  <div class="tools">
    <input id="q" placeholder="filter by name (e.g. money, PER, econvent)…">
    <button id="clear">clear</button>
    <span class="meta" id="stat"></span>
  </div>
</header>
<div class="snote">Two ways to count one tick: <b>operations</b> — each hook,
scripted_effect and event counted once (the intuitive "how many things run") —
or <b>ops</b>, each individual script statement (what the bars below use).</div>
<div id="summary"></div>
<div id="tree"></div>
<script>
const ROOT=/*DATA*/null, REPO="__REPO__", TOTAL=__TOTAL__;
const fmt=n=>n.toLocaleString();
function vscode(file){
  if(!file) return null;
  const i=file.lastIndexOf(':'), rel=file.slice(0,i), line=file.slice(i+1);
  return 'vscode://file/'+REPO+'/'+rel+':'+line;
}
const tip=document.createElement('div'); tip.id='tip'; document.body.appendChild(tip);
const PER={daily:'day',weekly:'week',monthly:'month'};
function tipText(node,ctx,share){
  const cad=ctx.cadence||(node.kind==='cadence'?node.name.toLowerCase():null);
  const per=PER[cad]||'tick';
  const ops='<b>'+fmt(node.total)+' instructions</b>';
  const self=fmt(node.ops);
  let s='';
  if(node.kind==='cadence'){
    s='<b>'+node.name+' tick</b><br>Everything the game runs each in-game '+per+
      '. About '+ops+' total across every '+cad+' hook — '+share.toFixed(1)+
      '% of all recurring work.';
  }else if(node.kind==='hook'){
    const who=node.scope==='GLOBAL'
      ? 'for <b>every country</b> (all in the same game hour)'
      : 'only for <b>'+node.scope+'</b>';
    s='<b>'+node.name+'</b> — an on_action that runs each in-game '+per+', '+who+
      '.<br>About '+ops+' per '+per+' ('+self+
      ' in the hook itself, the rest in what it calls).<br>'+share.toFixed(1)+
      '% of all recurring work.';
  }else if(node.kind==='effect'){
    s='<b>'+node.name+'</b> — a scripted_effect.<br>About '+ops+
      ' each time it runs ('+self+' its own lines, the rest nested in what it '+
      'calls).';
    if(node.recursive) s+='<br><span class="m">Calls itself — not expanded further.</span>';
  }else{
    s='<b>'+node.name+'</b> — an event this fires'+
      (node.kind==='random_event'
        ? ' (one of a weighted random pool; roughly one fires per '+per+')'
        : '')+'.';
  }
  s+='<br><span class="m">ops = script statements — the effects it does <i>and</i>'+
     ' the checks it runs. A proxy for cost, not milliseconds.</span>';
  return s;
}
function makeNode(node,parentTotal,depth,ctx){
  ctx=ctx||{};
  const wrap=document.createElement('div');
  wrap.className='node kind-'+node.kind;
  const row=document.createElement('div'); row.className='row';
  const kids=node.children||[];
  if(kids.length) row.classList.add('hask');
  const pct=parentTotal?(node.total/parentTotal*100):100;
  const share=TOTAL?(node.total/TOTAL*100):0;
  row.addEventListener('mouseenter',()=>{tip.innerHTML=tipText(node,ctx,share);tip.style.display='block';});
  row.addEventListener('mousemove',e=>{
    tip.style.left=Math.min(e.clientX+14,window.innerWidth-354)+'px';
    tip.style.top=Math.min(e.clientY+16,window.innerHeight-tip.offsetHeight-8)+'px';});
  row.addEventListener('mouseleave',()=>{tip.style.display='none';});
  const fill=document.createElement('div'); fill.className='fill';
  fill.style.setProperty('--w',pct.toFixed(3)+'%'); row.appendChild(fill);
  const caret=document.createElement('span'); caret.className='caret';
  caret.textContent=kids.length?'▸':'';
  row.appendChild(caret);
  const nm=document.createElement('span'); nm.className='nm'; nm.textContent=node.name;
  row.appendChild(nm);
  if(node.scope){const t=document.createElement('span');t.className='tag';t.textContent='· '+node.scope;row.appendChild(t);}
  const ops=document.createElement('span'); ops.className='ops';
  ops.textContent=fmt(node.total)+' ops'; row.appendChild(ops);
  if(node.total!==node.ops){const s=document.createElement('span');s.className='meta';s.textContent='(self '+fmt(node.ops)+')';row.appendChild(s);}
  const pc=document.createElement('span'); pc.className='pct';
  pc.textContent=share>=0.1?share.toFixed(1)+'%':''; row.appendChild(pc);
  if(node.recursive){const r=document.createElement('span');r.className='rec';r.textContent='↺ recurses';row.appendChild(r);}
  if(node.truncated){const r=document.createElement('span');r.className='rec';r.textContent='… truncated';row.appendChild(r);}
  if(node.file){const a=document.createElement('a');a.className='loc';a.textContent=node.file;
    const u=vscode(node.file); if(u)a.href=u; row.appendChild(a);
    a.addEventListener('click',e=>e.stopPropagation());}
  wrap.appendChild(row);
  let kidBox=null, built=false, open=false;
  if(kids.length){
    row.addEventListener('click',()=>{
      open=!open;
      if(!built){kidBox=document.createElement('div');kidBox.className='kids';
        const cctx=Object.assign({},ctx);
        if(node.kind==='cadence')cctx.cadence=node.name.toLowerCase();
        if(node.kind==='hook')cctx.scope=node.scope;
        kids.forEach(c=>kidBox.appendChild(makeNode(c,node.total,depth+1,cctx)));
        wrap.appendChild(kidBox);built=true;}
      kidBox.style.display=open?'':'none';
      caret.textContent=open?'▾':'▸';
    });
  }
  wrap._expand=()=>{if(kids.length&&!open)row.click();};
  return wrap;
}
const tree=document.getElementById('tree');
(ROOT.children||[]).forEach(c=>{
  const n=makeNode(c,ROOT.total,0,{}); tree.appendChild(n);
  n._expand(); // open cadences by default
});
document.getElementById('stat').textContent=
  fmt(TOTAL)+' total ops across daily+weekly+monthly';
// per-tick headcount: each hook / effect / event counted once (not by statement)
function subCount(n){return 1+(n.children||[]).reduce((s,c)=>s+subCount(c),0);}
function tally(cad){
  let hooks=0,eff=0,ev=0,g=0;
  (function w(n){for(const c of (n.children||[])){
    if(c.kind==='hook')hooks++;
    else if(c.kind==='effect')eff++;
    else if(c.kind==='event'||c.kind==='random_event')ev++;
    w(c);}})(cad);
  for(const h of cad.children) if(h.scope==='GLOBAL') g+=subCount(h);
  return {hooks,eff,ev,total:hooks+eff+ev,g,stmts:cad.total};
}
document.getElementById('summary').innerHTML=(ROOT.children||[]).map(cad=>{
  const t=tally(cad), per=PER[cad.name.toLowerCase()]||'tick';
  return '<div class="card"><h3>'+cad.name+' TICK</h3>'+
    '<div class="big">~'+fmt(t.g)+' <small>operations / country / '+per+'</small></div>'+
    '<div class="brk">'+fmt(t.total)+' wired across the world · '+t.hooks+
    ' hooks · '+fmt(t.eff)+' effect-calls · '+fmt(t.ev)+' events</div>'+
    '<div class="stmt">= '+fmt(t.stmts)+' script statements (ops)</div></div>';
}).join('');
// filter: show only rows whose name matches, expanding ancestors
const q=document.getElementById('q');
function applyFilter(term){
  term=term.trim().toLowerCase();
  function rec(wrap){
    const nm=wrap.querySelector(':scope > .row .nm');
    const self=nm&&nm.textContent.toLowerCase().includes(term);
    if(nm) nm.innerHTML = (self&&term)
      ? nm.textContent.replace(new RegExp('('+term.replace(/[.*+?^${'${'}}()|[\]\\]/g,'\\$&')+')','ig'),'<mark>$1</mark>')
      : nm.textContent;
    // ensure children built so we can search them
    if(term){wrap._expand&&wrap._expand();}
    let childHit=false;
    wrap.querySelectorAll(':scope > .kids > .node').forEach(k=>{childHit=rec(k)||childHit;});
    const show=!term||self||childHit;
    wrap.style.display=show?'':'none';
    const kb=wrap.querySelector(':scope > .kids');
    if(kb&&term) kb.style.display=childHit?'':'none';
    return show;
  }
  tree.querySelectorAll(':scope > .node').forEach(rec);
}
let t=null;
q.addEventListener('input',()=>{clearTimeout(t);t=setTimeout(()=>applyFilter(q.value),180);});
document.getElementById('clear').addEventListener('click',()=>{q.value='';location.reload();});
</script></body></html>`;
