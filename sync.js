'use strict';
(function(){
 const elById=id=>document.getElementById(id);
 const URL='https://cnwsmszsgumhdoydntyq.supabase.co';
 const KEY='sb_publishable_4A8GmllwDZD3UoGKulTeLA_0jLtA4tr';
 let client=null,ownerId=null,householdId=null,busy=false,lastSuccess=0,lastPublished='';
 const status=text=>{elById('syncStatus').textContent=text};
 const cashLabel=v=>money(v);
 function importedIds(){return new Set(Object.values(data.months).flatMap(m=>m.entries.filter(x=>x.familyExpenseId).map(x=>x.familyExpenseId)))}
 function unmatched(){return Object.values(data.months).flatMap(m=>m.entries).filter(x=>x.familyExpenseId&&x.cardAmount>0&&!x.bankMatched)}
 function updateCloseProtection(){
  // لا نغير زر الإغلاق نهائياً؛ يتم فحص كل الشروط قبل معالجة النقر
 }
 function bankReview(){
  const root=elById('bankMatchList');root.replaceChildren();
  const matches=[];
  for(const [mk,m] of Object.entries(data.months)){
   for(const x of m.entries)if(x.familyExpenseId&&x.cardAmount>0&&!x.bankMatched)matches.push({mk,m,x});
  }
  if(!matches.length){root.append(el('p','muted','لا توجد مشتريات مشتركة تنتظر المطابقة مع كشف البنك.'));return}
  for(const {mk,m,x} of matches){
   const row=el('div','notice');row.style.margin='9px 0';
   row.append(el('strong','',x.note||'شراء مشترك'));
   row.append(el('p','muted',x.date+' · '+name(x.category)+' · كارت '+cashLabel(x.cardAmount)+' · '+(x.cardLabel||'غير محدد')+' · '+cycleName(mk)));
   const btn=el('button','smallbtn primary','تمت المطابقة مع كشف البنك');
   btn.type='button';btn.disabled=m.closed;
   btn.addEventListener('click',()=>{
    if(m.closed)return;
    if(!confirm('تأكيد ظهور عملية '+cashLabel(x.cardAmount)+' بكشف البنك؟\nهذه مطابقة فقط، وليست إيداع كاش أو خصماً جديداً.'))return;
    x.bankMatched=true;x.bankMatchedDate=today();
    if(!save()){delete x.bankMatched;delete x.bankMatchedDate;return}
    render();
   });
   row.append(btn);root.append(row)
  }
 }
 const previousRender=render;
 render=function(){previousRender();bankReview();updateCloseProtection()};
 async function owner(){
  const {data:a,error:authError}=await client.auth.getUser();
  if(authError)throw authError;
  if(!a.user){householdId=null;ownerId=null;elById('syncLogin').classList.remove('hide');elById('syncSignOut').classList.add('hide');status('الدخول مطلوب: سجّل حساب أحمد لتفعيل المزامنة.');return false}
  const {data:h,error}=await client.from('family_households').select('id').eq('owner_id',a.user.id).limit(1);
  if(error)throw error;
  if(!h?.length){ownerId=null;householdId=null;elById('syncLogin').classList.add('hide');elById('syncSignOut').classList.remove('hide');status('الحساب الحالي ليس مدير العائلة؛ لا يمكن مزامنة الدفتر الخاص.');return false}
  ownerId=a.user.id;householdId=h[0].id;
  elById('syncLogin').classList.add('hide');elById('syncSignOut').classList.remove('hide');
  return true;
 }
 function publicBudgetSnapshot(){
  const months={};
  for(const [key,m] of Object.entries(data.months)){
   months[key]={start:balance(m),carry:{},entries:[],closed:!!m.closed,
    cycleStart:m.cycleStart||null,cycleEnd:m.cycleEnd||null};
  }
  const ids=[...importedIds()].sort();
  return {version:2,envs:data.envs,active:data.active,months,syncIncludedIds:ids};
 }
 async function publishBalances(){
  if(!client||!ownerId||!householdId)return false;
  const snapshot=publicBudgetSnapshot(),encoded=JSON.stringify(snapshot);
  if(encoded===lastPublished)return true;
  const {error}=await client.from('family_budget_public')
   .upsert({household_id:householdId,budget_data:snapshot,updated_by:ownerId,updated_at:new Date().toISOString()},{onConflict:'household_id'});
  if(error)throw error;
  lastPublished=encoded;return true;
 }

 function makeLedgerEntry(x,previous=null){
  const sameCard=previous&&previous.cardAmount===x.card_pence
   &&previous.cardLabel===(x.card_label||'')
   &&previous.date===x.spent_on;
  const matched=x.card_pence===0||!!(sameCard&&previous.bankMatched);
  return {
   type:'expense',category:x.envelope_key,to:null,amount:x.amount_pence,
   cashAmount:x.cash_pence,cardAmount:x.card_pence,
   cardPending:false,cardSettled:false,cardLabel:x.card_label||'',
   date:x.spent_on,note:String(x.note||'شراء عائلي').slice(0,160),
   actorName:x.actor_name||'غير محدد',familyExpenseId:x.id,
   bankMatched:matched,bankMatchedDate:matched&&sameCard?previous.bankMatchedDate:null
  };
 }
 function sameLedgerEntry(a,b){
  return ['category','amount','cashAmount','cardAmount','cardLabel','date','note','actorName','bankMatched']
   .every(k=>a[k]===b[k]);
 }
 async function sync(silent=false){
  if(!client||busy)return false;
  busy=true;elById('syncNow').disabled=true;
  try{
   if(!(await owner()))return false;
   const {data:rows,error}=await client.from('family_expense_entries')
    .select('id,envelope_key,amount_pence,cash_pence,card_pence,spent_on,note,card_label,actor_name,created_at,updated_at,deleted_at')
    .eq('household_id',householdId).order('created_at',{ascending:true}).limit(1000);
   if(error)throw error;
   if(rows.length===1000)throw Error('وصل السجل إلى حد المراجعة 1000؛ يلزم تقسيم الاستيراد قبل المتابعة.');
   const bad=rows.filter(x=>!x.deleted_at&&(
    !/^[0-9a-f-]{36}$/i.test(x.id)||!validDate(x.spent_on)
    ||!data.envs.some(e=>e[0]===x.envelope_key)
    ||!Number.isSafeInteger(x.amount_pence)||x.amount_pence<=0
    ||!Number.isSafeInteger(x.cash_pence)||x.cash_pence<0
    ||!Number.isSafeInteger(x.card_pence)||x.card_pence<0
    ||x.cash_pence+x.card_pence!==x.amount_pence));
   if(bad.length)throw Error('هناك '+bad.length+' عملية غير صالحة؛ لم تتغير الأرصدة.');
   if(editEntry!==null)throw Error('أنهِ تعديل المصروف المحلي الحالي أولاً.');
   const changes=[];
   const existing=new Map();
   for(const [key,m] of Object.entries(data.months)){
    m.entries.forEach((t,index)=>{if(t.familyExpenseId)existing.set(t.familyExpenseId,{key,m,index,t})});
   }
   const current=data.months[data.active];
   for(const x of rows){
    const found=existing.get(x.id);
    if(x.deleted_at){
     if(found){if(found.m.closed)throw Error('عملية أُلغيَت في دورة مغلقة؛ يلزم مراجعة يدوية');
      changes.push({kind:'remove',found})}
     continue;
    }
    if(found){
     const updated=makeLedgerEntry(x,found.t);
     if(!sameLedgerEntry(updated,found.t)){
      if(found.m.closed)throw Error('تغيير مصروف في دورة مغلقة؛ يلزم مراجعة يدوية');
      if(found.t.cardSettled||(found.t.cardAmount>0&&found.t.bankMatched))
       throw Error('تغيير عملية تمت تسويتها أو مطابقتها؛ يلزم مراجعة يدوية');
      changes.push({kind:'update',found,entry:updated});
     }
    }else{
     if(!current||current.closed)throw Error('الدورة الحالية مغلقة؛ لا يمكن إدخال مصاريف جديدة');
     const duplicate=current.entries.some(t=>!t.familyExpenseId&&t.type==='expense'
      &&t.category===x.envelope_key&&t.date===x.spent_on&&t.amount===x.amount_pence
      &&String(t.note||'').trim().toLowerCase()===String(x.note||'').trim().toLowerCase());
     if(duplicate)throw Error('مصروف يشبه عملية محلية مسجلة يدوياً؛ راجعه قبل مزامنته.');
     changes.push({kind:'add',entry:makeLedgerEntry(x)});
    }
   }
   if(!changes.length){
    await publishBalances();lastSuccess=Date.now();
    status('المزامنة تعمل ✅ لا توجد تغييرات جديدة · آخر فحص '+new Date().toLocaleTimeString('ar-GB'));
    return true;
   }
   const replacements={};
   for(const [key,m] of Object.entries(data.months))replacements[key]=m.entries.slice();
   for(const c of changes){
    if(c.kind==='add')replacements[data.active].push(c.entry);
    else if(c.kind==='update')replacements[c.found.key][c.found.index]=c.entry;
    else if(c.kind==='remove')replacements[c.found.key][c.found.index]=null;
   }
   for(const [key,entries] of Object.entries(replacements)){
    replacements[key]=entries.filter(x=>x!==null);
    if(!validEntries({...data.months[key],entries:replacements[key]}))
     throw Error('المطابقة الحسابية فشلت للدورة '+key+'؛ لم نحفظ أي تغيير');
   }
   const originals={};
   for(const key of Object.keys(replacements)){originals[key]=data.months[key].entries;data.months[key].entries=replacements[key]}
   if(!save()){
    for(const key of Object.keys(originals))data.months[key].entries=originals[key];
    throw Error('تعذر حفظ المزامنة محلياً، لم تُعتمد التغييرات');
   }
   render();lastSuccess=Date.now();
   try{
    await publishBalances();
    status('تمت المزامنة ✅ '+changes.length+' تغييرات (إضافة أو تعديل أو إلغاء)؛ لا تكرار للخصم.');
   }catch(e){status('تم حفظ المصاريف محلياً، لكن تعذر تحديث الأرصدة المشتركة: '+e.message+'؛ اضغط مزامنة الآن.')}
   return true;
  }catch(e){
   status('تعذرت المزامنة: '+(e.message||'خطأ اتصال')+'. راجع البيانات قبل إعادة المحاولة.');
   return false;
  }finally{busy=false;elById('syncNow').disabled=false}
 }
 async function sourceRow(id){
  if(!client||!(await owner()))throw Error('لازم تسجيل دخول أحمد أولاً');
  const {data:r,error}=await client.from('family_expense_entries')
   .select('id,household_id,envelope_key,amount_pence,cash_pence,card_pence,spent_on,note,card_label,actor_name,deleted_at,updated_at')
   .eq('household_id',householdId).eq('id',id).single();
  if(error)throw error;
  if(r.deleted_at)throw Error('هذه العملية ملغاة مسبقاً');
  const found=Object.entries(data.months).flatMap(([k,m])=>m.entries.filter(t=>t.familyExpenseId===id).map(t=>({k,m,t})))[0];
  if(!found)throw Error('العملية غير موجودة في دفتر أحمد. اضغط مزامنة الآن.');
  if(found.m.closed)throw Error('الدورة مغلقة ولا يمكن تغيير العملية');
  if(found.t.cardSettled||(found.t.cardAmount>0&&found.t.bankMatched))
   throw Error('تمت تسوية العملية أو مطابقة كارتها مع البنك؛ لا يمكن تغييرها');
  return r;
 }
 async function mutateCloud(id,kind){
  if(busy){alert('المزامنة جارية. حاول بعد اكتمالها.');return}
  try{
   const r=await sourceRow(id);
   let values;
   if(kind==='delete'){
    if(!confirm('هل تريد إلغاء هذه العملية من سجل المصاريف والأرصدة في البرنامجين؟\nسيبقى أثر الإلغاء في قاعدة البيانات للتدقيق.'))return;
    values={deleted_at:new Date().toISOString()};
   }else{
    const rawNote=prompt('اسم المحل أو وصف المصروف:',r.note);if(rawNote===null)return;
    const note=rawNote.trim();if(!note||note.length>500)throw Error('الوصف يجب أن يكون من 1 إلى 500 حرف');
    const keys=data.envs.map(e=>e[0]);
    const key=prompt('مفتاح الظرف:\n'+data.envs.map(e=>e[0]+' = '+e[1]).join('\n'),r.envelope_key);
    if(key===null)return;if(!keys.includes(key.trim()))throw Error('الظرف غير موجود');
    const date=prompt('التاريخ YYYY-MM-DD:',r.spent_on);if(date===null)return;
    if(!validDate(date.trim()))throw Error('تاريخ غير صحيح');
    const cashInput=prompt('المدفوع كاش بالجنيه (£):',(r.cash_pence/100).toFixed(2));
    if(cashInput===null)return;
    const cardInput=prompt('المدفوع بالكارت بالجنيه (£):',(r.card_pence/100).toFixed(2));
    if(cardInput===null)return;
    const cash=parseOptional(cashInput),card=parseOptional(cardInput);
    if(cash===null||card===null||cash+card<=0)throw Error('مبلغ غير صحيح');
    const cardLabel=prompt('طريقة الدفع (كارت أحمد / كارت رنين / كارت آيات / نقداً فقط):',r.card_label);
    if(cardLabel===null)return;
    if(!['كارت أحمد','كارت رنين','كارت آيات','نقداً فقط'].includes(cardLabel.trim()))
     throw Error('اختَر طريقة دفع صحيحة');
    if((card>0&&cardLabel.trim()==='نقداً فقط')||(card===0&&cardLabel.trim()!=='نقداً فقط'))
     throw Error('طريقة الدفع لا تتطابق مع مبلغ الكارت');
    const whoInput=prompt('المصروف باسم منو؟ (أحمد / رنين / آيات / كمولي):',r.actor_name==='غير محدد'?'أحمد':r.actor_name);
    if(whoInput===null)return;
    const who=whoInput.trim();if(!['أحمد','رنين','آيات','كمولي'].includes(who))throw Error('اختَر اسماً من أفراد العائلة');
    if(!confirm('تأكيد تعديل العملية؟\n'+note+' · '+money(cash+card)+'\nباسم '+who+' · تنعكس التغييرات على البرنامجين بعد المزامنة.'))return;
    values={note,envelope_key:key.trim(),spent_on:date.trim(),cash_pence:cash,card_pence:card,amount_pence:cash+card,card_label:cardLabel.trim(),actor_name:who};
   }
   const {data:rows,error}=await client.from('family_expense_entries')
    .update(values).eq('household_id',householdId).eq('id',id)
    .eq('updated_at',r.updated_at).select('id');
   if(error)throw error;
   if(!rows?.length)throw Error('تم تعديل العملية في جهاز آخر قبل الحفظ؛ أعد المحاولة بعد تحديث السجل');
   const synced=await sync();
   if(synced)alert(kind==='delete'?'تم إلغاء العملية ومزامنة الدفتر ✅':'تم تعديل العملية ومزامنة الدفتر ✅');
   else alert('حُفظ التغيير في السحابة، لكن دفتر أحمد لم يتحدث بعد. اضغط «مزامنة الآن»؛ لا تكرر العملية.');
  }catch(e){alert('لم يكتمل '+(kind==='delete'?'الإلغاء':'التعديل')+': '+(e.message||String(e)))}
 }
 window.familyEditExpense=id=>mutateCloud(id,'edit');
 window.familyDeleteExpense=id=>mutateCloud(id,'delete');

 elById('syncNow').addEventListener('click',()=>sync());
 elById('syncSignIn').addEventListener('click',async()=>{
  elById('syncSignIn').disabled=true;
  try{
   if(!client)throw Error('لا يوجد اتصال بـSupabase');
   const {error}=await client.auth.signInWithPassword({email:elById('syncEmail').value.trim(),password:elById('syncPassword').value});
   elById('syncPassword').value='';
   if(error)throw error;
   await sync();
  }catch(e){status('لم يتم الدخول: '+e.message)}finally{elById('syncSignIn').disabled=false}
 });
 elById('syncSignOut').addEventListener('click',async()=>{if(!client)return;await client.auth.signOut();await owner()});
 // منع إغلاق الدورة إذا توجد معاملات كارت غير مطابقة أو لم تكتمل مزامنة حديثة
 elById('closeMonth').addEventListener('click',event=>{
  if(unmatched().length){event.preventDefault();event.stopImmediatePropagation();alert('مشتريات كارت مشتركة تحتاج المطابقة مع كشف البنك قبل الإغلاق.');return}
  if(!client||!ownerId||!lastSuccess||Date.now()-lastSuccess>65000||busy){
   event.preventDefault();event.stopImmediatePropagation();
   alert('قبل إغلاق الشهر، اضغط «مزامنة الآن» وتأكد أن الاتصال ناجح، ثم أغلق الدورة خلال دقيقة.');return;
  }
 },true);
 if(!window.supabase?.createClient){status('مكتبة Supabase لم تُحمّل. الحسابات المحلية آمنة؛ أعد فتح التطبيق مع الإنترنت.');bankReview();return}
 client=window.supabase.createClient(URL,KEY);
 owner().then(ok=>{if(ok)sync(true)}).catch(e=>status('لم يكتمل الاتصال: '+e.message));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ownerId)sync(true)});
 // بعد نجاح إغلاق الدورة الأساسية يُنشر للأعضاء فقط ملخص الأظرف الخالي من الفواتير والتفاصيل الخاصة.
 let observedCycle=data.active;
 elById('closeMonth').addEventListener('click',()=>{
  if(data.active!==observedCycle){observedCycle=data.active;publishBalances()
   .then(()=>{status('نُشرت أرصدة الدورة الجديدة للعائلة ✅')})
   .catch(e=>status('أُغلقت الدورة محلياً لكن تعذّر تحديث الأرصدة المشتركة: '+e.message+'؛ جرّب «مزامنة الآن».'))}
 });
 setInterval(()=>{if(!document.hidden&&ownerId)sync(true)},45000);
 bankReview();
})();