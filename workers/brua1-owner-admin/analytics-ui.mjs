// Render only authenticated, bounded aggregate snapshots. No external scripts, tracking, or provider writes.
export const analyticsStyle = '.analytics-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:14px;margin-top:16px}.analytics-card{min-width:0;border:1px solid var(--line);border-radius:12px;background:#11151d;padding:16px}.analytics-card h3{margin:0 0 8px}.analytics-total{font-size:28px;font-weight:750;font-variant-numeric:tabular-nums;color:var(--ink)}.analytics-graph{width:100%;height:auto;display:block;margin:10px 0}.analytics-card .status-label{margin-bottom:8px}.analytics-metrics{display:grid;gap:8px;margin:12px 0}.analytics-metric{display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--line);padding-top:8px}.analytics-metric span{color:var(--muted);overflow-wrap:anywhere}.analytics-metric strong{text-align:right;white-space:nowrap}.analytics-card details{margin-top:12px}.analytics-card table{min-width:0;font-size:13px}.analytics-card td,.analytics-card th{padding:6px}.analytics-card a{color:var(--gold)}';
export const analyticsMarkup = '<section class="panel" id="analytics" aria-labelledby="analytics-title"><h2 id="analytics-title">Business analytics</h2><p>Audience growth, daily performance and commercial reporting by platform. The display refreshes each minute while open; connected providers are checked every three hours. Provider reporting delays and unavailable feeds are shown honestly.</p><button type="button" id="analytics-refresh">Refresh displayed reports</button><p id="analytics-readback" role="status" aria-live="polite">Checking dashboard data…</p><p id="analytics-notice" role="status" aria-live="polite">Checking reporting snapshots…</p><div id="analytics-cards" class="analytics-grid"></div></section>';
export const analyticsScript = String.raw`
const analyticsPlatforms=[
 {key:'google_analytics',name:'Google Analytics',view:'Website traffic',url:'https://analytics.google.com/analytics/web/'},
 {key:'youtube',name:'YouTube',color:'#ff6868',audience:'Subscribers',view:'Video views',url:'https://studio.youtube.com/'},
 {key:'facebook',name:'Facebook',color:'#69a7ff',audience:'Followers',view:'Reels views',url:'https://www.facebook.com/'},
 {key:'tiktok',name:'TikTok',color:'#68ddcf',audience:'Followers',view:'Video views',url:'https://www.tiktok.com/'},
 {key:'amazon_associates',name:'Amazon Associates',color:'#e7b75b',view:'Commissions',url:'https://affiliate-program.amazon.com/home/reports'},
 {key:'amazon_storefront',name:'Amazon Influencer storefront',color:'#e7b75b',view:'Onsite commissions',url:'https://affiliate-program.amazon.com/home/reports'},
 {key:'amazon_kdp',name:'Amazon KDP',color:'#e7b75b',view:'Royalties',url:'https://kdpreports.amazon.com/'}
];
function analyticsNode(tag,content,cls){const p=document.createElement(tag);if(content!==undefined)p.textContent=String(content);if(cls)p.className=cls;return p}
function analyticsValue(v){return typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('en-US'):typeof v==='string'?v:'Unavailable'}
function analyticsSeries(metrics,key,kind){
 const found=metrics.filter(m=>typeof m?.label==='string'&&m.label.startsWith(key+' daily '+kind+' '));
 if(found.length!==1)return null;
 const label=found[0].label,start=label.slice((key+' daily '+kind+' ').length);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||typeof found[0].value!=='string')return null;
 try{const values=JSON.parse(found[0].value),d=new Date(start+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==start||!Array.isArray(values)||values.length!==7||values.some(v=>v!==null&&(!Number.isFinite(v)||v<0)))return null;return {values,days:values.map((_,i)=>new Date(d.getTime()+i*86400000).toISOString().slice(0,10))}}catch{return null}
}
function analyticsGraph(series,color,title){
 const wrap=analyticsNode('div');const observations=series.values.filter(v=>v!==null);
 if(!observations.length){wrap.append(analyticsNode('p','No reported daily values.'));return wrap}
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 336 160');svg.setAttribute('class','analytics-graph');svg.setAttribute('role','img');svg.setAttribute('aria-label',title+'; '+observations.length+' of 7 days reported. Missing days are gaps.');
 const node=(name,attrs,txt)=>{const el=document.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(txt!==undefined)el.textContent=txt;return el};
 const max=Math.max(1,...observations),base=126;
 svg.append(node('line',{x1:8,y1:base,x2:328,y2:base,stroke:'#596373'}));
 series.values.forEach((v,i)=>{const x=14+i*45,center=x+14; if(v===null){svg.append(node('text',{x:center,y:115,fill:'#a6adb9','font-size':15,'text-anchor':'middle'},'—'))}else{const h=v/max*98;const rect=node('rect',{x,y:base-Math.max(h,2),width:28,height:Math.max(h,2),rx:3,fill:color});rect.append(node('title',{},series.days[i]+': '+analyticsValue(v)));svg.append(rect);svg.append(node('text',{x:center,y:Math.max(14,base-Math.max(h,2)-5),fill:'#f4f4f5','font-size':10,'text-anchor':'middle'},analyticsValue(v)))}svg.append(node('text',{x:center,y:144,fill:'#a6adb9','font-size':10,'text-anchor':'middle'},series.days[i].slice(5)))});
 wrap.append(svg,analyticsNode('p',observations.length+' of 7 days reported · — = unavailable'));const last=series.values.findLastIndex(v=>v!==null);if(last>=0&&last<series.values.length-1)wrap.append(analyticsNode('p','Latest reported day: '+series.days[last]+'. Newer days have not been reported yet.'));
 const details=analyticsNode('details'),summary=analyticsNode('summary','View daily numbers'),table=analyticsNode('table'),head=analyticsNode('tr');head.append(analyticsNode('th','Date'),analyticsNode('th',title));table.append(head);
 series.values.forEach((v,i)=>{const tr=analyticsNode('tr');tr.append(analyticsNode('td',series.days[i]),analyticsNode('td',v===null?'Unavailable':analyticsValue(v)));table.append(tr)});details.append(summary,table);wrap.append(details);return wrap
}
const metricText={active_users:'Active users',sessions:'Sessions',screen_page_views:'Page views',clicks:'Clicks',ordered_items:'Ordered items',shipped_items:'Shipped items',returned_items:'Returned items',commission_usd:'Affiliate commissions (USD)',onsite_commission_usd:'Onsite commissions (USD)',orders:'Orders',units_sold:'Units sold',estimated_royalties_usd:'Estimated royalties (USD)'};
function renderGaTraffic(card,report){
 const panel=analyticsNode('div',undefined,'ga-traffic-breakdowns');
 if(!report||!Array.isArray(report.channels)||!Array.isArray(report.devices)){panel.append(analyticsNode('p','Traffic source and device breakdown not yet verified.'));card.append(panel);return}
 panel.append(analyticsNode('h4','Website traffic breakdown'),analyticsNode('p','Month to date: '+report.periodStart+' to '+report.periodEnd+' · checked '+date(report.observedAt)+' CT.'+(report.state==='stale_snapshot'?' Older report.':'')));
 for(const [title,rows] of [['Traffic sources',report.channels],['Devices',report.devices]]){
  panel.append(analyticsNode('h4',title));const table=analyticsNode('table');table.setAttribute('aria-label',title);const thead=analyticsNode('thead'),header=analyticsNode('tr');header.append(analyticsNode('th','Category'),analyticsNode('th','Sessions'),analyticsNode('th','Page views'));thead.append(header);table.append(thead);const body=analyticsNode('tbody');
  for(const row of rows){const tr=analyticsNode('tr');const label=title==='Devices'?row.label.replace(/^./,c=>c.toUpperCase()):row.label;tr.append(analyticsNode('td',label),analyticsNode('td',analyticsValue(row.sessions)),analyticsNode('td',analyticsValue(row.screen_page_views)));body.append(tr)}table.append(body);panel.append(table)
 }panel.append(analyticsNode('p','Separate views of the same activity; do not add traffic-source and device counts together.'));card.append(panel)
}
function renderProviderReport(card,p,r){
 if(!r||!r.metrics){card.append(analyticsNode('p','No verified report connected','status-label'),analyticsNode('p',p.key==='google_analytics'?'Website traffic and Google Realtime are separate reports.':'No numbers published here until an authorized provider report is available.'));return;}
 card.append(analyticsNode('p',r.state==='stale_snapshot'?'Older report · not current':'Latest verified report','status-label'));
 card.append(analyticsNode('p',(p.key==='google_analytics'?'Last seven completed days: ':'')+r.periodStart+' to '+r.periodEnd+' · checked '+date(r.observedAt)+' CT. Provider report.'));
 const list=analyticsNode('div',undefined,'analytics-metrics');
 for(const [key,value] of Object.entries(r.metrics)){if(!Object.hasOwn(metricText,key)||typeof value!=='number'||!Number.isFinite(value))continue;const label=metricText[key];const item=analyticsNode('div',undefined,'analytics-metric');item.append(analyticsNode('span',label),analyticsNode('strong',key.endsWith('_usd')?value.toLocaleString('en-US',{style:'currency',currency:'USD'}):analyticsValue(value)));list.append(item);}
 card.append(list);
 if(p.key==='google_analytics'&&r.monthToDate?.metrics){const m=r.monthToDate;card.append(analyticsNode('h4','Month to date'),analyticsNode('p',m.periodStart+' to '+m.periodEnd+' · checked '+date(m.observedAt)+' CT.'));const monthList=analyticsNode('div',undefined,'analytics-metrics');for(const [key,value] of Object.entries(m.metrics)){if(!['active_users','sessions','screen_page_views'].includes(key)||typeof value!=='number'||!Number.isFinite(value))continue;const item=analyticsNode('div',undefined,'analytics-metric');item.append(analyticsNode('span',metricText[key]),analyticsNode('strong',analyticsValue(value)));monthList.append(item)}card.append(monthList);}
 if(p.key==='google_analytics')renderGaTraffic(card,r.trafficBreakdowns);
}
function renderPlatformAnalytics(snapshots,providerReports){
 const container=el('analytics-cards'),notice=el('analytics-notice');container.replaceChildren();
 const snapshot=snapshots?.metricool,valid=snapshot&&['snapshot','stale_snapshot'].includes(snapshot.state)&&Array.isArray(snapshot.metrics);
 const metrics=valid?snapshot.metrics:[];
 notice.textContent=valid?(snapshot.state==='stale_snapshot'?'Stale snapshot':'Recorded snapshot')+' · '+date(snapshot.observedAt)+' CT. Social reporting period and coverage appear on each card. Not a real-time feed.':'No verified social analytics snapshot available.';
 for(const p of analyticsPlatforms){
  const card=analyticsNode('article',undefined,'analytics-card');card.append(analyticsNode('h3',p.name));
  const relevant=metrics.filter(m=>typeof m?.label==='string'&&m.label.startsWith(p.key+' ')&&!m.label.startsWith(p.key+' daily '));
  const isSocial=!!p.audience,series=analyticsSeries(metrics,p.key,'views'),audienceSeries=analyticsSeries(metrics,p.key,'audience');
  const audience=relevant.find(m=>m.label.startsWith(p.key+' '+p.audience+' ('));
  if(!isSocial){renderProviderReport(card,p,providerReports?.[p.key]);if(p.key==='amazon_storefront')card.append(analyticsNode('p','Select the Onsite Store ID in Amazon to see onsite earnings separately.'));}
  else if(!relevant.length){card.append(analyticsNode('p','No verified data available','status-label'))}
  else{
   card.append(analyticsNode('p',snapshot.state==='stale_snapshot'?'Stale recorded analytics':'Recorded analytics','status-label'));
   if(audience){card.append(analyticsNode(snapshot.state==='stale_snapshot'?'p':'div',analyticsValue(audience.value),snapshot.state==='stale_snapshot'?'':'analytics-total'),analyticsNode('p',audience.label.slice(p.key.length+1)))}
   const counterSeries=p.key==='youtube'?analyticsSeries(metrics,p.key,'counter change'):null;const controls=analyticsNode('label','Chart metric'),select=analyticsNode('select'),viewOption=analyticsNode('option',p.view),audOption=analyticsNode('option',p.audience);viewOption.value='views';audOption.value='audience';select.append(viewOption,audOption);if(counterSeries){const counter=analyticsNode('option','Public view counter change');counter.value='counter';select.append(counter);}controls.append(select);card.append(controls);
   const chart=analyticsNode('div');card.append(chart);
   const draw=()=>{chart.replaceChildren();const chosen=select.value==='counter'?counterSeries:select.value==='audience'?audienceSeries:series;const label=select.value==='counter'?'Public view counter change':select.value==='audience'?p.audience:p.view;chart.append(chosen?analyticsGraph(chosen,p.color,label):analyticsNode('p','Daily '+label.toLowerCase()+' series not available. Summary metrics below.'));if(select.value==='counter')chart.append(analyticsNode('p','Differences between dated public lifetime view counters. Not the official daily Studio video-view counts.'));};select.value=counterSeries&&counterSeries.values.every(v=>v!==null)&&(!series||series.values.some(v=>v===null))?'counter':'views';select.onchange=draw;draw();
   const list=analyticsNode('div',undefined,'analytics-metrics');for(const m of relevant){if(m===audience)continue;const item=analyticsNode('div',undefined,'analytics-metric');item.append(analyticsNode('span',m.label.slice(p.key.length+1)),analyticsNode('strong',analyticsValue(m.value)));list.append(item)}card.append(list)
  }
  const link=analyticsNode('a','Open '+p.name+' reporting');link.href=p.url;link.target='_blank';link.rel='noopener noreferrer';card.append(link);container.append(card)
 }
}
`;
