// Owner-only read adapter. No arbitrary spreadsheet, range, URL or write action.
const TOKEN_URL="https://oauth2.googleapis.com/token";
const SCOPE="https://www.googleapis.com/auth/spreadsheets.readonly";
const SOURCES=[
 {key:"dispatch",label:"Bot directives and assignments",tab:"Bot Dispatch Center",end:"J361",header:0,expected:["Task ID","Assigned Bot","Priority","Command / Instructions","Status","Approval Required","Due (Central)","Last Checked (Central)","Result / Output Link","Notes"],cols:[0,1,2,4,5,6,7],status:4},
 {key:"qa",label:"Quality assurance reviews",tab:"QA Review Log",end:"G1822",header:0,expected:["Content ID","Review date","Issues identified","Severity","Recommended corrections","Review outcome","Resolution status"],cols:[0,1,3,5,6],status:6},
 {key:"errors",label:"Approval requests and errors",tab:"Approval Queue & Error Log",end:"K1186",header:0,expected:["Date","Owner/Agent","Type","Source Content ID","Item / Equipment","Lesson Context","Suggested Product Category","Status","Assigned To","Approved Link","Resolution / Notes"],cols:[0,1,2,3,4,7,8],status:7},
 {key:"accountability",label:"Bot accountability",tab:"Bot Accountability Dashboard",end:"I406",header:3,expected:["Section","Protocol / Rule","Owner / Evidence","Status / Notes"],cols:[0,3],status:null},
 {key:"publishing",label:"Publishing decisions",tab:"COO Publishing Approvals",end:"J297",header:0,expected:["Content ID","Version / Asset","QA Outcome","COO Decision","Decision Date (Chicago)","Authorized By","Publishing Status","Platform Confirmation URL","Conditions / Notes","Source QA Row"],cols:[0,2,3,4,6],status:3},
 {key:"bridge",label:"Boss–Admin development bridge",tab:"Boss–Admin Development Bridge",end:"J500",header:0,expected:["Message ID","Created (CT)","Sender","Recipient","Priority","Directive / message","Status","Response / evidence","GitHub reference","Updated (CT)"],cols:[0,1,2,3,4,6,9],status:6}
];
const MAX_BYTES=2_000_000;
const encode64=(bytes)=>btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const b64json=(value)=>encode64(new TextEncoder().encode(JSON.stringify(value)));
async function fetchJson(fetcher,url,options={}){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  const response=await fetcher(url,{...options,signal:controller.signal,redirect:"error"});
  if(!response.ok||!response.body)throw Error("Upstream unavailable");
  const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,body="";
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error("Upstream too large");}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}finally{reader.releaseLock();}
  return JSON.parse(body);
 }finally{clearTimeout(timer);}
}
async function serviceToken(raw,fetcher){
 const c=JSON.parse(raw);
 if(c.type!=="service_account"||typeof c.client_email!=="string"||!c.client_email.endsWith(".gserviceaccount.com")||typeof c.private_key!=="string"||c.private_key.length>12000||!c.private_key.startsWith("-----BEGIN PRIVATE KEY-----"))throw Error("Invalid credential");
 const der=Uint8Array.from(atob(c.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"")),ch=>ch.charCodeAt(0));
 const key=await crypto.subtle.importKey("pkcs8",der,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
 const now=Math.floor(Date.now()/1000);
 const unsigned=b64json({alg:"RS256",typ:"JWT"})+"."+b64json({iss:c.client_email,scope:SCOPE,aud:TOKEN_URL,iat:now,exp:now+300});
 const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,new TextEncoder().encode(unsigned));
 const token=await fetchJson(fetcher,TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:unsigned+"."+encode64(new Uint8Array(sig))})});
 if(typeof token.access_token!=="string"||!token.access_token||token.access_token.length>4096)throw Error("Token unavailable");
 return token.access_token;
}
const clean=(v)=>typeof v==="string"?v.replace(/[\u0000-\u001f\u007f]/g," ").slice(0,800):typeof v==="number"||typeof v==="boolean"?String(v):"";
export function projectBrain(data){
 if(!Array.isArray(data.valueRanges)||data.valueRanges.length!==SOURCES.length)throw Error("Invalid feed");
 return SOURCES.map((s,i)=>{
  const result=data.valueRanges[i];const rows=result?.values;
  // Google returns the same ordered ranges as requested. Check the returned tab and the expected schema before display.
  const tab=typeof result?.range==="string"?result.range.split("!")[0].replace(/^'|'$/g,""):"";
  if(tab!==s.tab||!Array.isArray(rows)||!Array.isArray(rows[s.header])||s.expected.some((v,j)=>rows[s.header][j]!==v))throw Error("Source schema changed");
  const bound=Number(s.end.match(/\d+$/)[0]);
  if(rows.length>bound)throw Error("Source bounds exceeded");
  const entries=rows.slice(s.header+1).map((r,n)=>({r,row:n+s.header+2})).filter(x=>Array.isArray(x.r)&&clean(x.r[0]).trim());
  // Preserve source statuses verbatim; no assumption that sheet decisions are CEO decisions.
  const counts=Object.create(null);
  if(s.status!==null)for(const {r} of entries){const status=clean(r[s.status]).trim().slice(0,120)||"Unspecified";counts[status]=(counts[status]||0)+1;}
  return {key:s.key,label:s.label,source:s.tab,range:"A1:"+s.end,observed:entries.length,displayLimit:100,rangeLimit:bound,columns:s.cols.map(j=>s.expected[j]),statusCounts:counts,rows:entries.slice(-100).reverse().map(({r,row})=>({row,values:s.cols.map(j=>clean(r[j]))}))};
 });
}
async function cachedBrain(env){
 try{
  if(!env.COMMAND_DB||env.COMMAND_DB===env.NETWORK_DB)return null;
  const r=await env.COMMAND_DB.prepare("SELECT observed_at,payload FROM os_brain_snapshot WHERE singleton=1").bind().first();
  const now=Math.floor(Date.now()/1000);
  if(!r||!Number.isSafeInteger(r.observed_at)||r.observed_at<=0||r.observed_at>now+60||typeof r.payload!=="string"||r.payload.length>900000)return null;
  const rows=JSON.parse(r.payload);
  if(!Array.isArray(rows)||rows.length!==SOURCES.length)return null;
  const cleanSafe=v=>typeof v==="string"&&v===clean(v)&&!/(?:Bearer\s+\S+|-----BEGIN |sk-[A-Za-z0-9_-]{16,}|(?:password|secret|token|api[_ -]?key)\s*[:=])/i.test(v);
  for(let i=0;i<SOURCES.length;i++){
   const s=SOURCES[i],d=rows[i],bound=Number(s.end.match(/\d+$/)[0]),columns=s.cols.map(j=>s.expected[j]);
   if(!d||d.key!==s.key||d.label!==s.label||d.source!==s.tab||d.range!=="A1:"+s.end||d.rangeLimit!==bound||d.displayLimit!==100||JSON.stringify(d.columns)!==JSON.stringify(columns)||!Number.isSafeInteger(d.observed)||d.observed<0||d.observed>bound-s.header-1||!Array.isArray(d.rows)||d.rows.length!==Math.min(d.observed,100))return null;
   if(d.rows.some(x=>!x||!Number.isSafeInteger(x.row)||x.row<s.header+2||x.row>bound||!Array.isArray(x.values)||x.values.length!==columns.length||x.values.some(v=>!cleanSafe(v))))return null;
   if(!d.statusCounts||typeof d.statusCounts!=="object"||Array.isArray(d.statusCounts)||Object.entries(d.statusCounts).some(([k,n])=>!cleanSafe(k)||k.length>120||!Number.isSafeInteger(n)||n<1)||Object.values(d.statusCounts).reduce((a,b)=>a+b,0)!==(s.status===null?0:d.observed))return null;
  }
  return {status:200,data:{readAt:r.observed_at,mode:"snapshot",stale:now-r.observed_at>3600,scope:"Recorded bounded Central Brain projection; not live synchronization or an authorization source.",sources:rows}};
 }catch{return null;}
}
export async function centralBrain(request,env,{fetcher=fetch,tokenProvider=serviceToken}={}){
 const url=new URL(request.url);
 if(request.method!=="GET")return {status:405,data:{error:"Read-only feed"}};
 if(url.search||request.headers.get("Sec-Fetch-Site")==="cross-site")return {status:403,data:{error:"Request not allowed"}};
 if(env.OS_BRAIN_ENABLED!=="true"||typeof env.OS_BRAIN_SHEET_ID!=="string"||!/^[-_A-Za-z0-9]{20,120}$/.test(env.OS_BRAIN_SHEET_ID)||typeof env.OS_BRAIN_SERVICE_ACCOUNT!=="string")return await cachedBrain(env)??{status:503,data:{error:"Central Brain not configured"}};
 try{
  const token=await tokenProvider(env.OS_BRAIN_SERVICE_ACCOUNT,fetcher);
  const target=new URL("https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(env.OS_BRAIN_SHEET_ID)+"/values:batchGet");
  target.searchParams.set("valueRenderOption","FORMATTED_VALUE");target.searchParams.set("majorDimension","ROWS");
  for(const s of SOURCES)target.searchParams.append("ranges","'"+s.tab+"'!A1:"+s.end);
  const data=await fetchJson(fetcher,target.toString(),{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  return {status:200,data:{readAt:Math.floor(Date.now()/1000),mode:"live",scope:"Read-only bounded operational records; not a global queue or authorization source.",sources:projectBrain(data)}};
 }catch{return await cachedBrain(env)??{status:503,data:{error:"Central Brain read unavailable or schema changed"}};}
}
