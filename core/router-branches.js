/* ===== core/router-branches.js — تبويب الفروع =====
 *
 * رسم صفحة الفروع، استيراد ملف حالة الفروع، وإرسال رسالة
 * للفروع (إيميل/واتساب)، ونافذة تعديل الفرع.
 *
 * Moved out of core/render-router.js — same functions, same names.
 */
async function downloadBranchStatusTemplate(){
  if(!(await ensureXlsxReady())){ alert('مكتبة Excel غير متاحة. تأكد من الاتصال بالإنترنت.'); return; }
  const headers=['رقم اللوحة','الفرع','حالة السيارة'];
  const examples=[
    ['ر ن س 6724','فرع الرياض','نشط'],
    ['ر ن س 6725','فرع جدة','تحت الصيانة'],
    ['ر ن س 6726','فرع الدمام','خارج الخدمة']
  ];
  const ws=XLSX.utils.aoa_to_sheet([headers,...examples]);
  ws['!cols']=[{wch:18},{wch:18},{wch:16}];
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,'تحديث فرع وحالة');
  XLSX.writeFile(wb,'نموذج-تحديث-فرع-وحالة.xlsx');
}
async function handleBranchStatusImport(file){
  if(!(await ensureXlsxReady())){ alert('مكتبة Excel غير متاحة. تأكد من الاتصال بالإنترنت.'); return; }
  let rows;
  try{
    const buf=await file.arrayBuffer();
    const wb=XLSX.read(buf,{type:'array',cellDates:true});
    const ws=wb.Sheets[wb.SheetNames[0]];
    rows=XLSX.utils.sheet_to_json(ws,{defval:''});
  }catch(e){
    alert('تعذر قراءة الملف.');
    return;
  }
  if(!rows.length){ alert('الملف فارغ.'); return; }

  const normPlate=typeof normalizePlateKey==='function'?normalizePlateKey:(p=>String(p||'').replace(/\s+/g,'').toLowerCase());
  const byPlate=new Map();
  fleet.forEach(c=>{ byPlate.set(normPlate(c.plate), c); });

  let updated=0, notFound=0, skipped=0;
  const changes=[];
  const changedIds=[];
  rows.forEach(row=>{
    let plate='', branch='', status='';
    Object.keys(row).forEach(h=>{
      const nh=String(h).replace(/\s+/g,'').toLowerCase();
      const field=typeof findField==='function'?findField(h):null;
      if(field==='plate'||nh.includes('لوح')||nh.includes('plate')) plate=row[h];
      else if(field==='branch'||nh.includes('فرع')||nh.includes('branch')) branch=row[h];
      else if(field==='carStatus'||nh.includes('حالة')||nh.includes('status')) status=row[h];
    });
    // fallback: columns by order
    const vals=Object.values(row);
    if(!plate && vals[0]) plate=vals[0];
    if(!branch && vals[1]!=null && vals[1]!=='') branch=vals[1];
    if(!status && vals[2]!=null && vals[2]!=='') status=vals[2];

    plate=String(plate||'').trim();
    branch=String(branch||'').trim();
    status=String(status||'').trim();
    if(!plate){ skipped++; return; }
    if(!branch && !status){ skipped++; return; }

    const car=byPlate.get(normPlate(plate));
    if(!car){ notFound++; return; }

    let changed=false;
    if(branch && String(car.branch||'').trim()!==branch){
      car.branch=branch;
      ensureBranchName(branch);
      changed=true;
    }
    if(status){
      // تطبيع بسيط للحالة
      let st=status;
      if(st.includes('صيان')) st='تحت الصيانة';
      else if(st.includes('خارج')) st='خارج الخدمة';
      else if(st==='نشط'||st==='ساري'||st.toLowerCase()==='active') st='نشط';
      if(String(car.carStatus||'').trim()!==st){
        car.carStatus=st;
        changed=true;
      }
    }
    if(changed){ updated++; changes.push(car.plate); changedIds.push(car.id); }
  });

  if(!updated){
    alert('لم يتم تحديث أي سيارة.\nغير موجودة: '+notFound+'\nتم تجاهل: '+skipped);
    return;
  }
  if(!confirm('سيتم تحديث '+updated+' سيارة (فرع و/أو حالة).\nمتابعة؟')) return;
  await saveData(changedIds);
  render();
  alert('تم تحديث '+updated+' سيارة.'+(notFound? '\nغير موجودة بالأسطول: '+notFound:'')+(skipped? '\nصفوف متجاهلة: '+skipped:''));
}

/* رسالة الفحص المنظمة لواتساب — نفس قاعدة الإيميل اليومي وتبويب «الفحص»: «يحتاج فحص» = أحمر/برتقالي،
   ومستبعد المسروق/المفقود/المحوّل واللي في طابور دفع الفحص. مجمّعة حسب الحالة وسطر واحد لكل سيارة. */
function inspectionNeeding(cars){
  const ok=cars.filter(c=>!/مسروق|مفقود|محول/.test(String(c.carStatus||'')));
  let tab=ok;
  try{
    if(typeof fleetForTab==='function'){
      const ids=new Set(fleetForTab('renewals', ok).map(c=>String(c.id)));
      tab=ok.filter(c=>ids.has(String(c.id)));
    }
  }catch(e){}
  return tab.filter(c=>{ const l=inspectionDisplayStatus(c.inspectionStatus).level; return l==='red'||l==='amber'; });
}

function buildInspectionBranchMessage(branchName){
  const st=branchStats(branchName);
  const cars=st.cars.filter(c=>!/مسروق|مفقود|محول/.test(String(c.carStatus||'')));
  const groups={red:[],amber:[]};
  inspectionNeeding(st.cars).forEach(c=>{ const l=inspectionDisplayStatus(c.inspectionStatus).level; if(groups[l]) groups[l].push(c); });
  const total=groups.red.length+groups.amber.length;
  const date=(typeof fmtDate==='function'?fmtDate(new Date()):new Date().toISOString().slice(0,10));
  const lines=['📋 *تقرير الفحص — '+branchName+'*','📅 '+date,'🚗 تحتاج فحصًا: *'+total+'* من '+cars.length,'————————————'];
  if(!total){
    lines.push('✅ كل سيارات الفرع مفحوصة.');
  }else{
    const MAX=80; let n=0, cut=0;
    [['red','⛔ لم تُفحص'],['amber','⚠️ تحتاج فحص']].forEach(([key,title])=>{
      const list=groups[key]; if(!list.length) return;
      lines.push('', '*'+title+' ('+list.length+')*');
      list.forEach(c=>{ if(n>=MAX){ cut++; return; } n++; lines.push(n+') '+(c.plate||'—')); });
    });
    if(cut) lines.push('', '… و '+cut+' سيارة أخرى (التفاصيل في المنصة)');
    lines.push('', 'برجاء إجراء الفحص وتحديث حالته في المنصة. شكرًا 🙏');
  }
  lines.push('————————————','منصة يهماء');
  return lines.join('\n');
}

function buildBranchMessage(branchName, kind){
  if(kind==='insp') return buildInspectionBranchMessage(branchName);
  const st=branchStats(branchName);
  const lines=[];
  const title=kind==='insp'?'السيارات غير المفحوصة':kind==='card'?'الكروت التي تحتاج متابعة':kind==='lic'?'الرخص التي تحتاج متابعة':'ملخص جاهزية الفرع';
  lines.push('📋 *'+title+'*');
  lines.push('الفرع: *'+branchName+'*');
  lines.push('التاريخ: '+(typeof fmtDate==='function'?fmtDate(new Date()):new Date().toISOString().slice(0,10)));
  lines.push('————————————');
  let list=st.cars;
  if(kind==='insp') list=st.cars.filter(c=>inspectionDisplayStatus(c.inspectionStatus).level!=='green');
  else if(kind==='card') list=st.cars.filter(c=>cardDisplayStatus(c.cardExpiry,c.cardStatus).level!=='green');
  else if(kind==='lic') list=st.cars.filter(c=>licenseDisplayStatus(c.licenseExpiry).level!=='green');
  else if(kind==='summary'){
    lines.push('إجمالي السيارات: '+st.total);
    lines.push('جاهزة: '+st.ready);
    lines.push('تحتاج فحص: '+st.insp);
    lines.push('كارت يحتاج متابعة: '+st.card);
    lines.push('رخصة تحتاج متابعة: '+st.lic);
    lines.push('————————————');
    lines.push('مرسل من نظام إدارة الأسطول');
    return lines.join('\n');
  }
  lines.push('العدد: *'+list.length+'*');
  lines.push('————————————');
  if(!list.length) lines.push('✅ لا توجد عناصر.');
  else list.slice(0,80).forEach((c,i)=>{
    lines.push((i+1)+') '+(c.plate||'—')+' | '+(c.carStatus||'—'));
    if(kind==='insp') lines.push('   الفحص: '+inspectionDisplayStatus(c.inspectionStatus).label);
    if(kind==='card') lines.push('   الكارت: '+cardDisplayStatus(c.cardExpiry,c.cardStatus).label+(c.cardExpiry?' | '+fmtDate(c.cardExpiry):''));
    if(kind==='lic') lines.push('   الرخصة: '+licenseDisplayStatus(c.licenseExpiry).label+(c.licenseExpiry?' | '+fmtDate(c.licenseExpiry):''));
  });
  if(list.length>80) lines.push('… و '+(list.length-80)+' أخرى');
  lines.push('————————————');
  lines.push('مرسل من نظام إدارة الأسطول');
  return lines.join('\n');
}
function emailBranch(branchName, kind){
  const b=getBranchByName(branchName);
  const to=(b&&b.email)||'';
  const subject='تقرير '+(kind==='insp'?'الفحص':kind==='card'?'الكارت':kind==='lic'?'الرخصة':'الجاهزية')+' — فرع '+branchName;
  const body=buildBranchMessage(branchName, kind||'summary');
  const email=to||prompt('بريد الفرع (أو اتركه فارغًا واختر من برنامج البريد):', '')||'';
  window.location.href='mailto:'+encodeURIComponent(email)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
}
/* فتح مباشر لمحادثة الفرع برسالة نصية — من غير تجهيز PDF.
   الرقم المتسجل هو المصدر؛ لو مش موجود نسأل مرة ونحفظه. */
function whatsappBranchText(branchName, kind){
  const b=getBranchByName(branchName);
  let phone=(b&&b.phone)?String(b.phone).trim():'';
  if(!phone){
    const asked=prompt('رقم واتساب فرع «'+branchName+'» (مثال: 2010xxxxxxxx)','');
    if(asked!==null && String(asked).trim()){
      phone=String(asked).trim();
      if(b){ b.phone=phone; saveBranches(); }
    }
  }
  const text=buildBranchMessage(branchName, kind||'insp');
  if(phone && typeof shareOnWhatsApp==='function'){
    shareOnWhatsApp(text, phone);
  }else{
    shareOnWhatsApp(text, null);
  }
}

function whatsappBranch(branchName, kind){
  const b=getBranchByName(branchName);
  /* الرقم المتسجّل للفرع هو المصدر الأساسي — لو موجود ندخل محادثته على طول
     من غير أي prompt. لو مش مسجّل، نسأل مرة ونحفظه في دليل الفروع. */
  let phone=(b&&b.phone)?String(b.phone).trim():'';
  if(!phone){
    const asked=prompt('رقم واتساب فرع «'+branchName+'» (مثال: 2010xxxxxxxx)\nاتركه فارغًا لاختيار جهة الاتصال يدويًا:','');
    if(asked!==null && String(asked).trim()){
      phone=String(asked).trim();
      if(b){ b.phone=phone; saveBranches(); }
    }
  }
  const st=branchStats(branchName);
  let list=st.cars, title='ملخص فرع '+branchName, headers, rows, filename;
  kind=kind||'summary';
  if(kind==='insp'){
    list=st.cars.filter(c=>inspectionDisplayStatus(c.inspectionStatus).level!=='green');
    title='غير المفحوصة — فرع '+branchName;
    headers=['رقم اللوحة','الماركة','الفرع','المالك','حالة السيارة','حالة الفحص','حالة الرخصة','انتهاء الرخصة'];
    rows=carsToInspRows(list);
    filename='فحص-'+branchName+'-'+todayStr();
  }else if(kind==='card'){
    list=st.cars.filter(c=>cardDisplayStatus(c.cardExpiry,c.cardStatus).level!=='green');
    title='كروت تحتاج متابعة — فرع '+branchName;
    headers=['رقم اللوحة','الماركة','الفرع','رقم الكارت','حالة السيارة','حالة الكارت','انتهاء الكارت','التأمين'];
    rows=carsToCardRows(list);
    filename='كارت-'+branchName+'-'+todayStr();
  }else if(kind==='lic'){
    list=st.cars.filter(c=>licenseDisplayStatus(c.licenseExpiry).level!=='green');
    title='رخص تحتاج متابعة — فرع '+branchName;
    headers=['رقم اللوحة','الماركة','الفرع','المالك','حالة السيارة','حالة الرخصة','انتهاء الرخصة'];
    rows=list.map(c=>[c.plate||'—',c.brand||'—',c.branch||'—',c.owner||'—',c.carStatus||'—',licenseDisplayStatus(c.licenseExpiry).label,fmtDate(c.licenseExpiry)]);
    filename='رخصة-'+branchName+'-'+todayStr();
  }else{
    title='ملخص جاهزية — فرع '+branchName;
    headers=['البند','العدد'];
    rows=[['إجمالي السيارات',String(st.total)],['جاهزة',String(st.ready)],['تحتاج فحص',String(st.insp)],['كارت يحتاج متابعة',String(st.card)],['رخصة تحتاج متابعة',String(st.lic)]];
    filename='ملخص-'+branchName+'-'+todayStr();
  }
  sharePdfOnWhatsApp({
    title,
    subtitle:'فرع '+branchName+' — '+list.length+' سجل',
    headers,
    rows,
    phone:String(phone||'').trim(),
    filename,
    caption:'📋 '+title+' ('+list.length+') — مرفق PDF',
    fallbackText:buildBranchMessage(branchName, kind),
    /* افتح محادثة الرقم المتسجّل فوراً داخل ضغطة الزر */
    openWaNow: !!phone,
    waText: buildBranchMessage(branchName, kind)
  });
}

/* عدد سيارات الفرع المطلوب فحصها — نفس قاعدة الرسالة والإيميل اليومي */
function branchInspectionPending(branchName){
  return inspectionNeeding(branchStats(branchName).cars).length;
}

/* واتساب لكل الفروع بالدور — مفيش إرسال تلقائي: كل فرع بيفتح محادثته والرسالة جاهزة
   وأنت اللي بتضغط إرسال. بيتخطى الفرع اللي مفيش له رقم أو مفيش عنده سيارات محتاجة فحص. */
function whatsappAllBranches(){
  const old=document.getElementById('wa-all-overlay'); if(old) old.remove();
  const list=[...branches].sort((a,b)=>String(a.name).localeCompare(String(b.name),'ar'));
  const queue=[], noPhone=[], nothingDue=[];
  list.forEach(b=>{
    const n=branchInspectionPending(b.name);
    const phone=String(b.phone||'').trim();
    if(!n) nothingDue.push(b.name);
    else if(!phone) noPhone.push(b.name+' ('+n+')');
    else queue.push({name:b.name,phone,n});
  });
  const ov=document.createElement('div');
  ov.id='wa-all-overlay'; ov.className='overlay'; ov.style.display='flex';
  document.body.appendChild(ov);
  const close=()=>ov.remove();
  let i=0, opened=0, skippedByUser=0, openedThis=false;
  const shell=inner=>'<div class="modal" style="max-width:520px" role="dialog" aria-modal="true">'+inner+'</div>';
  function drawIntro(){
    ov.innerHTML=shell(
      '<h2>📲 واتساب لكل الفروع</h2>'+
      '<p>هتمشي على الفروع واحد واحد: يفتح واتساب برسالة الفحص جاهزة، تضغط إرسال، وترجع تضغط «التالي». مفيش حاجة بتتبعت تلقائي.</p>'+
      '<p><b>هيتفتح: '+queue.length+' فرع</b></p>'+
      (noPhone.length?'<p style="color:#B45309">متخطى لأن مفيش رقم واتساب ('+noPhone.length+'): '+escapeHtml(noPhone.join('، '))+'</p>':'')+
      (nothingDue.length?'<p style="color:#667085">متخطى لأن مفيش سيارات محتاجة فحص ('+nothingDue.length+')</p>':'')+
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">'+
      '<button type="button" class="btn btn-ghost" id="wa-all-close">إغلاق</button>'+
      (queue.length?'<button type="button" class="btn btn-whatsapp" id="wa-all-start">ابدأ</button>':'')+
      '</div>');
    ov.querySelector('#wa-all-close').onclick=close;
    const st=ov.querySelector('#wa-all-start'); if(st) st.onclick=()=>{ i=0; drawStep(); };
  }
  function drawStep(){
    if(i>=queue.length){
      ov.innerHTML=shell('<h2>✅ خلصنا</h2><p>اتفتح واتساب لـ '+opened+' فرع'+(skippedByUser?'، وتخطيت '+skippedByUser+' بنفسك':'')+'.</p>'+
        '<div style="display:flex;justify-content:flex-end;margin-top:14px"><button type="button" class="btn btn-primary" id="wa-all-close">إغلاق</button></div>');
      ov.querySelector('#wa-all-close').onclick=close; return;
    }
    const q=queue[i]; openedThis=false;
    ov.innerHTML=shell(
      '<h2>الفرع '+(i+1)+' من '+queue.length+'</h2>'+
      '<p style="font-size:18px"><b>'+escapeHtml(q.name)+'</b> — '+q.n+' سيارة تحتاج فحص</p>'+
      '<p>١) اضغط «افتح واتساب» ٢) اضغط إرسال في واتساب ٣) ارجع هنا واضغط «التالي».</p>'+
      '<div style="display:flex;gap:8px;justify-content:space-between;margin-top:14px;flex-wrap:wrap">'+
      '<button type="button" class="btn btn-ghost" id="wa-all-close">إيقاف</button>'+
      '<span><button type="button" class="btn btn-whatsapp" id="wa-all-open">📲 افتح واتساب</button> '+
      '<button type="button" class="btn btn-ghost" id="wa-all-next">تخطي ▶</button></span></div>');
    ov.querySelector('#wa-all-close').onclick=close;
    ov.querySelector('#wa-all-open').onclick=()=>{
      shareOnWhatsApp(buildBranchMessage(q.name,'insp'), q.phone);
      if(!openedThis){ opened++; openedThis=true; }
      const nx=ov.querySelector('#wa-all-next'); if(nx) nx.textContent='التالي ▶';
    };
    ov.querySelector('#wa-all-next').onclick=()=>{ if(!openedThis) skippedByUser++; i++; drawStep(); };
  }
  drawIntro();
}

function renderBranches(content){
  return window.YahmaBranches.render(content, {
    fleet,
    getBranches: () => branches,
    replaceBranches: next => { branches = next; },
    ensureBranchName,
    branchStats,
    openBranchModal,
    saveBranches,
    emailBranch,
    whatsappBranch,
    whatsappBranchText,
    whatsappAllBranches,
    downloadBranchStatusTemplate,
    escapeHtml
  });
}

function openBranchModal(id){
  const existing=id?branches.find(b=>b.id===id):null;
  editingBranchId=id||null;
  const name=existing?existing.name:'';
  const email=existing?existing.email:'';
  const phone=existing?existing.phone:'';
  const manager=existing?existing.manager:'';
  const notes=existing?existing.notes:'';
  const overlay=document.createElement('div');
  overlay.className='overlay';
  overlay.id='branch-overlay';
  overlay.style.display='flex';
  overlay.innerHTML=`<div class="modal" style="max-width:480px">
    <h2>${existing?'تعديل فرع':'إضافة فرع'}</h2>
    <div class="field-grid">
      <div class="field full"><label for="br-f-name">اسم الفرع *</label><input id="br-f-name" value="${escapeHtml(name)}"></div>
      <div class="field"><label for="br-f-manager">المسؤول</label><input id="br-f-manager" value="${escapeHtml(manager)}"></div>
      <div class="field"><label for="br-f-phone">واتساب</label><input id="br-f-phone" value="${escapeHtml(phone)}" placeholder="2010xxxxxxxx"></div>
      <div class="field full"><label for="br-f-email">الإيميل</label><input id="br-f-email" type="email" value="${escapeHtml(email)}" placeholder="branch@example.com"></div>
      <div class="field full"><label for="br-f-notes">ملاحظات</label><textarea id="br-f-notes">${escapeHtml(notes)}</textarea></div>
    </div>
    <div class="modal-actions">
      <div></div>
      <div class="modal-actions-right">
        <button class="btn btn-ghost" id="br-cancel">إلغاء</button>
        <button class="btn btn-primary" id="br-save">حفظ</button>
      </div>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('#br-cancel').onclick=()=>overlay.remove();
  overlay.onclick=e=>{ if(e.target===overlay) overlay.remove(); };
  overlay.querySelector('#br-save').onclick=()=>{
    const n=(document.getElementById('br-f-name')?.value||'').trim();
    if(!n){ alert('اسم الفرع مطلوب'); return; }
    const data={
      name:n,
      manager:(document.getElementById('br-f-manager')?.value||'').trim(),
      phone:(document.getElementById('br-f-phone')?.value||'').trim(),
      email:(document.getElementById('br-f-email')?.value||'').trim(),
      notes:(document.getElementById('br-f-notes')?.value||'').trim()
    };
    if(editingBranchId){
      const b=branches.find(x=>x.id===editingBranchId);
      if(b) Object.assign(b,data);
    }else{
      branches.push({id:'b'+Date.now()+Math.floor(Math.random()*999),...data});
    }
    saveBranches();
    overlay.remove();
    if(currentTab==='branches') render();
    else {
      const cb=document.getElementById('count-branches'); if(cb) cb.textContent=branches.length;
    }
  };
}

