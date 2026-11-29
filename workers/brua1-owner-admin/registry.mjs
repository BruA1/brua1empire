const access="m.status='ACTIVE' AND sub.status IN ('ACTIVE','TRIAL','CANCELED') AND sub.access_until > ?";
const joins=" FROM network_members m LEFT JOIN network_memberships sub ON sub.member_id=m.id LEFT JOIN network_founding_members f ON f.member_id=m.id LEFT JOIN network_profiles p ON p.member_id=m.id";
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
export async function registry(db,url,now){
 const q=(url.searchParams.get("q")||"").trim().toLowerCase();
 const status=url.searchParams.get("status")||"ALL";
 const page=Number(url.searchParams.get("page")||"1"),size=25;
 if(q.length>80||!["ALL","ACTIVE","INVITED","SUSPENDED","CANCELED"].includes(status)||!Number.isSafeInteger(page)||page<1||page>100000)return null;
 const filter=" WHERE (?='' OR instr(lower(m.display_name),?)>0 OR m.id=?) AND (?='ALL' OR m.status=?)";
 const args=[q,q,q,status,status];
 const stats=await first(db,"SELECT COUNT(*) AS registered,COALESCE(SUM(CASE WHEN "+access+" THEN 1 ELSE 0 END),0) AS activeAccess,COUNT(f.member_id) AS founders,COALESCE(SUM(CASE WHEN m.status='ACTIVE' AND sub.status IN ('ACTIVE','CANCELED') AND sub.provider_subscription_id IS NOT NULL AND l.manual_hold=0 AND l.access_until>? AND sub.access_until>? THEN 1 ELSE 0 END),0) AS paidAccess"+joins+" LEFT JOIN network_subscription_ledger l ON l.member_id=m.id AND l.provider_subscription_id=sub.provider_subscription_id",now,now,now);
 const reports=await first(db,"SELECT COUNT(*) AS openReports FROM network_reports WHERE status='OPEN'");
 const count=await first(db,"SELECT COUNT(*) AS n"+joins+filter,...args);
 const rows=await all(db,"SELECT m.id,m.display_name AS name,m.status,m.created_at AS joinedAt,sub.status AS membershipStatus,sub.access_until AS accessUntil,CASE WHEN f.member_id IS NOT NULL THEN 1 ELSE 0 END AS founding,COALESCE(p.directory_visible,0) AS directoryOptIn,COALESCE((SELECT group_concat(role,', ') FROM (SELECT role FROM network_roles WHERE member_id=m.id UNION ALL SELECT role FROM network_service_roles WHERE member_id=m.id UNION ALL SELECT role FROM network_focused_roles WHERE member_id=m.id)),'') AS roles"+joins+filter+" ORDER BY m.created_at DESC,m.id DESC LIMIT ? OFFSET ?",...args,size,(page-1)*size);
 return {asOf:now,stats:{...stats,...reports},page,pageSize:size,filteredTotal:count.n,members:rows};
}
