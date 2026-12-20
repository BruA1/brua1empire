// Only explicitly approved aggregate report fields are readable from the private admin database.
const allowed=Object.freeze({
 google_analytics:{active_users:"count",sessions:"count",screen_page_views:"count"},
 amazon_associates:{clicks:"count",ordered_items:"count",shipped_items:"count",returned_items:"count",commission_usd:"money"},
 amazon_storefront:{shipped_items:"count",returned_items:"count",onsite_commission_usd:"money"},
 amazon_kdp:{orders:"count",units_sold:"count",estimated_royalties_usd:"money"},
});
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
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
  return {observedAt:row.observed_at,periodStart:row.period_start,periodEnd:row.period_end,state:now-row.observed_at>172800?"stale_snapshot":"snapshot",metrics};
 }catch{return null;}
}
export async function providerAnalytics(db,now){
 const found=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='os_analytics_reports'").bind().first();
 if(!found)return {};
 const {results}=await db.prepare("SELECT source,observed_at,period_start,period_end,payload FROM os_analytics_reports LIMIT 4").bind().all();
 return Object.fromEntries(results.map(row=>[row.source,projectProviderReport(row,now)]).filter(([,data])=>data));
}
