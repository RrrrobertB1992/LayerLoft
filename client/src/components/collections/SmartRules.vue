<!--
  The rules of a smart collection, as today's New and Edit Collection windows have them:
  models that match all or any of the rules, one row a rule (field, the custom field's
  name where it has one, operator and value), a button that takes a rule out, Add rule,
  and how many models the rules find now (asked of the server once typing stops).
-->
<script setup>
import { computed, onBeforeUnmount, watch, ref } from 'vue';
import { mdiClose, mdiPlus } from '@mdi/js';
import { api } from '../../api.js';
import { countOf } from '../../format.js';
import { SMART_FIELDS, SMART_FILE_TYPES, fieldOf, opOf, newRule, startValue, incomplete, rulesToSend } from '../../smartRules.js';

const props = defineProps({
  draft: { type: Object, required: true },
  lists: { type: Object, required: true }
});

const fieldItems = SMART_FIELDS.map(f => ({ title: f.label, value: f.id }));
const opItems = rule => fieldOf(rule.field).ops.map(o => ({ title: o[1], value: o[0] }));
const kindOf = rule => opOf(fieldOf(rule.field), rule.op)[2];

// The choices of a value box. A choice that is gone (a deleted tag, say) still shows,
// so it can be changed.
function choices(rule) {
  const kind = kindOf(rule);
  const l = props.lists;
  let items = [];
  let missing = '(deleted)';
  if (kind === 'tag') items = l.tags.map(t => ({ title: t.name, value: String(t.id) }));
  else if (kind === 'category') items = l.categories.map(c => ({ title: c.name, value: String(c.id) }));
  else if (kind === 'user') { items = l.users.map(u => ({ title: u.username, value: String(u.id) })); if (!l.allUsers) missing = `account #${rule.value}`; }
  else if (kind === 'fileType') items = SMART_FILE_TYPES.map(t => ({ title: t.toUpperCase(), value: t }));
  else if (kind === 'boolean') items = [{ title: 'yes', value: 'true' }, { title: 'no', value: 'false' }];
  else if (kind === 'printer') { items = l.printers.map(p => ({ title: p.name, value: String(p.id) })); missing = '(removed printer)'; }
  const v = rule.value === undefined || rule.value === null ? '' : String(rule.value);
  if (v && !items.some(i => i.value === v)) items = [{ title: missing, value: v }, ...items];
  return items;
}
const isPick = rule => ['tag', 'category', 'user', 'fileType', 'boolean', 'printer'].includes(kindOf(rule));

function setField(i, id) { props.draft.rules[i] = newRule(id, props.lists); }
function setOp(i, id) {
  const rule = props.draft.rules[i];
  const before = kindOf(rule);
  rule.op = id;
  if (kindOf(rule) !== before) rule.value = startValue(kindOf(rule), props.lists);
}
function add() { props.draft.rules.push(newRule('tag', props.lists)); }
function remove(i) { props.draft.rules.splice(i, 1); }

// How many models the rules find now: asked once typing stops, and only the newest answer shows.
const count = ref({ text: '', error: false });
let timer = null;
let seq = 0;
watch(() => JSON.stringify(props.draft), () => {
  clearTimeout(timer);
  const mine = ++seq;
  if (!props.draft.rules.length) { count.value = { text: 'Add a rule to see which models match', error: false }; return; }
  if (incomplete(props.draft)) { count.value = { text: 'Fill in every rule to see how many models match', error: false }; return; }
  count.value = { text: 'Counting…', error: false };
  timer = setTimeout(async () => {
    try {
      const res = await api('/api/projects/smart-preview', { method: 'POST', body: JSON.stringify({ smart_rules: rulesToSend(props.draft) }) });
      if (mine === seq) count.value = { text: `${countOf(Number(res.count) || 0, 'model')} match`, error: false };
    } catch (e) {
      if (mine === seq) count.value = { text: e.message || 'The rules could not be checked', error: true };
    }
  }, 350);
}, { immediate: true });
onBeforeUnmount(() => clearTimeout(timer));
const matchItems = [{ title: 'all', value: 'all' }, { title: 'any', value: 'any' }];
const empty = computed(() => !props.draft.rules.length);
</script>

<template>
  <div class="rules" data-test="smart-rules">
    <div class="rules__match">
      <span>Models that match</span>
      <v-select v-model="props.draft.match" :items="matchItems" hide-details density="compact" class="rules__match-pick" aria-label="Match all or any of the rules" data-test="smart-match" />
      <span>of these rules</span>
    </div>
    <p v-if="empty" class="rules__empty">No rules yet. Add one to choose which models go in.</p>
    <div v-for="(r, i) in props.draft.rules" :key="i" class="rules__row" :data-test="`smart-rule-${i}`">
      <v-autocomplete :model-value="r.field" :items="fieldItems" auto-select-first hide-details density="compact" :aria-label="`Field of rule ${i + 1}`" class="rules__field" data-test="smart-field" @update:model-value="v => v && setField(i, v)" />
      <v-text-field v-if="fieldOf(r.field).key" v-model="r.key" placeholder="Field name" maxlength="200" hide-details density="compact" :aria-label="`Custom field name of rule ${i + 1}`" class="rules__key" data-test="smart-key" />
      <v-select :model-value="r.op" :items="opItems(r)" hide-details density="compact" :aria-label="`Operator of rule ${i + 1}`" class="rules__op" data-test="smart-op" @update:model-value="v => setOp(i, v)" />
      <template v-if="kindOf(r) !== 'none'">
        <v-autocomplete v-if="isPick(r)" v-model="r.value" :items="choices(r)" hide-details density="compact" :aria-label="`Value of rule ${i + 1}`" class="rules__value" data-test="smart-value" />
        <v-text-field v-else-if="kindOf(r) === 'megabytes'" v-model="r.value" type="number" min="0" step="any" placeholder="MB" hide-details density="compact" :aria-label="`Value of rule ${i + 1}`" class="rules__value" data-test="smart-value" />
        <v-text-field v-else-if="kindOf(r) === 'days'" v-model="r.value" type="number" min="1" step="1" placeholder="days" hide-details density="compact" :aria-label="`Value of rule ${i + 1}`" class="rules__value" data-test="smart-value" />
        <v-text-field v-else-if="kindOf(r) === 'date'" v-model="r.value" type="date" hide-details density="compact" :aria-label="`Value of rule ${i + 1}`" class="rules__value" data-test="smart-value" />
        <v-text-field v-else v-model="r.value" maxlength="200" hide-details density="compact" :aria-label="`Value of rule ${i + 1}`" class="rules__value" data-test="smart-value" />
      </template>
      <v-btn icon variant="text" size="small" :aria-label="`Remove rule ${i + 1}`" title="Remove this rule" data-test="smart-remove" @click="remove(i)"><v-icon :icon="mdiClose" /></v-btn>
    </div>
    <div class="rules__foot">
      <v-btn variant="tonal" size="small" :prepend-icon="mdiPlus" data-test="smart-add" @click="add">Add rule</v-btn>
      <span class="rules__count" :class="{ 'rules__count--error': count.error }" aria-live="polite" data-test="smart-count">{{ count.text }}</span>
    </div>
  </div>
</template>

<style scoped>
.rules {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.rules__match {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.rules__match-pick {
  flex: 0 0 96px;
}
.rules__empty {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.rules__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.rules__field {
  flex: 1 1 150px;
}
.rules__key {
  flex: 1 1 120px;
}
.rules__op {
  flex: 1 1 150px;
}
.rules__value {
  flex: 2 1 160px;
}
.rules__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.rules__count {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.rules__count--error {
  color: rgb(var(--v-theme-error));
}
</style>
