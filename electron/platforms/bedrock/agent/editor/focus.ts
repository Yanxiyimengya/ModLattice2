import {zh} from '../../../../i18n/agent';
import {shortcut} from '../artworkWorkflow';
import {isNative} from '../../native/registry';
import {object} from '../../../../agent/core/data';
import type {Outcome} from '../../../../agent/core/protocol';

export const previewRequest=(text:string)=>/预览|preview/i.test(text)&&/先不写|不写入|只读|read.only|without (?:writing|saving)|preview only/i.test(text);

// This selects descriptions for the wire only. Catalog and Authority still own
// the entire permitted set. An exact find_tools search can load a missing tool.
export function editorFocus(linked?:string,hasScripts=false,hasUploads=false,linkedFood=false,nativeUpload=false,itemUpload=false,imageUpload=false,materialScope=false) {
  return (goal:string,previous:readonly Outcome[])=>{
    const text=goal.toLowerCase();
    const has=(key:keyof typeof zh)=>zh[key].split(' ').some(word=>
      word==='eat' ? /\beat(?:ing|en)?\b/.test(text) :
      word==='tick' ? /\btick\b/.test(text.replace(/\d+\s*ticks?\b/g,'')) :
      word==='.js' ? /\.js\b/.test(text) : text.includes(word));
    const calls=new Set(previous.map(o=>o.call.name));
    const used=(prefix:string)=>[...calls].some(k=>k.startsWith(prefix));
    const script=has('agent.focusScript') || linked==='script' || used('script_');
    const particle=linked==='particle'||used('particle_')||/粒子|特效|particle|\bvfx\b/.test(text);
    const molang=has('agent.focusMolang') || used('molang_');
    const subpacks=has('agent.subpackTags') || used('subpack_');
    const ui=!!linked?.startsWith('ui') || used('ui_') || has('agent.focusUI') || /\bui\b/.test(text);
    const native=particle || ui || subpacks || nativeUpload || has('agent.focusNative') || has('agent.nativeTags') || isNative(linked) || molang || used('content_') ||
      !!linked && ['model','entity','block','recipe','controller','animation','particle','appearance','loot','trade'].includes(linked);
    const food=has('agent.focusFood') || linkedFood && !native && !molang;
    const focused=script || molang || food || native;
    const item=itemUpload || !focused || food || has('agent.focusItem') || used('item_');
    const create=itemUpload || !focused || has('agent.focusCreate') || used('item_create');
    const image=has('agent.focusTexture') || linked==='texture' || used('texture_');
    const previewOnly=previewRequest(text);
    const writing=has('agent.focusWrite') || calls.has('worldgen_edit') || calls.has('worldgen_preview') || calls.has('block_edit') || calls.has('block_preview') || calls.has('document_edit') || calls.has('document_preview');
    // Ordinary edits start with native preflight. Restore the dedicated lookup
    // for explicit questions, targeted repairs or tool discovery.
    const repair=previous.some(({result})=>!result.ok || object(result.value) && result.value.verified===false);
    const lookup=repair || calls.has('compatibility_check') || text.includes('compatibility_check') ||
      has('agent.focusCompatibility') || !has('agent.focusChange');
    return (name:string)=>{
      if (name==='compatibility_check') return lookup;
      if (calls.has(name) || text.includes(name)) return true;
      // Keep the shortcut discoverable by explicit lookup without advertising it by default.
      if(shortcut(name))return /\bart_model\b/i.test(text);
      if(name==='external_assets_authorize'||name==='external_assets'||name==='texture_import')
        return materialScope||used('external_assets')||calls.has('texture_import')||name==='texture_import'&&imageUpload;
      if(previewOnly&&['script_create','item_edit','item_save','project_export','spawn_agent','runtime_inspect','project_validate','project_files','resource_references'].includes(name))return false;
      if(name.startsWith('artwork_')&&focused)return image||native||used('artwork_')||/建模|美术|模型制作|绘画|artwork|modeling/.test(text);
      if (name==='terminal_status') return calls.has('run_command') || has('agent.findCommand');
      if (name==='agent_status') return calls.has('spawn_agent');
      if (name==='project_diff') return has('agent.findDiff');
      if (name==='task_list') return calls.has('update_plan') || calls.has('spawn_agent') || calls.has('run_command') || has('agent.findTask');
      if (name==='spawn_agent') return has('agent.findDelegate') || /sub.?agent/.test(text);
      if (name==='web_fetch') return /https?:\/\/|web[_ ]?fetch/.test(text) || has('agent.findWeb');
      if (name==='web_search') return has('agent.searchWebTags');
      if (name==='run_command') return /\b(?:node|tsc|cli|command|terminal)\b/.test(text) || has('agent.findCommand');
      if (focused && name==='attachment_read') return hasUploads;
      if (name==='package_inspect'||name==='package_import') return hasUploads;
      if (focused && name.startsWith('resource_delete')) return has('agent.deleteTags');
      if (name==='resource_organize') return materialScope || hasUploads || has('agent.moveTags') || has('agent.folderTags');
      if (name.startsWith('resource_move')) return has('agent.moveTags') || used('resource_move');
      if (name==='script_configure') return script && (hasScripts || calls.has('script_create') || calls.has('script_check') || has('agent.focusConfig'));
      // Native previews do not require navigation on a project with no scripts.
      if (name==='script_lsp' && !hasScripts && !calls.has('script_create') && /预览|preview/i.test(text) &&
          !/导航|诊断|定义|引用|补全|diagnostic|definition|reference|completion/i.test(text)) return false;
      if (name==='script_platform')return script||food||/java|fabric|forge|平台/i.test(text);
      if (name.startsWith('script_')) return script || food;
      if (name.startsWith('molang_')) return molang || native;
      if (name.startsWith('content_')) return native;
      if (name.startsWith('subpack_')) return subpacks;
      if (name.startsWith('translation_')) return has('agent.focusTranslation') || used('translation_');
      if (name==='texture_register' || name==='texture_preview') return image || native;
      if (name==='ui_preview') return ui;
      if (name.startsWith('particle_')) return particle;
      if (name==='project_validate') return focused || has('agent.focusExport');
      if (name==='item_create' || name==='item_create_preview') return item && create;
      if (name.startsWith('item_')) return item;
      if(name==='worldgen_preview'||name==='worldgen_edit')return linked==='dimension'||used('worldgen_')||/世界|地形|维度|浮岛|群系|矿脉|world|terrain|island|dimension|biome/i.test(text);
      if(name==='block_preview'||name==='block_edit')return linked==='block'||used('block_')||/方块|\bblocks?\b/.test(text);
      if (name==='document_edit'||name==='document_save'||name==='document_preview')
        return native || (script && (hasScripts || used('script_create'))) || writing || linked==='function';
      if (!focused) return true;
      if (name==='model_inspect'||name==='project_image') return image || linked==='model' || native;
      if (['stack_change','resource_list','diagnostic_summary','inspector','project_overview'].includes(name))
        return has('agent.focusLegacy');
      return true;
    };
  };
}
