// Browser persistence helpers. All stored values are JSON.
const STORAGE_KEYS={scenarios:'emi:scenarios',settings:'emi:settings'};
function readStore(key,fallback){try{const raw=localStorage.getItem(key);return raw===null?fallback:JSON.parse(raw)}catch(error){return fallback}}
function writeStore(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch(error){return false}}

;
// Pure calculation and presentation helpers for the EMI planner.
const money=value=>'₹'+Math.round(Number(value)||0).toLocaleString('en-IN');
const safeText=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const emiFor=(principal,annualRate,months)=>{
  const monthlyRate=annualRate/1200;
  if(monthlyRate===0)return Math.round(principal/months);
  const factor=Math.pow(1+monthlyRate,months);
  return Math.round(principal*monthlyRate*factor/(factor-1));
};
function buildSchedule(principal,annualRate,months,baseEmi=emiFor(principal,annualRate,months),prepay={}){
  const rate=annualRate/1200,rows=[];let balance=principal,interestTotal=0;
  for(let month=1;month<=months&&balance>0.0001;month++){
    const opening=balance,interest=Math.round(opening*rate);
    const regularPrincipal=Math.max(0,baseEmi-interest);
    const monthlyExtra=Math.max(0,Number(prepay.monthly)||0);
    const lumpExtra=month===(Number(prepay.lumpMonth)||-1)?Math.max(0,Number(prepay.lump)||0):0;
    const requestedExtra=monthlyExtra+lumpExtra;
    const principalPaid=month===months?balance:Math.min(balance,regularPrincipal+requestedExtra);
    const extraPaid=month===months?Math.min(requestedExtra,Math.max(0,principalPaid-regularPrincipal)):Math.min(Math.max(0,principalPaid-regularPrincipal),requestedExtra);
    const actualEmi=interest+Math.min(regularPrincipal,balance,principalPaid-extraPaid);
    const totalPayment=interest+principalPaid;
    balance=Math.max(0,opening-principalPaid);
    interestTotal+=interest;
    rows.push({month,opening,emi:actualEmi,extra:extraPaid,payment:totalPayment,interest,principal:principalPaid,closing:balance});
  }
  if(rows.length&&rows[rows.length-1].closing!==0){
    const last=rows[rows.length-1];last.principal+=last.closing;last.payment+=last.closing;last.closing=0;
  }
  return {rows,months:rows.length,interestTotal,totalPaid:rows.reduce((sum,row)=>sum+row.payment,0),emi:baseEmi};
}
function affordableLoan(maxEmi,annualRate,months){
  if(maxEmi<=0)return 0;const rate=annualRate/1200;
  if(rate===0)return Math.round(maxEmi*months);
  const factor=Math.pow(1+rate,months);
  return Math.round(maxEmi*(factor-1)/(rate*factor));
}
function effectiveAnnualCost(netReceived,emi,months){
  if(netReceived<=0||emi<=0)return 0;let low=0,high=1;
  for(let i=0;i<80;i++){const rate=(low+high)/2;let present=0;for(let month=1;month<=months;month++)present+=emi/Math.pow(1+rate,month);if(present>netReceived)low=rate;else high=rate;}
  return (Math.pow(1+low,12)-1)*100;
}
function yearlySummary(rows){
  const years=[];for(const row of rows){const index=Math.floor((row.month-1)/12);years[index]??={year:index+1,interest:0,principal:0,closing:0};years[index].interest+=row.interest;years[index].principal+=row.principal;years[index].closing=row.closing;}return years;
}
function svgInterestChart(baseRows,extraRows){
  const cumulative=rows=>{let sum=0;return rows.map(row=>(sum+=row.interest));};
  const a=cumulative(baseRows),b=cumulative(extraRows),max=Math.max(a.at(-1)||0,b.at(-1)||0,1),width=700,height=190,left=48,right=12,top=14,bottom=28;
  const x=(i,len)=>left+(i/Math.max(1,len-1))*(width-left-right),y=value=>top+(1-value/max)*(height-top-bottom);
  const points=values=>values.map((v,i)=>`${x(i,values.length).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const ticks=[0,.5,1].map(t=>`<g><line x1="${left}" x2="${width-right}" y1="${y(max*t)}" y2="${y(max*t)}" stroke="#e5e9f1" stroke-dasharray="4 4"/><text x="2" y="${y(max*t)+4}">${Math.round(max*t/1000)}k</text></g>`).join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cumulative interest chart. Original ${money(a.at(-1)||0)}, with prepayment ${money(b.at(-1)||0)}">${ticks}<polyline points="${points(a)}" fill="none" stroke="#a0a9bd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><polyline points="${points(b)}" fill="none" stroke="#3458e8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><text x="${left}" y="${height-5}">Month 1</text><text x="${width-right-45}" y="${height-5}">Month ${Math.max(a.length,b.length)}</text></svg>`;
}

;
// Finora application: state, validation, rendering and user interactions.
const $=id=>document.getElementById(id);
const number=id=>Number($(id).value);
const moneyFields=['principalNumber','annualRate','tenureMonths','fee','insurance','monthly','lump','lumpMonth','income','existingEmi','foir'];
let model=null,page=0,pageSize=24,offers=[
  {bank:'Bank A',amount:1000000,rate:9,months:60,fee:10000},
  {bank:'Bank B',amount:1000000,rate:8.75,months:60,fee:18000},
  {bank:'Bank C',amount:1000000,rate:9.2,months:60,fee:5000}
];
const validLoan=(p,r,n)=>Number.isFinite(p)&&p>0&&p<=20000000&&Number.isFinite(r)&&r>=0&&r<=36&&Number.isInteger(n)&&n>=1&&n<=480;
function getLoan(){return {principal:number('principalNumber'),rate:number('annualRate'),months:number('tenureMonths'),fee:number('fee'),insurance:number('insurance')};}
function getPrepay(){return {monthly:Math.max(0,number('monthly')),lump:Math.max(0,number('lump')),lumpMonth:number('lumpMonth')};}
function validate(){
  const {principal,rate,months,fee,insurance}=getLoan();
  if(!validLoan(principal,rate,months))return 'Enter a loan amount above ₹0, an interest rate from 0–36%, and a tenure from 1–480 whole months.';
  if(fee<0||insurance<0)return 'Processing fee and insurance cannot be negative.';
  if(number('monthly')<0||number('lump')<0)return 'Prepayment amounts cannot be negative.';
  if(number('lump')>0&&(!Number.isInteger(number('lumpMonth'))||number('lumpMonth')<1||number('lumpMonth')>months))return 'Choose a lump-sum month within your loan tenure.';
  if(number('foir')<1||number('foir')>100)return 'FOIR must be between 1% and 100%.';
  return '';
}
function calculate(){
  const error=validate();$('error').textContent=error;
  if(error){model=null;return;}
  const loan=getLoan(),baseEmi=emiFor(loan.principal,loan.rate,loan.months),base=buildSchedule(loan.principal,loan.rate,loan.months,baseEmi),early=buildSchedule(loan.principal,loan.rate,loan.months,baseEmi,getPrepay());
  model={loan,base,early};renderResults();renderPrepayment();renderEligibility();renderSchedule();renderOffers();
}
function renderResults(){
  const {loan,base}=model,interest=base.interestTotal,ratio=interest/loan.principal*100,total=base.totalPaid+loan.fee+loan.insurance,principalShare=loan.principal/(loan.principal+interest)*100;
  $('emiValue').textContent=money(base.emi);$('totalInterest').textContent=money(interest);$('totalPayment').textContent=money(base.totalPaid);$('interestRatio').textContent=ratio.toFixed(1)+'%';$('effectiveTotal').textContent=money(total);
  $('principalLegend').textContent=money(loan.principal);$('interestLegend').textContent=money(interest);
  $('principalChart').style.background=`conic-gradient(var(--blue) 0 ${principalShare}%,var(--orange) ${principalShare}% 100%)`;$('principalChart').querySelector('span').textContent=principalShare.toFixed(0)+'%';
}
function renderPrepayment(){
  const {base,early}=model;$('interestSaved').textContent=money(Math.max(0,base.interestTotal-early.interestTotal));$('monthsSaved').textContent=Math.max(0,base.months-early.months)+' months';$('newTenure').textContent=early.months+' months';$('prepayChart').innerHTML=svgInterestChart(base.rows,early.rows);
}
function renderEligibility(){
  const income=number('income'),existing=number('existingEmi'),foir=number('foir'),maxEmi=Math.max(0,income*foir/100-existing),ratio=income>0?(model.base.emi+existing)/income*100:0,affordable=affordableLoan(maxEmi,model.loan.rate,model.loan.months);
  $('eligible').innerHTML=income>0?`<div><span class="eyebrow">MAXIMUM AFFORDABLE EMI</span><div class="eligibility-number">${money(maxEmi)}</div></div><div><span class="eyebrow">ESTIMATED AFFORDABLE LOAN</span><div class="eligibility-number">${money(affordable)}</div></div><p>Your current EMI plus existing commitments use <strong>${ratio.toFixed(1)}%</strong> of your income. ${ratio>foir?'This is above':'This is within'} your selected FOIR limit of ${foir}%.<br><small>FOIR = (all monthly EMIs ÷ monthly income) × 100.</small></p>`:'<p>Enter your monthly income to estimate eligibility.</p>';
}
function renderOffers(renderInputs=true){
  const body=$('offersTable').querySelector('tbody');
  if(renderInputs) body.innerHTML=offers.map((offer,index)=>`<tr><td><input data-offer="${index}" data-key="bank" aria-label="Lender name ${index+1}" value="${safeText(offer.bank)}"></td><td><input data-offer="${index}" data-key="amount" type="number" min="1" aria-label="Loan amount ${index+1}" value="${offer.amount}"></td><td><input data-offer="${index}" data-key="rate" type="number" min="0" max="36" step=".05" aria-label="Interest rate ${index+1}" value="${offer.rate}"></td><td><input data-offer="${index}" data-key="months" type="number" min="1" max="480" aria-label="Tenure months ${index+1}" value="${offer.months}"></td><td><input data-offer="${index}" data-key="fee" type="number" min="0" aria-label="Fee ${index+1}" value="${offer.fee}"></td></tr>`).join('');
  const results=offers.map(offer=>{
    if(!validLoan(Number(offer.amount),Number(offer.rate),Number(offer.months))||Number(offer.fee)<0||Number(offer.fee)>=Number(offer.amount))return null;
    const emi=emiFor(Number(offer.amount),Number(offer.rate),Number(offer.months)),schedule=buildSchedule(Number(offer.amount),Number(offer.rate),Number(offer.months),emi),total=schedule.totalPaid+Number(offer.fee);
    return {...offer,emi,total,effective:effectiveAnnualCost(Number(offer.amount)-Number(offer.fee),emi,Number(offer.months))};
  });
  const best=results.filter(Boolean).sort((a,b)=>a.total-b.total)[0];
  $('compareResults').innerHTML=results.map((item,index)=>item?`<article class="offer-card ${best&&item.bank===best.bank&&item.total===best.total?'best':''}">${best&&item.bank===best.bank&&item.total===best.total?'<span class="best-tag">LOWEST TOTAL COST</span>':''}<h3>${safeText(item.bank)}</h3><strong>${money(item.emi)}<small>/mo</small></strong><p>Total cost: <b>${money(item.total)}</b></p><p>Effective annual cost: ${item.effective.toFixed(2)}%</p></article>`:`<article class="offer-card"><h3>Offer ${index+1}</h3><p>Check amount, rate, tenure and fee.</p></article>`).join('');
}
function renderSchedule(){
  if(!model)return;const rows=model[$('scheduleMode').value==='early'?'early':'base'].rows;
  const pages=Math.max(1,Math.ceil(rows.length/pageSize));page=Math.max(0,Math.min(page,pages-1));
  $('scheduleTable').querySelector('tbody').innerHTML=rows.slice(page*pageSize,(page+1)*pageSize).map(row=>`<tr><td>${row.month}</td><td>${money(row.opening)}</td><td>${money(row.emi)}</td><td>${money(row.extra)}</td><td>${money(row.interest)}</td><td>${money(row.principal)}</td><td>${money(row.closing)}</td></tr>`).join('');
  $('pageInfo').textContent=`Page ${page+1} of ${pages} · ${rows.length} months`;
  $('prev').disabled=page===0;$('next').disabled=page===pages-1;
  const years=yearlySummary(rows);$('yearSummary').innerHTML=years.map(item=>`<div class="year-card"><span>YEAR ${item.year}</span><strong>Interest ${money(item.interest)}</strong><span>Principal ${money(item.principal)}</span><span>Balance ${money(item.closing)}</span></div>`).join('');
}
function scenarioSnapshot(){
  return {principal:number('principalNumber'),annualRate:number('annualRate'),tenureMonths:number('tenureMonths'),fee:number('fee'),insurance:number('insurance'),income:number('income'),existingEmi:number('existingEmi'),foir:number('foir'),prepay:getPrepay()};
}
function renderSaved(){
  const saved=readStore(STORAGE_KEYS.scenarios,[]);
  $('savedList').innerHTML=saved.length?saved.map((item,index)=>`<article class="saved-item"><div><strong>${safeText(item.name)}</strong><small>${money(item.data.principal)} · ${item.data.annualRate}% · ${item.data.tenureMonths} months</small></div><div class="saved-actions"><button data-load="${index}">Load</button><button class="delete" data-delete="${index}">Delete</button></div></article>`).join(''):'<p class="empty-state">No saved calculations yet. Save your first scenario above.</p>';
}
function loadScenario(item){
  const data=item.data;Object.entries({principalNumber:data.principal,annualRate:data.annualRate,tenureMonths:data.tenureMonths,fee:data.fee,insurance:data.insurance,income:data.income,existingEmi:data.existingEmi,foir:data.foir,monthly:data.prepay.monthly,lump:data.prepay.lump,lumpMonth:data.prepay.lumpMonth}).forEach(([id,value])=>$(id).value=value);
  $('principal').value=data.principal;$('principalOutput').textContent=money(data.principal);$('years').value=(data.tenureMonths/12).toFixed(2);page=0;calculate();location.hash='#calculator';
}
function exportCSV(){
  if(!model)return;const rows=model[$('scheduleMode').value==='early'?'early':'base'].rows;
  const csv=[['Month','Opening balance','EMI','Extra paid','Total payment','Interest','Principal','Closing balance'],...rows.map(r=>[r.month,r.opening,r.emi,r.extra,r.payment,r.interest,r.principal,r.closing])].map(row=>row.join(',')).join('\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='finora-repayment-schedule.csv';link.click();URL.revokeObjectURL(url);
}
function syncPrincipal(value){$('principal').value=value;$('principalNumber').value=value;$('principalOutput').textContent=money(value);}
function syncTenureFromMonths(){const months=number('tenureMonths');$('years').value=Number.isFinite(months)?(months/12).toFixed(2):'';}
function syncTenureFromYears(){const years=number('years');if(Number.isFinite(years))$('tenureMonths').value=Math.round(years*12);}
$('principal').addEventListener('input',()=>{syncPrincipal($('principal').value);calculate();});
$('principalNumber').addEventListener('input',()=>{syncPrincipal($('principalNumber').value);calculate();});
$('tenureMonths').addEventListener('input',()=>{syncTenureFromMonths();page=0;calculate();});
$('years').addEventListener('input',()=>{syncTenureFromYears();page=0;calculate();});
moneyFields.filter(id=>!['principalNumber','tenureMonths'].includes(id)).forEach(id=>$(id).addEventListener('input',()=>{page=0;if(id==='foir')writeStore(STORAGE_KEYS.settings,{foir:number('foir'),currency:'INR',roundMode:'nearest-rupee'});calculate();}));
$('scheduleMode').addEventListener('change',()=>{page=0;renderSchedule();});
$('prev').addEventListener('click',()=>{page--;renderSchedule();});
$('next').addEventListener('click',()=>{page++;renderSchedule();});
$('csv').addEventListener('click',exportCSV);$('print').addEventListener('click',()=>window.print());
$('offersTable').addEventListener('input',event=>{const input=event.target;if(!input.dataset.offer)return;const index=Number(input.dataset.offer),key=input.dataset.key;offers[index][key]=key==='bank'?input.value:Number(input.value);renderOffers(false);});
$('save').addEventListener('click',()=>{
  if(!model)return;const name=$('scenarioName').value.trim()||`Loan ${money(number('principalNumber'))} @ ${number('annualRate')}%`;
  const saved=readStore(STORAGE_KEYS.scenarios,[]);saved.unshift({id:Date.now(),name,data:scenarioSnapshot(),savedAt:new Date().toISOString()});
  if(writeStore(STORAGE_KEYS.scenarios,saved)){ $('scenarioName').value='';renderSaved();}else alert('Could not save. Your browser storage may be full or disabled.');
});
$('savedList').addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button)return;const saved=readStore(STORAGE_KEYS.scenarios,[]);
  if(button.dataset.load!==undefined)loadScenario(saved[Number(button.dataset.load)]);
  if(button.dataset.delete!==undefined){saved.splice(Number(button.dataset.delete),1);writeStore(STORAGE_KEYS.scenarios,saved);renderSaved();}
});
$('themeToggle').addEventListener('click',()=>{document.body.classList.toggle('dark');writeStore(STORAGE_KEYS.settings,{...readStore(STORAGE_KEYS.settings,{}),dark:document.body.classList.contains('dark')});});
const settings=readStore(STORAGE_KEYS.settings,{});if(settings.foir)$('foir').value=settings.foir;if(settings.dark)document.body.classList.add('dark');
syncPrincipal(number('principalNumber'));syncTenureFromMonths();renderSaved();calculate();
