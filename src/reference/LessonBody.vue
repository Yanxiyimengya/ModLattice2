<script setup lang="ts">
import {computed} from 'vue';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import CodeSample from './CodeSample.vue';
const props=defineProps<{source:string}>();
const emit=defineEmits<{jump:[id:string]}>();
const md=new MarkdownIt({html:false,linkify:false,maxNesting:18}).disable('image');
const internal=/^(?:#api\/[\w.:]+|(?:\.\/)?[a-z0-9_-]+\.md)$/;
md.validateLink=url=>internal.test(url);
const parts=computed(()=>{
  const env={tableCellBudget:1024};
  const tokens=md.parse(props.source,env);
  if(tokens.length>6000)return [{code:props.source,language:'text',html:''}];
  const result:{html:string;code:string;language:string}[]=[];
  let start=0;
  function chunk(end:number){
    if(end<=start)return;
    const html=DOMPurify.sanitize(md.renderer.render(tokens.slice(start,end),md.options,env),{
      ALLOWED_TAGS:'p strong em s h1 h2 h3 h4 h5 h6 pre code hr br ul ol li blockquote table thead tbody tr th td a'.split(' '),
      ALLOWED_ATTR:['href','start'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,ALLOWED_URI_REGEXP:internal,
    });
    result.push({html,code:'',language:''});
  }
  for(const [i,token] of tokens.entries()){
    if(token.type!=='fence'||token.level!==0||result.length>80)continue;
    chunk(i);
    result.push({html:'',code:token.content.trimEnd(),language:token.info.trim().split(/\s/)[0]});
    start=i+1;
  }
  chunk(tokens.length);
  return result;
});
function follow(event:MouseEvent){
  const link=event.target instanceof Element?event.target.closest('a'):null;
  if(!link)return;
  event.preventDefault();
  const href=link.getAttribute('href');
  if(href&&internal.test(href))emit('jump',href.replace(/^#api\//,''));
}
</script>
<template>
  <section class="markdown" @click="follow">
    <template v-for="(part,i) in parts" :key="i">
      <div v-if="part.html" v-html="part.html"/>
      <CodeSample v-else :source="part.code" :language="part.language"/>
    </template>
  </section>
</template>
<style scoped>
.markdown { color:var(--l-text-2); overflow-wrap:anywhere; font-size:14px; line-height:1.8; user-select:text; }
.markdown :deep(:is(h1,h2,h3,h4)){color:var(--l-text);font-weight:600;line-height:1.45;margin:22px 0 8px;}
.markdown :deep(h1){font-size:22px;margin-top:6px;}
.markdown :deep(h2){font-size:17px;}
.markdown :deep(h3){font-size:15px;}
.markdown :deep(p){margin:6px 0 12px;}
.markdown :deep(:is(ol,ul)){padding-left:22px;}
.markdown :deep(li){margin-bottom:4px;}
.markdown :deep(a){color:var(--l-accent);text-decoration:underline;text-underline-offset:3px;}
.markdown :deep(:not(pre)>code){font:13px Consolas,monospace;background:var(--l-bg);color:var(--l-text);padding:2px 4px;border-radius:3px;}
.markdown :deep(pre){white-space:pre-wrap;}
.markdown :deep(blockquote){margin:10px 0;padding-left:14px;border-left:3px solid var(--l-accent);}
.markdown :deep(table){border-collapse:collapse;font-size:13px;width:100%;}
.markdown :deep(:is(th,td)){text-align:left;vertical-align:top;border-bottom:1px solid var(--l-line);padding:6px;}
</style>
