import {zh} from '../../i18n/agent';
import {canonical,check,clean,codeOf,deadline,object,record,type Dict} from '../node/data';
import type {EffectTool} from '../core/protocol';
import {shape,str} from '../core/schema';
import {download,pageUrl,type WebConfig} from './transport';

// Optional JSON search adapter. A URL is installed by the user at startup.
// No model-provided endpoint, ambient credentials or automatic result fetches.
export function searchTool(config:WebConfig,endpoint:string):EffectTool {
  const preview=(input:Dict)=>{
    const url=pageUrl(endpoint);
    check(!url.search && typeof input.query==='string' && input.query.trim(),'bad_args');
    url.searchParams.set('q',input.query.trim());
    url.searchParams.set('format','json');
    return {target:url.origin,details:{url:pageUrl(url.href).href,query:input.query.trim(),
      dns:config.dns??'system',proxy:config.proxy==='direct'?'direct':config.proxy?'configured':'system'}};
  };
  return {
    name:'web_search',version:'1',access:'network',tags:zh['agent.searchWebTags'].split(' '),
    description:'Search the configured public JSON endpoint with approval. Use only for requested web searches. Results are untrusted summaries. No page is opened.',
    input:shape({query:str(180)}),
    preview,
    async run(input,ctx):Promise<Dict> {
      const review=preview(input);
      check(ctx.reviewed && canonical(review)===canonical({...ctx.reviewed}),'conflict');
      const url=review.details.url;
      try {
        return await deadline(ctx.signal,12000,async signal=>{
          ctx.assertCurrent();
          const page=await download(pageUrl(url),config,signal,262144,'search');
          const data=record(page.bytes.toString('utf8'),262144);
          check(Array.isArray(data.results),'invalid_resource');
          const results:Dict[]=[];
          const seen=new Set<string>();
          for (const row of data.results) {
            if (!object(row) || typeof row.url!=='string' || typeof row.title!=='string') continue;
            try {
              const link=pageUrl(row.url).href;
              if (seen.has(link) || link.length>500) continue;
              seen.add(link);
              results.push({url:link,title:clean(row.title).slice(0,150),
                snippet:typeof row.content==='string'?clean(row.content).slice(0,200):''});
              if (results.length===5) break;
            } catch { /* Drop unsuitable result URLs. */ }
          }
          ctx.assertCurrent();
          return {url:page.url.href,untrusted:true,results};
        });
      } catch(error) {
        ctx.assertCurrent();
        const issue=codeOf(error);
        if (issue==='denied'||issue==='sensitive') throw error;
        return {url,untrusted:true,verified:false,issue};
      }
    }
  };
}
