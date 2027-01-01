<script setup lang="ts">
import {ref} from 'vue';
import {LButton,LDialog,LIcon,LSwitch} from 'lattice-ui';
import {display,t} from '../../electron/i18n';
import {plugins,pluginTitle,pluginError,pluginBusy,updatePlugins} from '../extensions';

const removing=ref('');
function remove(){
  void updatePlugins({type:'remove',id:removing.value});
  removing.value='';
}
void updatePlugins();
</script>

<template>
  <section class="settings-sheet" data-group="plugins">
    <h3><LIcon name="layers"/>{{ t('plugins.title') }}
      <LButton icon="plus" icon-only variant="subtle" data-install-plugin :disabled="pluginBusy"
               :label="t('plugins.install')" :title="t('plugins.install')" @click="updatePlugins({type:'install'})"/>
    </h3>
    <div class="plugins">
      <div v-for="row in plugins" :key="row.id" class="plugin" :data-plugin="row.id">
        <LIcon :name="row.commands.length?'command':'code'" :class="{active:row.enabled&&!row.blocked}"/>
        <div class="identity">
          <div><strong>{{ row.id }}</strong> <small>{{ row.version }}</small> <small v-if="row.builtin">{{ t('plugins.sample') }}</small></div>
          <div class="features">
            <span v-for="cmd in row.commands" :key="cmd.id" :title="t('plugins.access')">{{ pluginTitle(cmd) }}</span>
            <code v-for="lib in row.libraries" :key="lib">{{ lib }}</code>
            <code v-for="lib in row.imports" :key="'use:'+lib"><LIcon name="link"/>{{ lib }}</code>
          </div>
          <div v-if="row.blocked" class="warning" role="status"><LIcon name="alert"/>{{ t('plugins.required',{name:row.blocked}) }}</div>
        </div>
        <LButton v-if="!row.builtin" icon="trash" variant="subtle" icon-only :disabled="pluginBusy"
                 :label="t('plugins.remove')" :title="t('plugins.remove')" @click="removing=row.id"/>
        <LSwitch hide-label :label="t('plugins.toggle',{name:row.id})" :disabled="pluginBusy" :model-value="row.enabled"
                 @update:model-value="updatePlugins({type:'enable',id:row.id,enabled:$event})"/>
      </div>
    </div>
    <div v-if="pluginError" role="alert" class="warning">{{ display(pluginError) }}</div>
    <LDialog :model-value="!!removing" :title="t('plugins.confirm',{name:removing})" @update:model-value="removing=''">
      <div class="actions"><LButton @click="removing=''">{{ t('common.cancel') }}</LButton>
        <LButton variant="danger" @click="remove">{{ t('plugins.remove') }}</LButton></div>
    </LDialog>
  </section>
</template>

<style scoped>
h3 .l-button {margin-left:auto}
.plugin,.features,.warning,.actions {display:flex;align-items:center;gap:10px}
.plugin {border-bottom:1px solid var(--l-line);padding:9px 2px}
.plugin > .l-icon {width:20px;height:20px;color:var(--l-text-3);flex:none}
.plugin > .active {color:var(--l-accent)}
.identity {flex:1;min-width:0;overflow-wrap:anywhere}
small,.features {color:var(--l-text-2);font-size:12px}
small {margin-left:5px}
.features {margin-top:3px;flex-wrap:wrap;row-gap:2px}
code {font:12px var(--l-mono)}
.features .l-icon,.warning .l-icon {vertical-align:middle;width:13px;height:13px;margin-right:4px}
.warning {font-size:12px;color:var(--l-danger);gap:2px;margin-top:4px}
.actions {justify-content:flex-end}
</style>
