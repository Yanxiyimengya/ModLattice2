<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { LButton, LPropertyGroup } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { Request, Info } from '../../electron/agent/protocol';
import ProviderSettings from './ProviderSettings.vue';
import ArtworkSettings from './ArtworkSettings.vue';
import McpSettings from './McpSettings.vue';
import GlobalMcp from './GlobalMcp.vue';
import { label } from './labels';
import SpeechSettings from './SpeechSettings.vue';

const props = defineProps<{ session?: string; fields: { id: string }[] }>();
const show = (id: string) => props.fields.some(f => f.id === id);
const info = ref<Info>();
const busy = ref(false), error = ref('');
async function request(req: Request) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const r = await window.desktop.agent(req);
    if (r.error) error.value = r.error;
    if (r.info) info.value = r.info;
  } catch {
    error.value = 'failed';
  } finally {
    busy.value = false;
  }
}
onMounted(() => request({ type: 'info' }));
const off = window.desktop.onAgent((_, event) => {
  if (event.type === 'info') info.value = event.info;
  if (event.type === 'speech' && info.value) info.value.speech = event.speech;
});
onBeforeUnmount(off);
</script>
<template>
  <div class="connection-settings" data-group="agent">
    <ProviderSettings v-if="show('models') && info" :profiles="info.profiles" :catalog-status="info.catalogStatus" :disabled="busy" @updated="info = $event" />
    <SpeechSettings v-if="show('speech') && info" :status="info.speech" :busy="busy" @request="request" />
    <GlobalMcp v-if="show('mcp')"/>
    <ArtworkSettings v-if="show('mcp')&&props.session" :session="props.session"/>
    <McpSettings v-if="show('mcp')" :updates="info?.servers"/>
    <LPropertyGroup v-if="show('mcp') && props.session" :label="t('agent.mcpPeer')">
      <div class="actions">
        <LButton
          data-offer
          :title="t('agent.peerHint')"
          icon="link"
          :disabled="busy"
          @click="
            request({ type: 'peer', session: props.session, action: info?.offering ? 'close' : 'offer' })
          "
          >{{ info?.offering ? t('agent.unshare') : t('agent.offer') }}</LButton
        >
        <LButton
          data-connect
          :title="t('agent.peerHint')"
          :disabled="busy"
          @click="
            request({
              type: 'peer',
              session: props.session,
              action: info?.connected ? 'disconnect' : 'connect',
            })
          "
          >{{ info?.connected ? t('agent.unlink') : t('agent.link') }}</LButton
        >
      </div>
    </LPropertyGroup>
    <p role="alert" v-if="error">{{ label(error) }}</p>
  </div>
</template>
<style scoped>
.connection-settings {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 10px;
}
p {
  color: var(--l-text-2);
  line-height: 1.55;
  font-size: 12px;
  margin: 3px 10px 10px;
}
[role='alert'] {
  position: sticky;
  bottom: 0;
  color: var(--l-text);
  padding: 6px;
  background: var(--l-surface);
  border-left: 3px solid var(--l-accent-amber);
}
</style>
