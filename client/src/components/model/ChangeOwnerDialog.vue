<!-- Hand a model to another account (PUT /api/models/:id/owner), for whoever may change owners. -->
<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, model: { type: Object, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);
const users = ref([]);
const roles = ref([]);
const picked = ref(null);
const saving = ref(false);
const error = ref('');
const current = computed(() => users.value.find(u => Number(u.id) === Number(props.model.user_id)) || null);
// An account whose role can't change models gets a note in the list.
const mayEdit = u => {
  if (u.role === 'owner') return true;
  const role = roles.value.find(r => r.id === (u.role === 'user' ? 'uploader' : u.role));
  return !role || role.permissions.includes('editOwnModels') || role.permissions.includes('editAnyModel');
};
const choices = computed(() => users.value.map(u => ({ title: `${u.username}${mayEdit(u) ? '' : " (can't change models)"}`, value: Number(u.id) })));

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  try {
    const [list, roleList] = await Promise.all([api('/api/users'), api('/api/roles').catch(() => [])]);
    users.value = list || [];
    roles.value = Array.isArray(roleList) ? roleList : (roleList && roleList.roles) || [];
    picked.value = current.value ? Number(current.value.id) : null;
  } catch (e) {
    error.value = e.message;
  }
});

async function save() {
  if (!picked.value) return;
  saving.value = true;
  error.value = '';
  try {
    const res = await api(`/api/models/${Number(props.model.id)}/owner`, { method: 'PUT', body: JSON.stringify({ user_id: picked.value }) });
    notify(`${res.owner_name} owns this model now`);
    emit('update:modelValue', false);
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Change Owner" @update:model-value="emit('update:modelValue', $event)">
    <p>Only the account that owns a model, and admins, can change it.
      <template v-if="current"> It belongs to <strong>{{ current.username }}</strong> now.</template>
      <template v-else> It has no owner now, so only admins can change it.</template>
    </p>
    <v-select v-model="picked" :items="choices" label="New owner" placeholder="Choose an account" data-test="owner-select" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :disabled="!picked" :loading="saving" data-test="owner-save" @click="save">Change owner</v-btn>
    </template>
  </ModelDialog>
</template>
