<!--
  Settings, Connections, MCP server (issue #67), as today's MCP Server tab: what the
  Model Context Protocol server is, Test connection, that an API key is needed, the two
  endpoints and the client settings to copy, and the tools it offers (read from the
  server itself when it answers).
-->
<script setup>
import { computed, ref } from 'vue';
import { mdiContentCopy, mdiCheckCircleOutline } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import SettingsSection from '../../components/SettingsSection.vue';

const origin = window.location.origin;
const sseUrl = `${origin}/api/mcp/sse`;
const httpUrl = `${origin}/api/mcp`;
const stdioConfig = JSON.stringify({ mcpServers: { layerloft: { command: 'node', args: ['PATH_TO_LAYERLOFT/app/scripts/mcp-server.js'] } } }, null, 2);
const sseConfig = JSON.stringify({ mcpServers: { layerloft: { url: sseUrl, headers: { Authorization: 'Bearer YOUR_LAYERLOFT_API_KEY' } } } }, null, 2);

// Today's list, until the server says which it has.
const KNOWN = [
  { name: 'search_models', description: 'Search models by query, tags, category, or print status with result limits.' },
  { name: 'get_model_details', description: 'Fetch full model metadata, files list, print history, tags, and versions.' },
  { name: 'list_collections', description: 'List all collections with model counts.' },
  { name: 'get_collection', description: 'Fetch details and the list of 3D models in a collection.' },
  { name: 'get_slicer_link', description: 'Make direct orcaslicer://, bambustudio:// or prusa:// links.' },
  { name: 'update_model', description: 'Update the title, print tips or tags of a model you own (admins: any model).' }
];
const tools = ref(KNOWN);

const testing = ref(false);
const result = ref(null);

async function test() {
  testing.value = true;
  result.value = null;
  const start = Date.now();
  try {
    await api('/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'ping' }) });
    const latency = Date.now() - start;
    const list = await api('/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/list' }) }).catch(() => null);
    const found = list && list.result && Array.isArray(list.result.tools) ? list.result.tools : null;
    if (found && found.length) tools.value = found.map(t => ({ name: t.name, description: t.description || '' }));
    result.value = { ok: true, text: `The MCP server answered in ${latency} ms, with ${tools.value.length} tools.` };
  } catch (e) {
    result.value = { ok: false, text: `The MCP server didn't answer: ${e.message || 'server error'}` };
  } finally {
    testing.value = false;
  }
}

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    notify(`${what} copied`);
  } catch (e) {
    notify(`Couldn't copy the ${what.toLowerCase()}. Select it and copy it yourself.`, 'error');
  }
}
const toolCount = computed(() => tools.value.length);
</script>

<template>
  <SettingsSection title="MCP server" text="The Model Context Protocol (MCP) server lets AI assistants such as Claude Desktop, Cursor and Cline search and work with your library in plain words.">
    <v-card variant="flat" class="mcp__card">
      <div class="mcp__status">
        <v-chip color="success" variant="tonal" :prepend-icon="mdiCheckCircleOutline" data-test="mcp-active">Active</v-chip>
        <span class="mcp__hint">Open MCP standard (protocol 2024-11-05).</span>
        <v-btn variant="tonal" :loading="testing" class="mcp__btn" data-test="mcp-test" @click="test">Test connection</v-btn>
      </div>
      <v-alert v-if="result" :type="result.ok ? 'success' : 'error'" variant="tonal" closable data-test="mcp-test-result" @click:close="result = null">{{ result.text }}</v-alert>
      <v-alert type="warning" variant="tonal" class="mcp__note" data-test="mcp-key-note">
        <strong>An API key is needed.</strong> The SSE and JSON-RPC endpoints answer only with a LayerLoft API key, sent as <code>Authorization: Bearer &lt;key&gt;</code>. Make one in <a href="/#/profile">Profile, API and integrations</a>. The AI tool then sees and changes only what that account may: private collections stay private, and only a model's owner or an admin can change it. A viewer account's key can search and read but changes nothing. The stdio server runs on the LayerLoft computer itself and reads the database directly, so it needs no key and has full access.
      </v-alert>
    </v-card>

    <v-card variant="flat" class="mcp__card">
      <h3 class="mcp__heading">Endpoints</h3>
      <p class="mcp__hint">Connect over HTTP Server-Sent Events (SSE), JSON-RPC, or standard input and output (stdio).</p>
      <div class="mcp__grid">
        <div class="mcp__box">
          <v-text-field :model-value="sseUrl" readonly label="SSE endpoint (web and network clients)" hint="Streams both ways, with POST /api/mcp/messages." persistent-hint class="mcp__mono" data-test="mcp-sse-url">
            <template #append-inner><v-btn icon variant="text" size="small" aria-label="Copy the SSE address" data-test="mcp-copy-sse" @click="copy(sseUrl, 'SSE address')"><v-icon :icon="mdiContentCopy" /></v-btn></template>
          </v-text-field>
        </div>
        <div class="mcp__box">
          <v-text-field :model-value="httpUrl" readonly label="JSON-RPC endpoint" hint="Standard JSON-RPC 2.0, for direct POST requests." persistent-hint class="mcp__mono" data-test="mcp-http-url">
            <template #append-inner><v-btn icon variant="text" size="small" aria-label="Copy the JSON-RPC address" @click="copy(httpUrl, 'JSON-RPC address')"><v-icon :icon="mdiContentCopy" /></v-btn></template>
          </v-text-field>
        </div>
      </div>
    </v-card>

    <v-card variant="flat" class="mcp__card">
      <h3 class="mcp__heading">Client setup</h3>
      <p class="mcp__hint">Add LayerLoft to your AI tool's settings file (such as <code>claude_desktop_config.json</code> or Cursor's MCP settings).</p>
      <div class="mcp__grid">
        <div class="mcp__box">
          <div class="mcp__box-head"><strong>Claude Desktop or Cursor (stdio)</strong><v-btn variant="text" size="small" :prepend-icon="mdiContentCopy" data-test="mcp-copy-stdio" @click="copy(stdioConfig, 'Stdio settings')">Copy</v-btn></div>
          <pre class="mcp__code" data-test="mcp-json-stdio">{{ stdioConfig }}</pre>
          <span class="mcp__hint">Replace <code>PATH_TO_LAYERLOFT</code> with the full path of your LayerLoft folder.</span>
        </div>
        <div class="mcp__box">
          <div class="mcp__box-head"><strong>Remote or SSE client</strong><v-btn variant="text" size="small" :prepend-icon="mdiContentCopy" @click="copy(sseConfig, 'SSE settings')">Copy</v-btn></div>
          <pre class="mcp__code" data-test="mcp-json-sse">{{ sseConfig }}</pre>
          <span class="mcp__hint">Works with any client that supports the standard MCP SSE transport. Replace <code>YOUR_LAYERLOFT_API_KEY</code> with your API key.</span>
        </div>
      </div>
    </v-card>

    <v-card variant="flat" class="mcp__card">
      <h3 class="mcp__heading" data-test="mcp-tools-title">Tools ({{ toolCount }})</h3>
      <p class="mcp__hint">What connected AI assistants can do:</p>
      <div class="mcp__grid">
        <div v-for="t in tools" :key="t.name" class="mcp__box" data-test="mcp-tool">
          <code class="mcp__tool">{{ t.name }}</code>
          <span class="mcp__hint">{{ t.description }}</span>
        </div>
      </div>
    </v-card>
  </SettingsSection>
</template>

<style scoped>
.mcp__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.mcp__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.mcp__status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.mcp__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.mcp__btn {
  margin-left: auto;
  min-height: var(--ll-touch-target);
}
.mcp__note {
  font-size: var(--ll-text-sm);
}
.mcp__note a {
  color: inherit;
}
.mcp__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
  gap: var(--ll-space-3);
}
.mcp__box {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  min-width: 0;
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
}
.mcp__box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.mcp__mono :deep(input) {
  font-family: monospace;
  font-size: var(--ll-text-sm);
}
.mcp__code {
  margin: 0;
  padding: var(--ll-space-3);
  overflow-x: auto;
  font-size: var(--ll-text-xs);
  border-radius: var(--ll-radius-sm);
  background: rgb(var(--v-theme-surface));
}
.mcp__tool {
  font-weight: 700;
  color: rgb(var(--v-theme-primary));
  overflow-wrap: anywhere;
}
@media (max-width: 599px) {
  .mcp__card {
    padding: var(--ll-space-3);
  }
  .mcp__btn {
    margin-left: 0;
  }
}
</style>
