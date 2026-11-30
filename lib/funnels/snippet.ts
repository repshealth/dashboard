/**
 * The one-line tracking snippet for a funnel page. It counts one view per page load, keeps an
 * anonymous visitor id in the browser (for unique visitors), and never slows the page down.
 */
export function trackingSnippet(base: string, funnelId: string) {
  const endpoint = `${base.replace(/\/+$/, '')}/api/fv`;
  return `<script>/* REPS funnel tracking */(function(){try{var k="reps_v",v;try{v=localStorage.getItem(k);if(!v){v=Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem(k,v)}}catch(e){v=Math.random().toString(36).slice(2)}var q=new URLSearchParams(location.search),b=JSON.stringify({f:"${funnelId}",v:v,r:document.referrer,s:q.get("utm_source")||"",w:innerWidth});navigator.sendBeacon?navigator.sendBeacon("${endpoint}",b):fetch("${endpoint}",{method:"POST",body:b,keepalive:true,mode:"no-cors"})}catch(e){}})();</script>`;
}

/**
 * The tracking snippet for a client's whole website: goes in the <head> of every page (or the
 * site's shared header). Counts each page view with the page address and title.
 */
export function siteTrackingSnippet(base: string, clientId: string) {
  const endpoint = `${base.replace(/\/+$/, '')}/api/fv`;
  return `<script>/* REPS site tracking */(function(){try{var k="reps_v",v;try{v=localStorage.getItem(k);if(!v){v=Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem(k,v)}}catch(e){v=Math.random().toString(36).slice(2)}var q=new URLSearchParams(location.search),b=JSON.stringify({c:"${clientId}",v:v,u:location.href,t:document.title.slice(0,120),r:document.referrer,s:q.get("utm_source")||"",w:innerWidth});navigator.sendBeacon?navigator.sendBeacon("${endpoint}",b):fetch("${endpoint}",{method:"POST",body:b,keepalive:true,mode:"no-cors"})}catch(e){}})();</script>`;
}
