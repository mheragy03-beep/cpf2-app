const $=s=>document.querySelector(s);
const fmt=(n,d=1)=>n==null||n===''?'—':Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const m3h=b=>b/24/6.2898;
let D=null;
const alarmKey='cpf-partitions-alarm';
function setAlarm(on){document.body.classList.toggle('alarms-on',on);const b=$('#alarmBtn');b.textContent='الألارم: '+(on?'تشغيل':'إيقاف');b.className='alarm '+(on?'on':'off');try{localStorage.setItem(alarmKey,on?'1':'0')}catch(e){}}
$('#alarmBtn').onclick=()=>setAlarm(!document.body.classList.contains('alarms-on'));
setAlarm((()=>{try{return localStorage.getItem(alarmKey)==='1'}catch(e){return false}})());

function classify(r){
  if(r.awaiting_rates)return['waiting','تشغيل — معدلاتها لسه ما ظهرتش'];
  const s=(r.status||'').toLowerCase();
  if(s.includes('steaming'))return['steam','بيتحقن'];
  if(s.includes('venting'))return['vent','بيفنت'];
  if(s.includes('soaking'))return['soak','Soaking'];
  const producing=s.includes('producer')||s==='';
  if(producing&&r.bfpd>0)return r.basin?['basin','على حوض']:['work','شغال'];
  // حالة المصدر زي ما هي (Troubleshooting / Stop with ... / أي حالة مش إنتاجية)
  if(!producing)return['stop',r.status];
  return r.basin?['basin','على حوض']:['stop','واقف'];
}
function counts(rows){
  const c={work:0,stop:0,steam:0,vent:0,soak:0,basin:0,waiting:0};
  rows.forEach(r=>c[classify(r)[0]]++);
  return `<div class="counts">
    <span class="chip c-work">🟢 شغال ${c.work}</span>
    <span class="chip c-stop">🔴 واقف ${c.stop}</span>
    <span class="chip c-steam">🟠 بيتحقن ${c.steam}</span>
    <span class="chip c-vent">🟣 بيفنت ${c.vent}</span>
    ${c.soak?`<span class="chip c-soak">🟡 Soaking ${c.soak}</span>`:''}
    ${c.basin?`<span class="chip c-soak">🟡 على حوض ${c.basin}</span>`:''}
    ${c.waiting?`<span class="chip c-wait">🔵 تشغيل — انتظار معدلات ${c.waiting}</span>`:''}
  </div>`;
}
function totals(rows,label){
  const bf=rows.reduce((a,r)=>a+(r.bfpd||0),0),bo=rows.reduce((a,r)=>a+(r.bopd||0),0),bw=rows.reduce((a,r)=>a+(r.water??r.bwpd??0),0);
  const wc=bf?bw/bf*100:0;
  return `<div class="totals">${label}: جروس <b>${fmt(bf)}</b> برميل/يوم (${fmt(m3h(bf),2)} م³/ساعة) ·
  صافي زيت <b>${fmt(bo)}</b> برميل/يوم (${fmt(m3h(bo),2)} م³/ساعة) ·
  مياه <b>${fmt(bw)}</b> برميل/يوم (${fmt(m3h(bw),2)} م³/ساعة) · واتر كات ${fmt(wc)}%</div>`;
}
function tag(r){
  if(r.basin)return '<span class="tag basin">على حوض</span>';
  if(r.group==='East')return '<span class="tag east">East</span>';
  if(r.group==='West')return '<span class="tag west">West</span>';
  return `<span class="tag">${r.group||''}</span>`;
}
function table(rows,opts={}){
  const stale=r=>r.recordDate&&r.recordDate!==D.meta.data_date;
  const stCell=r=>{const[k,word]=classify(r);
    return `<td><span class="lamp l-${k}"></span><b>${word}</b><br><small class="muted">${r.awaiting_rates?(r.awaiting_note||r.status||''):((word===r.status?'':(r.status||''))+(stale(r)?(word===r.status?'':' · ')+'سجل قديم '+r.recordDate:''))}</small></td>`};
  return `<div class="tablewrap"><table><thead><tr>
    <th>م</th><th>البئر</th>${opts.statusFirst?'<th>الحالة</th><th>المجموعة</th>':'<th>المجموعة</th><th>الحالة</th>'}<th>جروس BFPD</th><th>زيت BOPD</th><th>مياه BWPD</th>
    <th>واتر كات %</th><th>حرارة °C</th><th>WHP</th><th>InjP</th><th>Cum. Steam</th>${opts.rank?'<th>مقارنة الزيت</th>':''}
    </tr></thead><tbody>${rows.map((r,i)=>{
      return `<tr><td class="num">${i+1}</td><td class="name">${r.name}</td>${opts.statusFirst?stCell(r)+`<td>${tag(r)}</td>`:`<td>${tag(r)}</td>`+stCell(r)}
      <td>${r.awaiting_rates?'—':fmt(r.bfpd)}</td><td>${r.awaiting_rates?'—':fmt(r.bopd)}</td><td>${r.awaiting_rates?'—':fmt(r.water??r.bwpd)}</td><td>${r.awaiting_rates?'—':fmt(r.wc)}</td>
      <td>${r.temp==null?'—':fmt(r.temp,0)}</td><td>${r.whp==null||r.whp===''?'—':r.whp}</td>
      <td>${r.injP==null?'—':r.injP}</td><td>${r.steam==null?'—':fmt(r.steam,0)}</td>
      ${opts.rank?`<td>${comp(r)}</td>`:''}</tr>`}).join('')}
    </tbody></table></div>`;
}
function comp(r){
  if(r.oil_diff==null)return '—';
  const d=r.oil_diff;
  if(d>0)return `<span class="up">▲ +${fmt(d)}</span>`;
  if(d<0)return `<span class="down">▼ ${fmt(d)}</span>`;
  return `<span class="eq">■ 0.0</span>`;
}
function working(rows){return rows.filter(r=>classify(r)[0]==='work')}
function section(title,rows,note,totalRows,totalLabel){
  return `<h2>${title}</h2><p class="muted">${note}</p>${counts(rows)}${table(rows)}${totals(totalRows||working(rows),totalLabel||'إجمالي الشغالة')}`;
}
const NAV=[['#/','الرئيسية'],['#/field','آبار الحقل'],['#/cpf2','آبار محطة 2'],['#/cpf3','آبار محطة 3'],['#/tanks','IS-99 وIS-7'],['#/blocks','البلوكات'],['#/top30','أفضل 30 بئر'],['#/srp','آبار SRP في الحقل'],['#/highwc','آبار الواتر كات العالي'],['#/basins','آبار على أحواض']];
function highWcRows(){return D.blocks.filter(r=>r.recordDate===D.meta.data_date&&r.status==='Producer'&&!r.awaiting_rates&&r.bfpd>0&&(r.wc||0)>=90).map(r=>({...r,water:r.bwpd,group:'بلوك '+r.block})).sort((a,b)=>(b.wc-a.wc)||((b.water||0)-(a.water||0)))}
function nav(){
  const h=location.hash||'#/';
  $('#nav').innerHTML=NAV.map(([u,t])=>`<a href="${u}" class="${h===u||(u!=='#/'&&h.startsWith(u))?'active':''}">${t}</a>`).join('');
}
function home(){
  const cards=[
    ['#/cpf2','آبار محطة 2',D.cpf2,'شاملة East وWest بعد رجوع East على محطة 2'],
    ['#/cpf3','آبار محطة 3',D.cpf3,'الآبار الأساسية بعد خروج East — East صفر عليها'],
    ['#/tanks','مجموعة IS-99 وIS-7',[...D.is99,...D.is7],'برّه قوة المحطة، كل مجموعة بإجماليها'],
    ['#/blocks','البلوكات (14)',D.blocks.filter(r=>r.recordDate===D.meta.data_date),'الحالة الحالية لسجل أحدث تاريخ فقط'],
    ['#/top30','أفضل 30 بئر',D.top30.map(r=>({...r,water:r.water,group:r.station})),'قائمة واحدة بلا تصنيف محطة 2/3'],
    ['#/srp','آبار SRP في الحقل',D.srp_field.filter(r=>r.recordDate===D.meta.data_date),'كل آبار SRP الحقل '+D.srp_field.length+' بئرًا — غير لوح SRP الـ11 بتاع محطة 2، والسجل القديم برّه الإنتاج الحالي'],
    ['#/highwc','آبار الواتر كات العالي',highWcRows(),'الحقل كله — واتر كات 90% فأكثر، الشغالة بسجل حديث فقط ومرتبة بالواتر كات ثم المياه'],
    ['#/basins','آبار على أحواض',D.basins.map(r=>({...r,basin:false})),'آبار على أحواض — برّه قوة المحطة، أرقامها من سجلها الأخير في المصدر'],
    ['#/field','آبار الحقل',fieldRows(),'كل آبار الحقل في لستة واحدة والحالة جنب اسم كل بئر'],
  ];
  return `<div class="cards">${cards.map(([u,t,rows,note])=>{
    const w=working(rows);const bf=w.reduce((a,r)=>a+r.bfpd,0),bo=w.reduce((a,r)=>a+r.bopd,0);
    return `<a class="card${u==='#/srp'?' srp':u==='#/highwc'?' highwc':''}" href="${u}"><h2>${t}</h2><div class="big">${w.length} بئر شغالة</div>
    <div class="flow"><div><small>جروس</small><b>${fmt(bf,0)}</b><span>برميل/يوم</span></div><div><small>صافي الزيت</small><b>${fmt(bo,0)}</b><span>برميل/يوم</span></div></div>
    <div class="muted small">${fmt(m3h(bf),2)} م³/ساعة جروس · ${fmt(m3h(bo),2)} م³/ساعة زيت</div>
    ${counts(rows)}<div class="muted">${note}</div></a>`}).join('')}</div>`;
}
function blocksPage(){
  const names=[...new Set(D.blocks.map(r=>r.block))];
  const prev=D.blocks_previous.wells;
  const curTot=b=>{const rows=D.blocks.filter(r=>r.block===b&&r.recordDate===D.meta.data_date&&r.status==='Producer'&&!r.awaiting_rates&&r.bfpd>0);return[rows.length,rows.reduce((a,r)=>a+r.bfpd,0),rows.reduce((a,r)=>a+r.bopd,0)]};
  const prevTot=b=>{const rows=prev.filter(r=>r.block===b&&r.recordDate===D.blocks_previous.date&&r.status==='Producer');return[rows.reduce((a,r)=>a+r.bfpd,0),rows.reduce((a,r)=>a+r.bopd,0)]};
  const ind=(now,before)=>{const d=now-before;return d>0.05?`<span class="up">▲ +${fmt(d)}</span>`:d<-0.05?`<span class="down">▼ ${fmt(d)}</span>`:`<span class="eq">■ 0.0</span>`};
  const all=D.blocks.filter(r=>r.recordDate===D.meta.data_date);
  let bf=0,bo=0,pbf=0,pbo=0;
  const rowsHtml=names.map((b,i)=>{const[c,g,o]=curTot(b);const[pg,po]=prevTot(b);bf+=g;bo+=o;pbf+=pg;pbo+=po;
    return `<tr><td class="num">${i+1}</td><td class="name"><a href="#/block/${b}">بلوك ${b}</a></td><td>${D.blocks.filter(r=>r.block===b).length}</td><td>${c}</td>
    <td>${fmt(g)} ${ind(g,pg)}</td><td>${fmt(o)} ${ind(o,po)}</td></tr>`}).join('');
  return `<h2>البلوكات (14)</h2><p class="muted">الشغالة حاليًا: Producer وسجلها بتاريخ البيانات ${D.meta.data_ar||D.meta.data_date_ar}. المؤشرات مقارنة بـ${D.blocks_previous.date_ar}.</p>
  ${counts(all)}
  <div class="tablewrap"><table><thead><tr><th>م</th><th>البلوك</th><th>كل الآبار</th><th>شغالة حاليًا</th><th>جروس BFPD</th><th>زيت BOPD</th></tr></thead>
  <tbody>${rowsHtml}</tbody></table></div>
  <div class="totals">إجمالي الحقل الحالي: جروس ${fmt(bf)} برميل/يوم (${fmt(m3h(bf),2)} م³/ساعة) ${ind(bf,pbf)} ·
  صافي زيت ${fmt(bo)} برميل/يوم (${fmt(m3h(bo),2)} م³/ساعة) ${ind(bo,pbo)}</div>`;
}
function blockPage(b){
  const rows=D.blocks.filter(r=>r.block===b).map(r=>({...r,water:r.bwpd,group:'بلوك '+b}));
  const cur=rows.filter(r=>r.recordDate===D.meta.data_date&&r.status==='Producer'&&!r.awaiting_rates&&r.bfpd>0);
  return `<p><a href="#/blocks">← كل البلوكات</a></p>`+section('بلوك '+b,rows,'السجل القديم بآخر حالة وتاريخه وبرّه الإنتاج الحالي.',cur,'إجمالي الشغالة حاليًا');
}
function top30Page(){
  const rows=D.top30.map(r=>({...r,group:r.station}));
  const subs=D.top30_substitutions.pairs||[];
  const subsHtml=subs.length?`<div class="subs">${subs.map(p=>`
    <div class="sub out">🔴 خرج: ${p.out.name} — مركز ${p.out.rank} · زيت ${fmt(p.out.bopd)}</div>
    <div class="sub in">🟢 دخل: ${p.in.name} — مركز ${p.in.rank} · زيت ${fmt(p.in.bopd)}</div>`).join('')}</div>`
    :'<p class="muted">مفيش تبديلات</p>';
  return `<h2>أفضل 30 بئر</h2><p class="muted">قائمة واحدة كاملة بترتيبها، بلا تصنيف محطة 2/3. خانة التبديلات مقارنة بـ${D.top30_substitutions.previous_date}.</p>
  ${subsHtml}${counts(rows)}
  <div class="tablewrap">${table(rows,{rank:true}).replace('<div class="tablewrap">','').replace(/<\/div>$/,'')}</div>
  ${totals(rows,'إجمالي أفضل 30')}`;
}
function srpPage(){
  const cur=D.srp_field.filter(r=>r.recordDate===D.meta.data_date);
  const work=cur.filter(r=>r.status==='Producer'&&!r.awaiting_rates&&r.bfpd>0);
  return `<h2>آبار SRP في الحقل</h2><p class="muted">كل آبار SRP في الحقل: <b>${D.srp_field.length} بئرًا</b>، منها ${cur.length} بسجل حديث بتاريخ البيانات ${D.meta.data_date_ar} و${work.length} شغالة فعليًا، و${D.srp_field.length-cur.length} سجلها قديم بآخر حالة وتاريخه وبرّه الإنتاج الحالي. ده برتشن الحقل كله، غير لوح SRP الـ11 بتاع محطة 2. المصدر Scimitar قراءة فقط (وحدة SRP مسجلة للبئر).</p>
  ${counts(cur)}${table(D.srp_field)}${totals(work,'إجمالي الشغالة حاليًا')}`;
}
function highWcPage(){
  const rows=highWcRows();
  return `<h2>آبار الواتر كات العالي</h2><p class="muted">الحقل كله: <b>${rows.length} بئرًا</b> واتر كاتها <b>90% فأكثر</b>، الشغالة بسجل حديث بتاريخ البيانات ${D.meta.data_date_ar} فقط، والواقفة والسجل القديم برّه. مرتبة بالواتر كات تنازليًا ثم المياه. ابحث عن أي بئر من خانة البحث فوق بالبادئتين.</p>
  ${counts(rows)}${table(rows)}${totals(rows,'إجمالي '+rows.length+' بئرًا')}`;
}
const SNORM=s=>String(s||'').toUpperCase()
  .replace(/[أإآٱ]/g,'ا').replace(/[ىئ]/g,'ي').replace(/ة/g,'ه')
  .replace(/[\u064B-\u0652\u0640]/g,'')
  .replace(/[^A-Z0-9\u0621-\u064A]/g,'');
const STAT_SYN={
  work:['شغال','يعمل','منتج','انتاج','producer','producing','work','running'],
  stop:['واقف','متوقف','موقوف','وقف','stopped','stop','shut'],
  steam:['بيتحقن','محقون','بخار','steam','steaming','inject','injection'],
  vent:['بيفنت','فنت','فان','venting','vent','flare'],
  soak:['soaking','سوكينج','مغمور','soak'],
  basin:['على حوض','حوض','احواض','basin','pit'],
  waiting:['انتظار معدلات','معدلات لسه','waiting']
};
function statusHay(r){
  const k=classify(r)[0];
  return SNORM([classify(r)[1],r.status,r.group,...(STAT_SYN[k]||[])].join(' '));
}
function fieldKey(n){return String(n||'').toUpperCase().replace(/^ISS-/,'IS-').replace(/[^A-Z0-9]/g,'')}
function fieldPri(r){
  const g=String(r.group||'');
  if(g.indexOf('محطة')===0||g==='IS-99'||g==='IS-7')return 3;
  if(g==='على حوض')return 2;
  return 1;
}
function fieldRows(){
  const mark=r=>{const g=String(r.group||'');return {...r,basin:false,group:(r.basin&&g.indexOf('على حوض')<0)?(g?g+' · على حوض':'على حوض'):g}};
  const src=[...D.cpf2.map(mark),...D.cpf3.map(mark),...D.is99.map(mark),...D.is7.map(mark),
    ...(D.basins||[]).map(mark),
    ...D.blocks.map(r=>mark({...r,water:r.bwpd,group:'بلوك '+r.block})),
    ...D.srp_field.map(r=>mark({...r,group:'SRP الحقل'}))];
  const best=new Map();
  src.forEach(r=>{
    const k=fieldKey(r.name);if(!k)return;
    const c=[fieldPri(r),String(r.recordDate||''),Number(r.bfpd||0)];
    const cur=best.get(k);
    if(!cur){best.set(k,{r:r,c:c});return}
    const o=cur.c;
    if(c[0]>o[0]||(c[0]===o[0]&&(c[1]>o[1]||(c[1]===o[1]&&c[2]>o[2]))))best.set(k,{r:r,c:c});
  });
  return [...best.values()].map(v=>v.r).sort((a,b)=>String(a.name).localeCompare(String(b.name),'en',{numeric:true}));
}
function fieldPage(){
  const rows=fieldRows();
  return `<h2>آبار الحقل</h2><p class="muted">كل آبار الحقل في لستة واحدة — الحالة جنب اسم البئر. الحالة بكلام المصدر، ومعاها حالات طلبك (Acid Job، متوقف غير منتج).</p>`
    +counts(rows)+table(rows,{statusFirst:true})+totals(working(rows),'إجمالي الشغالة في الحقل');
}
function searchPage(q){
  const nq=SNORM(q);
  const all=[...D.cpf2,...D.cpf3,...D.is99,...D.is7,...(D.basins||[]),
    ...D.blocks.map(r=>({...r,water:r.bwpd,group:'بلوك '+r.block})),...D.srp_field.map(r=>({...r,group:'SRP الحقل'}))];
  const seen=new Set(),hits=[];
  for(const r of all){
    const aliases=[r.name,r.name.replace(/^CS-/,'CSS-'),r.name.replace(/^IS-/,'ISS-'),r.name.replace(/^CSS-/,'CS-'),r.name.replace(/^ISS-/,'IS-')];
    const byName=aliases.some(a=>SNORM(a).includes(nq));
    const byStatus=nq.length>1&&statusHay(r).includes(nq);
    if(byName||byStatus){
      const key=r.name+'|'+r.group;
      if(!seen.has(key)){seen.add(key);hits.push(r)}
    }
  }
  return `<h2>نتائج البحث عن «${q}»</h2>${hits.length?counts(hits)+table(hits):'<p>مش لاقي بئر بالاسم أو الحالة دي.</p>'}`;
}
function render(){
  nav();
  const h=location.hash||'#/';
  let html;
  if(h==='#/'||h==='#')html=home();
  else if(h==='#/cpf2')html=section('آبار محطة 2',D.cpf2,'القوة الحالية بعد رجوع East على محطة 2. الواقف وصفر الجروس معلّم ومخصوم من العدد والقوة، والأحواض الخمسة برّه القوة معلّمة. IS-377 (ISS-377) رجع تشغيل على محطة 2 من غير معدلات لسه — ظاهر بعلامة انتظار معدلات وبرّه عدد الشغالة والقوة لحد ما تظهر معدلاته، ورجوعه مش زيادة إنتاج.');
  else if(h==='#/cpf3')html=section('آبار محطة 3',D.cpf3,'الآبار الأساسية الشغالة بعد خروج East كلها على محطة 2 — East صفر على محطة 3.');
  else if(h==='#/tanks')html=section('مجموعة IS-99',D.is99,'برّه قوة المحطة. العدد الظاهر هو الشغالة على التنك فعليًا.')
    +section('IS-7 لوحده',D.is7,'برّه قوة المحطة.');
  else if(h==='#/blocks')html=blocksPage();
  else if(h.startsWith('#/block/'))html=blockPage(decodeURIComponent(h.slice(8)));
  else if(h==='#/top30')html=top30Page();
  else if(h==='#/srp')html=srpPage();
  else if(h==='#/highwc')html=highWcPage();
  else if(h==='#/basins')html=section('آبار على أحواض',D.basins.map(r=>({...r,basin:false})),'آبار على أحواض — برّه قوة المحطة، كل بئر بأرقامه وآخر سجل ليه في المصدر.');
  else if(h==='#/field')html=fieldPage();
  else if(h.startsWith('#/search/'))html=searchPage(decodeURIComponent(h.slice(9)));
  else html=home();
  $('#app').innerHTML=html;
  window.scrollTo(0,0);
}
$('#search').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.value.trim())location.hash='#/search/'+encodeURIComponent(e.target.value.trim());
});
fetch('data.json?v='+Date.now()).then(r=>r.json()).then(d=>{
  D=d;
  $('#dateBadge').textContent='📅 تاريخ البيانات: '+d.meta.data_date_ar;
  render();
}).catch(()=>{$('#app').textContent='حصلت مشكلة في تحميل البيانات، جرّب تفتح تاني.'});
addEventListener('hashchange',()=>{if(D)render()});
if('serviceWorker' in navigator){
  let refreshing=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(refreshing)return;refreshing=true;location.reload();
  });
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'})
    .then(reg=>reg.update()).catch(()=>{});
}
