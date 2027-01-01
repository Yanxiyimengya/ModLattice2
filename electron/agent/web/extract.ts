import {parentPort,workerData} from 'node:worker_threads';
import {JSDOM,VirtualConsole} from 'jsdom';
import {Readability} from '@mozilla/readability';
import createPurifier from 'dompurify';
import Turndown from 'turndown';
import {clean,noSecrets} from '../core/data';
import {webAddress} from '../content';
const {gfm}=require('turndown-plugin-gfm') as {gfm:Turndown.Plugin};

export function extract(html:string,url:string) {
  // jsdom defaults: no script execution or remote resource loader.
  const dom=new JSDOM(html,{url,virtualConsole:new VirtualConsole()});
  const {document}=dom.window;
  try {
    const title=clean(document.querySelector('h1')?.textContent?.trim() || document.title || '').slice(0,240);
    for (const el of document.querySelectorAll('script,style,noscript,template,link,base,iframe,object,form,svg,nav,aside,footer,button,[hidden],[aria-hidden=true],[role=navigation],[role=banner],.breadcrumb,.breadcrumbs,.sidebar,.advertisement,.cookie-banner,.toc'))
      el.remove();
    const region=document.querySelector('main,article,[role=main]');
    // A documentation page may be mostly reference tables or snippets.
    // Readability occasionally drops those when scoring prose density.
    const article=region?.querySelector('pre,table,h2,h3') ? null :
      new Readability(document.cloneNode(true) as Document,{charThreshold:80,maxElemsToParse:45000,
        disableJSONLD:true,keepClasses:true}).parse();
    const htmlBody=article?.content || region?.innerHTML || document.body.innerHTML;
    const purify=createPurifier(dom.window as unknown as Parameters<typeof createPurifier>[0]);
    const content=purify.sanitize(htmlBody,{RETURN_DOM:true,
      ALLOWED_TAGS:['a','h1','h2','h3','h4','h5','h6','p','pre','code','strong','em','b','i','s','del','hr','br','li','ol','ul',
        'dl','dt','dd','table','caption','tbody','thead','tfoot','tr','td','th','div','span','blockquote','kbd','sub','sup','details','summary'],
      ALLOWED_ATTR:['class','href','align'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false});
    if (!content) throw Error('No readable HTML');
    for (const a of content.querySelectorAll('a')) {
      try {
        const raw=a.getAttribute('href');
        const target=raw && webAddress(new URL(raw,url).href);
        if (target) {
          noSecrets(target.href);
          a.setAttribute('href',target.href);
          continue;
        }
      } catch { /* Keep the label only. */ }
      a.removeAttribute('href');
    }
    for (const table of content.querySelectorAll('table')) {
      const first=table.rows[0];
      if (!first) {table.remove();continue;}
      if (first.parentElement?.tagName!=='THEAD') {
        for (const cell of first.querySelectorAll('td')) {
          const header=document.createElement('th');
          header.append(...cell.childNodes);
          cell.replaceWith(header);
        }
      }
    }
    const md=new Turndown({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-'});
    md.use(gfm);
    md.addRule('technicalCode',{filter:'pre',replacement:(_,node)=>{
      const code=node.querySelector('code')??node;
      const lang=/(?:language-|lang-)([\w+#.-]{1,32})/.exec(code.className+' '+node.className)?.[1]??'';
      const body=(code.textContent??'').replace(/\n$/,'');
      let count=3;
      for (const match of body.matchAll(/~{3,}/g)) count=Math.max(count,match[0].length+1);
      const fence='~'.repeat(count);
      return '\n\n'+fence+lang+'\n'+body+'\n'+fence+'\n\n';
    }});
    const body=clean(md.turndown(content as HTMLElement)).trim();
    return {title,body};
  } finally {dom.window.close();}
}
if (parentPort && workerData) parentPort.postMessage(extract(workerData.html,workerData.url));
