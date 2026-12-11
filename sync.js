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
 async function sync(silent=false){
  if(!client||busy)return false;
  busy=true;elById('syncNow').disabled=true;
  try{
   if(!(await owner()))return false;
   const {data:rows,error}=await client.from('family_expense_entries')
    .select('id,envelope_key,amount_pence,cash_pence,card_pence,spent_on,note,card_label,created_at')
    .eq('household_id',householdId).order('created_at',{ascending:true}).limit(1000);
   if(error)throw error;
   if(rows.length===1000)throw Error('العدد كبير ولا يمكن ضمان جلب كل العمليات؛ يلزم ترحيل مرحلي آمن.');
   const known=importedIds(),pending=rows.filter(x=>!known.has(x.id));
   const bad=pending.filter(x=>!/^[0-9a-f-]{36}$/i.test(x.id)
    ||!validDate(x.spent_on)||!data.envs.some(e=>e[0]===x.envelope_key)
    ||!Number.isSafeInteger(x.amount_pence)||x.amount_pence<=0
    ||!Number.isSafeInteger(x.cash_pence)||x.cash_pence<0
    ||!Number.isSafeInteger(x.card_pence)||x.card_pence<0
    ||x.cash_pence+x.card_pence!==x.amount_pence);
   if(bad.length)throw Error('يوجد '+bad.length+' مصروف غير مكتمل، لذلك لم نُغيّر الأرصدة.');
   if(!pending.length){await publishBalances();lastSuccess=Date.now();status('المزامنة تعمل ✅ لا توجد مشتريات جديدة · آخر فحص '+new Date().toLocaleTimeString('ar-GB'));return true}
   const month=data.months[data.active];
   if(!month||month.closed)throw Error('الدورة الحالية مغلقة؛ لا يمكن تسجيل مصاريف جديدة.');
   if(editEntry!==null)throw Error('أكمل تعديل المصروف الحالي أولاً ثم أعد المزامنة.');
   const batch=pending.map(x=>({
    type:'expense',category:x.envelope_key,to:null,amount:x.amount_pence,
    cashAmount:x.cash_pence,cardAmount:x.card_pence,
    cardPending:false,cardSettled:false,cardLabel:x.card_label||'',
    date:x.spent_on,note:String(x.note||'شراء عائلي').slice(0,160),
    familyExpenseId:x.id,bankMatched:x.card_pence===0
   }));
   const suspected=pending.filter(x=>month.entries.some(t=>!t.familyExpenseId&&t.type==='expense'
    &&t.category===x.envelope_key&&t.date===x.spent_on&&t.amount===x.amount_pence
    &&String(t.note||'').trim().toLowerCase()===String(x.note||'').trim().toLowerCase()));
   if(suspected.length)throw Error('توجد '+suspected.length+' عملية شبيهة بمشتريات مسجلة يدوياً؛ راجعها قبل مزامنتها كي لا يصير خصم مزدوج.');
   const proposed=[...month.entries,...batch];
   if(!validEntries({...month,entries:proposed}))throw Error('لم تنجح المطابقة الحسابية قبل الترحيل.');
   const original=month.entries;month.entries=proposed;
   if(!save()){month.entries=original;throw Error('فشل حفظ النسخة المحلية؛ لم نعتمد المزامنة.')}
   await publishBalances();lastSuccess=Date.now();render();
   status('تم استيراد '+pending.length+' عملية جديدة ✅ بدون تكرار. راجع مشتريات الكارت مع كشف البنك قبل إغلاق الدورة.');
   return true;
  }catch(e){
   status('تعذرت المزامنة: '+(e.message||'خطأ اتصال')+'. لم تتغير الأرصدة بسبب الخطأ.');
   return false;
  }finally{busy=false;elById('syncNow').disabled=false}
 }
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