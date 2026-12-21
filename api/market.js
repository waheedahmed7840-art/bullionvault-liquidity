'use strict';
// Read-only public cached BullionVault relay. No credentials or trade endpoints.
function makeHandler(fetcher = globalThis.fetch) {
  const source = 'https://www.bullionvault.com/view_market_xml.do?securityId=AUXLN&considerationCurrency=&quantity=0.001&marketWidth=10';
  const currencies = ['GBP','USD','EUR'];
  function inspect(xml) {
    const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(m=>[m[1],m[3]]));
    if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml) || !/<envelope(?:\s|>)/.test(xml) || !/<\/envelope\s*>\s*$/.test(xml) || ![...xml.matchAll(/<message\b([^>]*)>/g)].some(m=>attrs(m[1]).type==='MARKET_DEPTH_A')) throw Error('Upstream did not return expected market-depth XML');
    const pitches = [...xml.matchAll(/<pitch\b([^>]*)>([\s\S]*?)<\/pitch\s*>/g)];
    const result = {};
    for (const c of currencies) {
      const matches = pitches.filter(m=>{const a=attrs(m[1]);return a.securityId==='AUXLN'&&a.considerationCurrency===c;});
      const levels = (body,tag,side) => {
        const section = body.match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+tag+'\\s*>'));
        return section ? [...section[1].matchAll(/<price\b([^>]*)>/g)].map(m=>attrs(m[1])).filter(a=>a.actionIndicator===side&&Number.isFinite(Number(a.limit))&&Number(a.limit)>0&&Number.isFinite(Number(a.quantity))&&Number(a.quantity)>0).map(a=>Number(a.limit)) : [];
      };
      const bids=matches.length===1?levels(matches[0][2],'buyPrices','B'):[];
      const offers=matches.length===1?levels(matches[0][2],'sellPrices','S'):[];
      result[c]={pitchCount:matches.length,bidLevels:bids.length,offerLevels:offers.length,twoSidedUncrossed:bids.length>0&&offers.length>0&&Math.max(...bids)<Math.min(...offers)};
    }
    return result;
  }
  return async function handler(req,res) {
    const diagnostic=req.query?.status==='1';
    res.setHeader('Access-Control-Allow-Origin','https://waheedahmed7840-art.github.io');
    res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers','X-BV-Fetched-At, X-BV-Data-Mode');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-BV-Data-Mode','public-cached');
    res.setHeader('Cache-Control','no-store');
    if(req.method==='OPTIONS'){res.statusCode=204;return res.end();}
    const json=(code,obj)=>{res.statusCode=code;res.setHeader('Content-Type','application/json; charset=utf-8');return res.end(JSON.stringify(obj,null,2));};
    if(req.method!=='GET'){res.setHeader('Allow','GET, OPTIONS');return json(405,{ok:false,error:'Read-only GET endpoint'});}
    try {
      const upstream=await fetcher(source,{method:'GET',redirect:'error',headers:{Accept:'application/xml, text/xml, text/plain'},signal:globalThis.AbortSignal?.timeout?.(9000)});
      if(!upstream.ok)throw Error('BullionVault upstream HTTP '+upstream.status);
      if(Number(upstream.headers.get('content-length'))>1000000)throw Error('Upstream response too large');
      const xml=await upstream.text();
      if(xml.length>1000000)throw Error('Upstream response too large');
      const markets=inspect(xml);
      const fetchedAt=new Date().toISOString();
      res.setHeader('X-BV-Fetched-At',fetchedAt);
      res.setHeader('Cache-Control','public, max-age=0, s-maxage=60');
      if(diagnostic)return json(200,{ok:true,dataMode:'public-cached',liveVerified:false,source,fetchedAt,quoteTime:null,markets,allThreeTwoSidedUncrossed:currencies.every(c=>markets[c].twoSidedUncrossed),note:'Preliminary XML checks only; dashboard performs XML parsing and order-book validation. Fetch time is not quote time.'});
      res.statusCode=200;
      res.setHeader('Content-Type','text/plain; charset=utf-8');
      return res.end(xml);
    }catch(e){return json(502,{ok:false,dataMode:'unavailable',liveVerified:false,error:String(e.message||e).slice(0,250),source});}
  };
}
module.exports = makeHandler();
