// Only explicitly approved aggregate report fields are readable from the private admin database.
const allowed=Object.freeze({
 google_analytics:{active_users:"count",sessions:"count",screen_page_views:"count"},
 amazon_associates:{clicks:"count",ordered_items:"count",shipped_items:"count",returned_items:"count",commission_usd:"money"},
 amazon_storefront:{clicks:"count",shipped_items:"count",returned_items:"count",onsite_commission_usd:"money"},
 amazon_kdp:{orders:"count",units_sold:"count",estimated_royalties_usd:"money"},
});
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const gaBreakdownLabels=Object.freeze({channels:["Direct","Organic Search","Organic Social","Organic Video","Organic Shopping","Paid Search","Paid Social","Paid Video","Paid Shopping","Paid Other","Cross-network","Display","Referral","Email","Affiliates","SMS","Mobile Push Notifications","Audio","Unassigned","(not set)","(other)"],devices:["desktop","mobile","tablet","smart tv","(not set)","(other)"]});
function projectGaBreakdown(input,now){
 if(!input||!dateOK(input.period_start)||!dateOK(input.period_end)||!input.period_start.endsWith("-01")||input.period_start.slice(0,7)!==input.period_end.slice(0,7)||input.period_start>input.period_end||input.period_end>new Date(now*1000).toISOString().slice(0,10)||!Number.isSafeInteger(input.observed_at)||input.observed_at<1||input.observed_at>now+60)return null;
 const groups={};for(const type of ["channels","devices"]){
  const rows=input[type];if(!Array.isArray(rows)||rows.length<1||rows.length>gaBreakdownLabels[type].length)return null;
  const seen=new Set();groups[type]=[];for(const r of rows){
   if(!r||Object.keys(r).sort().join(",")!=="label,screen_page_views,sessions"||!gaBreakdownLabels[type].includes(r.label)||seen.has(r.label)||!Number.isSafeInteger(r.sessions)||r.sessions<0||r.sessions>1e12||!Number.isSafeInteger(r.screen_page_views)||r.screen_page_views<0||r.screen_page_views>1e12)return null;
   seen.add(r.label);groups[type].push({label:r.label,sessions:r.sessions,screen_page_views:r.screen_page_views});
  }groups[type].sort((a,b)=>b.sessions-a.sessions||a.label.localeCompare(b.label));
 }
 return {periodStart:input.period_start,periodEnd:input.period_end,observedAt:input.observed_at,state:now-input.observed_at>172800?"stale_snapshot":"snapshot",...groups};
}
export function projectProviderReport(row,now){
 if(!row||!Object.hasOwn(allowed,row.source)||!Number.isSafeInteger(row.observed_at)||row.observed_at<1||row.observed_at>now+60||!dateOK(row.period_start)||!dateOK(row.period_end)||row.period_start>row.period_end||row.period_end>new Date(now*1000).toISOString().slice(0,10)||typeof row.payload!=="string"||row.payload.length>18000)return null;
 try{
  const input=JSON.parse(row.payload),schema=allowed[row.source],metrics={};
  if(!input||typeof input!=="object"||Array.isArray(input))return null;
  for(const [key,type] of Object.entries(schema)){
   if(!Object.hasOwn(input,key))continue;
   const n=input[key];
   if(typeof n!=="number"||!Number.isFinite(n)||Math.abs(n)>1e12||(type==="count"&&(!Number.isSafeInteger(n)||n<0)))return null;
   metrics[key]=n;
  }
  if(!Object.keys(metrics).length)return null;
  const report={observedAt:row.observed_at,periodStart:row.period_start,periodEnd:row.period_end,state:now-row.observed_at>172800?"stale_snapshot":"snapshot",metrics};
  if(row.source==="google_analytics"&&input.month_to_date&&typeof input.month_to_date==="object"){const m=input.month_to_date;if(typeof m.period_start==="string"&&m.period_start.endsWith("-01")&&typeof m.period_end==="string"&&m.period_end.slice(0,7)===m.period_start.slice(0,7)&&m.metrics&&Object.keys(m.metrics).every(key=>Object.hasOwn(schema,key))){const part=projectProviderReport({source:row.source,period_start:m.period_start,period_end:m.period_end,observed_at:m.observed_at,payload:JSON.stringify(m.metrics)},now);if(part)report.monthToDate=part;}}
  if(row.source==='google_analytics'){const breakdown=projectGaBreakdown(input.traffic_breakdowns,now);if(breakdown)report.trafficBreakdowns=breakdown;}
  return report;
 }catch{return null;}
}
export async function providerAnalytics(db,now){
 const found=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='os_analytics_reports'").bind().first();
 if(!found)return {};
 const {results}=await db.prepare("SELECT source,observed_at,period_start,period_end,payload FROM os_analytics_reports LIMIT 4").bind().all();
 return Object.fromEntries(results.map(row=>[row.source,projectProviderReport(row,now)]).filter(([,data])=>data));
}
