(() => {
  "use strict";
  const id = "G-KMCY26ZNZS", key = "brua1-analytics-consent-v1";
  const pages = new Set(["/","/instrumentals","/learning-center","/fl-studio-resources","/fl-studio-shortcuts","/fl-studio-beginners-guide","/fl-studio-mixing-guide","/founding-members","/books","/shop","/services"]);
  const path = location.pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "");
  if (location.hostname !== "brua1.com" || !(pages.has(path) || /^\/lesson-[a-z0-9-]+$/.test(path))) return;
  // Fail closed on URLs containing non-campaign parameters or fragments.
  const safe = new URL(location.origin + path);
  const incoming = new URLSearchParams(location.search);
  const campaignKeys = new Set(["utm_source","utm_medium","utm_campaign","utm_content","utm_term"]);
  let eligible = !location.hash;
  for (const [k,v] of incoming) {
    if (!campaignKeys.has(k) || !/^[a-zA-Z0-9_-]{1,100}$/.test(v)) eligible = false;
    else safe.searchParams.set(k,v);
  }
  const privacySignal = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = value => { try { localStorage.setItem(key,value); return true; } catch { return false; } };
  const denied = {analytics_storage:"denied",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"};
  let started = false;
  window["ga-disable-"+id] = true;
  function start() {
    if (started || !eligible || privacySignal || read() !== "granted") return;
    started = true;
    window["ga-disable-"+id] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function(){ window.dataLayer.push(arguments); };
    window.gtag("consent","default",denied);
    window.gtag("consent","update",{...denied,analytics_storage:"granted"});
    window.gtag("js",new Date());
    const ref = (() => {try {return new URL(document.referrer).origin + "/";} catch {return "";}})();
    window.gtag("set",{page_location:safe.href,page_referrer:ref});
    window.gtag("config",id,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_location:safe.href,page_referrer:ref,cookie_expires:15552000});
    window.gtag("event","page_view",{page_location:safe.href,page_referrer:ref});
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = "https://www.googletagmanager.com/gtag/js?id="+id;
    document.head.appendChild(tag);
  }
  function revoke() {
    window["ga-disable-"+id] = true;
    save("denied");
    for (const cookie of document.cookie.split(";")) {
      const name = cookie.split("=")[0].trim();
      if (/^_ga(?:_|$)/.test(name)) {
        document.cookie = name+"=; Max-Age=0; Path=/; SameSite=Lax; Secure";
        document.cookie = name+"=; Max-Age=0; Path=/; Domain=brua1.com; SameSite=Lax; Secure";
      }
    }
    if (started) location.reload();
  }
  function mount() {
    if (document.getElementById("brua1-analytics-settings")) return;
    const wrap = document.createElement("section");
    wrap.id = "brua1-analytics-settings";
    wrap.setAttribute("aria-label","Analytics privacy choices");
    wrap.className = "brua1-analytics-settings";
    const panel = document.createElement("div");
    panel.className = "brua1-analytics-panel";
    const heading = document.createElement("strong"); heading.textContent = "Optional website analytics";
    const text = document.createElement("p"); text.textContent = "BruA1 LLC uses Google Analytics to understand visits, referral sources and popular lessons if you allow it. Analytics cookies are optional; declining does not limit access. No advertising personalization is enabled by this tag. Change your choice any time using Analytics settings.";
    const link = document.createElement("a"); link.href = "https://policies.google.com/technologies/partner-sites"; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "How Google uses information";
    const actions = document.createElement("div"); actions.className = "brua1-analytics-actions";
    const accept = document.createElement("button"); accept.type = "button"; accept.textContent = "Allow analytics";
    const reject = document.createElement("button"); reject.type = "button"; reject.textContent = "Decline analytics";
    const settings = document.createElement("button"); settings.type = "button"; settings.textContent = "Analytics settings"; settings.setAttribute("aria-expanded","false"); settings.className = "brua1-analytics-toggle";
    const open = show => { panel.hidden = !show; settings.setAttribute("aria-expanded",String(show)); };
    accept.disabled = privacySignal || !eligible;
    if (privacySignal || !eligible) text.textContent += " Analytics is disabled on this visit because of your browser privacy preference or URL.";
    accept.addEventListener("click",()=>{if (!accept.disabled && save("granted")) {start();open(false);} });
    reject.addEventListener("click",()=>{revoke();open(false);});
    settings.addEventListener("click",()=>open(panel.hidden));
    actions.append(accept,reject);
    panel.append(heading,text,link,actions);
    wrap.append(panel,settings);
    document.body.appendChild(wrap);
    open(!read() && eligible && !privacySignal);
    start();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",mount,{once:true});
  else mount();
  window.addEventListener("storage",event=>{if (event.key===key && event.newValue!=="granted" && started) {window["ga-disable-"+id]=true;location.reload();}});
})();
