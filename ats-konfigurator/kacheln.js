// ATS-120 Konfigurator: Kachel-Übersicht. Wird von der App-Hülle in den Konfigurator geladen,
// ändert nur die Darstellung, nicht die Rechenlogik.
// Kachel-Navigation: jede Eingabegruppe und jede Liste ist eine Kachel. Die Rechenlogik bleibt unverändert.
(()=>{const g=i=>document.getElementById(i),f=g('f');if(!f||g('tgrid'))return;
const hd=document.querySelector('header.top');(hd||document.body.firstElementChild).insertAdjacentHTML(hd?'afterend':'beforebegin',`<nav id="tnav" aria-label="Bereich"><div class="wrap"><button type="button" class="ghost" id="tback">← Übersicht</button><h2 id="ttitle"></h2><button type="button" id="tnext" class="ghost">Weiter →</button></div></nav>\n<div class="wrap" id="tiles"><h2>Konfiguration</h2><div class="tgrid" id="tgrid"></div></div>`);
const sec=s=>f.querySelector(s),nf=new Intl.NumberFormat('de-DE'),n=i=>nf.format(+g(i).value||0),opt=i=>{const o=g(i).selectedOptions[0];return o?o.text.split('·')[0].trim():''};
const I={box:'<path d="M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10"/>',crane:'<path d="M3 5h18M7 5v4m10-4v4M12 5v8m-3 0h6l-1 4h-4l-1-4"/>',portal:'<path d="M3 5h18v3H3zM5 8v13m14-13v13"/>',ruler:'<path d="M3 17L17 3l4 4L7 21l-4-4zM7 13l2 2m2-6l2 2m2-6l2 2"/>',floor:'<path d="M3 20l18-4M6 19V9m6 9V7m6 7V5"/>',doc:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>',list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',saw:'<path d="M3 14h18v4H3zM3 14l2-3 2 3 2-3 2 3 2-3 2 3 2-3 2 3 2-3"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>'};
const T=[
{k:'anlage',t:'Anlage',c:'a',i:'box',el:sec('.g-a'),in:1,s:()=>`${n('L')} × ${n('B')} × ${n('H')} mm`},
{k:'kran',t:'Kran',c:'k',i:'crane',el:sec('.g-k'),in:1,s:()=>`${opt('kbk')} · ${n('kg')} kg`},
{k:'portal',t:'Portal und Aufhängung',c:'p',i:'portal',el:sec('.g-p'),in:1,s:()=>`Variante ${g('pv').value} · Abstand X ${n('x0')} mm`},
{k:'abst',t:'Stützenabstände',c:'n',i:'ruler',el:g('adv'),in:1,s:()=>g('custOn').checked?'einzeln festgelegt':`automatisch, max. ${n('amax')} mm`},
{k:'boden',t:'Schiefer Boden',c:'n',i:'floor',el:g('floorD'),in:1,s:()=>g('flOn').checked?'Bodenhöhen berücksichtigt':'ebener Boden'},
{k:'projekt',t:'Projekt',c:'n',i:'doc',el:g('proj')&&g('proj').closest('section'),in:1,s:()=>g('proj').value.trim()||'Name für das PDF'},
{k:'bom',t:'Stückliste und Export',c:'o',i:'list',el:g('bom')&&g('bom').closest('section'),s:()=>(g('bomInfo').textContent||'').trim()||'Bauteile und PDFs'},
{k:'saw',t:'Sägeliste',c:'o',i:'saw',el:g('saw')&&g('saw').closest('section'),s:()=>{const k=g('figs').querySelectorAll('.kpi b')[2];return k?k.textContent+' Profile à 6 m':'Zuschnitt'}},
{k:'info',t:'Profil und Montage',c:'o',i:'info',el:document.querySelector('.info'),s:()=>'Querschnitt, Anzugsmomente, Statik'}
].filter(x=>x.el);
T.forEach(x=>{x.el.dataset.tile=x.k});
const grid=g('tgrid');
grid.innerHTML=T.map(x=>`<button type="button" class="tile g-${x.c}" data-go="${x.k}"><i class="ti"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[x.i]}</svg></i><b>${x.t}</b><span></span></button>`).join('');
const sum=()=>T.forEach(x=>{const b=grid.querySelector(`[data-go="${x.k}"]`);let s='';try{s=x.s()}catch(e){}const bad=x.in&&x.el.querySelector('.err');b.classList.toggle('bad',!!bad);b.querySelector('span').textContent=bad?'Bitte prüfen':s});
let cur='home';
function show(k){cur=k;const x=T.find(y=>y.k===k);document.body.dataset.view=x?k:'home';document.body.dataset.kind=x?(x.in?'in':'out'):'home';
T.forEach(y=>y.el.classList.toggle('on',y===x));
if(x&&x.el.tagName==='DETAILS')x.el.open=true;
g('ttitle').textContent=x?x.t:'';const i=T.indexOf(x),nx=T[i+1];g('tnext').hidden=!nx;if(nx)g('tnext').textContent=nx.t+' →';
if(!x)sum();scrollTo(0,0)}
document.body.classList.add('tl');
grid.addEventListener('click',e=>{const b=e.target.closest('[data-go]');if(b)show(b.dataset.go)});
g('tback').addEventListener('click',()=>show('home'));
g('tnext').addEventListener('click',()=>{const i=T.findIndex(y=>y.k===cur);if(T[i+1])show(T[i+1].k)});
addEventListener('keydown',e=>{if(e.key==='Escape'&&cur!=='home'&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))show('home')});
new MutationObserver(sum).observe(g('figs'),{childList:true,subtree:true});
f.addEventListener('input',sum);f.addEventListener('change',()=>setTimeout(sum,0));
show('home')})();
