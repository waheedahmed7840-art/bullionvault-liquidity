// Read-only public cached BullionVault market data. No login or trade endpoints.
function inspect(xml) {
  if (typeof xml!=="string" || xml.length>1000000 || !/<message\b[^>]*\btype\s*=\s*["']MARKET_DEPTH_A["']/.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unexpected upstream XML");
  const attr=(tag,key)=>{const m=tag.match(new RegExp("(?:^|\\s)"+key+"\\s*=\\s*([\"'])(.*?)\\1"));return m?m[2]:null;};
  const result={};
  for(const c of ["GBP","USD","EUR"]){
    const matches=[...xml.matchAll(/<pitch\b([^>]*)>([\s\S]*?)<\/pitch\s*>/g)].filter(m=>attr(m[1],"securityId")==="AUXLN"&&attr(m[1],"considerationCurrency")===c);
    const rows=(tag,side)=>{
      if(matches.length!==1)return [];
      const section=matches[0][2].match(new RegExp("<"+tag+"\\b[^>]*>([\\s\\S]*?)</"+tag+"\\s*>"));
      if(!section)return [];
      return [...section[1].matchAll(/<price\b([^>]*)\/?>/g)].map(m=>{
        const price=Number(attr(m[1],"limit")),quantity=Number(attr(m[1],"quantity"));
        if(attr(m[1],"actionIndicator")!==side||!Number.isFinite(price)||!Number.isFinite(quantity)||price<=0||quantity<=0)throw new Error("Invalid upstream price");
        return {price,quantity};
      });
    };
    const bids=rows("buyPrices","B"),offers=rows("sellPrices","S");
    const bestBid=bids.length?Math.max(...bids.map(r=>r.price)):null;
    const bestOffer=offers.length?Math.min(...offers.map(r=>r.price)):null;
    result[c]={bidLevels:bids.length,offerLevels:offers.length,bestBid,bestOffer,usable:bestBid!==null&&bestOffer!==null&&bestBid<bestOffer};
  }
  if(!Object.values(result).some(b=>b.usable))throw new Error("No usable London gold market");
  return result;
}
async function handle(request,ctx,fetcher,cache){
  const origin="https://waheedahmed7840-art.github.io";
  const source="https://www.bullionvault.com/view_market_xml.do?securityId=AUXLN&quantity=0.001&marketWidth=10";
  const url=new URL(request.url);
  const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Expose-Headers":"X-BV-Fetched-At, X-BV-Data-Mode","Vary":"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
  const json=(data,status=200)=>new Response(JSON.stringify(data,null,2),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
  if(request.headers.get("Origin")&&request.headers.get("Origin")!==origin)return json({error:"Origin not allowed"},403);
  if(!["/","/status"].includes(url.pathname)||url.search)return json({error:"Not found"},404);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="GET")return json({error:"Read-only GET endpoint"},405);
  try{
    const key=new Request(url.origin+"/");
    let cached=await cache.match(key);
    let xml, fetchedAt, edgeCache=false;
    if(cached){
      fetchedAt=cached.headers.get("X-BV-Fetched-At");
      const age=Date.now()-Date.parse(fetchedAt);
      if(Number.isFinite(age)&&age>=0&&age<60000){xml=await cached.text();edgeCache=true;}
    }
    if(xml===undefined){
      const upstream=await fetcher(source,{method:"GET",redirect:"error",headers:{Accept:"application/xml,text/xml"},signal:AbortSignal.timeout(10000)});
      if(!upstream.ok)throw new Error("Upstream HTTP "+upstream.status);
      const type=upstream.headers.get("Content-Type")||"";
      if(!/xml|text\/plain/i.test(type))throw new Error("Upstream did not return XML");
      if(Number(upstream.headers.get("Content-Length"))>1000000)throw new Error("Upstream response too large");
      xml=await upstream.text();
      inspect(xml);
      fetchedAt=new Date().toISOString();
      ctx.waitUntil(cache.put(key,new Response(xml,{headers:{"Content-Type":"application/xml; charset=utf-8","Cache-Control":"public, max-age=60","X-BV-Fetched-At":fetchedAt}})).catch(()=>{}));
    }
    const markets=inspect(xml);
    if(url.pathname==="/status")return json({relay:"bullionvault-relay",mode:"PUBLIC_CACHED",liveVerified:false,upstreamFetchedAt:fetchedAt,upstreamQuoteTime:null,edgeCache,allThreeUsable:Object.values(markets).every(b=>b.usable),priceUnit:"currency per kg",markets});
    return new Response(xml,{headers:{...headers,"Content-Type":"application/xml; charset=utf-8","X-BV-Fetched-At":fetchedAt,"X-BV-Data-Mode":"PUBLIC_CACHED"}});
  }catch(e){return json({mode:"UNAVAILABLE",error:String(e.message||"Upstream request failed"),liveVerified:false},502);}
}
export default {fetch(request,env,ctx){return handle(request,ctx,fetch,caches.default);}};
