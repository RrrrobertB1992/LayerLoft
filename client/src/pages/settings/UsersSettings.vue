<!--
  Settings, Accounts and security, Users and roles (issue #67), as today's Users & Roles
  tab: every account with its role, the Owner first, a role to change and Delete for
  each account the person may manage, Invite (by mail, or a link to pass on when no
  mail goes out), what each role may do, and for the Owner the roles themselves: Add
  role, Edit with a box for each permission, Put back as it came, and Delete.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { mdiAccountPlusOutline, mdiPlus, mdiContentCopy } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, session, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const loaded = ref(false);
const loadError = ref('');
const users = ref([]);
const info = ref({ permissions: [], roles: [], canEdit: false });

const meOwner = computed(() => Boolean(session.user && session.user.role === 'owner'));
const myPerms = computed(() => (session.user && session.user.permissions) || []);

async function refresh() {
  const [u, r] = await Promise.all([api('/api/users'), api('/api/roles').catch(() => null)]);
  users.value = Array.isArray(u) ? u : [];
  if (r && Array.isArray(r.roles)) info.value = r;
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageUsers')) return;
    await refresh();
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const roleOf = u => (u.role === 'user' ? 'uploader' : u.role);
const roleById = id => info.value.roles.find(r => r.id === id);
const roleName = id => (roleById(id) ? roleById(id).name : id);
const total = computed(() => (info.value.permissions || []).length);
function summary(r) {
  const n = (r.permissions || []).length;
  if (r.id === 'owner' || (total.value && n >= total.value)) return 'Every permission';
  if (!n) return 'No permissions: looks only';
  return `${n} of ${total.value} permissions`;
}

// The Owner first, then by user name.
const sorted = computed(() => [...users.value].sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : String(a.username).localeCompare(String(b.username), undefined, { sensitivity: 'base' }))));
// Someone who isn't the Owner may change or delete only an account whose role has
// nothing theirs lacks, and not their own (the server checks the same).
function mayManage(u) {
  if (meOwner.value) return true;
  if (session.user && Number(u.id) === Number(session.user.id)) return false;
  const r = roleById(roleOf(u));
  return !r || r.permissions.every(p => myPerms.value.includes(p));
}
const isMe = u => Boolean(session.user) && Number(u.id) === Number(session.user.id);
const givable = u => info.value.roles.filter(r => r.id !== 'owner' && (r.canGive !== false || r.id === roleOf(u))).map(r => ({ title: r.name, value: r.id }));

async function changeRole(u, role) {
  try {
    await api(`/api/users/${Number(u.id)}/role`, { method: 'PUT', body: JSON.stringify({ role }) });
    const name = roleName(role);
    notify(`${u.username} is now ${/^[AEIOU]/i.test(name) ? 'an' : 'a'} ${name}`);
  } catch (e) {
    notify(e.message, 'error');
  }
  // The list shows each account's role as saved, also after a failed change.
  await refresh().catch(() => {});
}

const deletingUser = ref(null);
const busy = ref(false);
async function deleteUser() {
  busy.value = true;
  const u = deletingUser.value;
  try {
    await api(`/api/users/${Number(u.id)}`, { method: 'DELETE' });
    notify(`Account "${u.username}" deleted`);
    deletingUser.value = null;
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
    await refresh().catch(() => {});
  }
}

// ── Invite ──
const inviteOpen = ref(false);
const inviteEmail = ref('');
const inviteError = ref('');
const inviteLink = ref('');
const inviteWhy = ref('');
const inviting = ref(false);
function openInvite() {
  inviteEmail.value = '';
  inviteError.value = '';
  inviteLink.value = '';
  inviteOpen.value = true;
}
async function invite() {
  const email = inviteEmail.value.trim();
  inviteError.value = '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    inviteError.value = 'Type the email address of the person to invite.';
    return;
  }
  inviting.value = true;
  try {
    const res = await api('/api/auth/invite', { method: 'POST', body: JSON.stringify({ email }) });
    if (res && res.emailSent) {
      inviteOpen.value = false;
      notify(`Invite sent to ${email}`);
      return;
    }
    // No mail went out (no mail server, or it failed): a link to pass on.
    inviteLink.value = `${window.location.origin}/#/register?token=${encodeURIComponent(res.token)}`;
    inviteWhy.value = !res.emailError || /not configured/i.test(res.emailError)
      ? "Email isn't set up in Settings, Email (SMTP), so no mail went out."
      : `LayerLoft couldn't send the mail (${res.emailError}).`;
    notify(`Invite made for ${email}. Send them the link.`);
  } catch (e) {
    inviteError.value = e.message === 'User already exists' ? `There is already an account with ${email}.` : e.message;
  } finally {
    inviting.value = false;
  }
}
async function copyLink() {
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    notify('Invite link copied');
  } catch (e) {
    notify('Select the link and copy it (Ctrl+C, or a long press on a phone).', 'info');
  }
}

// ── Roles (the Owner) ──
const roleOpen = ref(false);
const editingRole = ref(null);
const roleForm = reactive({ name: '', description: '', permissions: [] });
const roleError = ref('');
const savingRole = ref(false);
const groups = computed(() => {
  const out = [];
  for (const p of info.value.permissions || []) {
    let g = out.find(x => x.name === p.group);
    if (!g) out.push(g = { name: p.group, items: [] });
    g.items.push(p);
  }
  return out;
});
function openRole(role = null) {
  editingRole.value = role;
  Object.assign(roleForm, { name: role ? role.name : '', description: role ? role.description || '' : '', permissions: role ? [...role.permissions] : [] });
  roleError.value = '';
  roleOpen.value = true;
}
async function saveRole() {
  const name = roleForm.name.trim();
  if (!name) return (roleError.value = 'Give the role a name.');
  savingRole.value = true;
  roleError.value = '';
  try {
    const body = { name, description: roleForm.description.trim(), permissions: [...roleForm.permissions] };
    if (editingRole.value) await api(`/api/roles/${encodeURIComponent(editingRole.value.id)}`, { method: 'PUT', body: JSON.stringify(body) });
    else await api('/api/roles', { method: 'POST', body: JSON.stringify(body) });
    notify(editingRole.value ? `${name} saved` : `Role ${name} added`);
    roleOpen.value = false;
    await refresh();
  } catch (e) {
    roleError.value = e.message;
  } finally {
    savingRole.value = false;
  }
}
const resettingRole = ref(null);
async function resetRole() {
  busy.value = true;
  const role = resettingRole.value;
  try {
    await api(`/api/roles/${encodeURIComponent(role.id)}/reset`, { method: 'POST' });
    notify(`${role.name} is back as it came`);
    resettingRole.value = null;
    roleOpen.value = false;
    await refresh();
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}
const deletingRole = ref(null);
async function deleteRole() {
  busy.value = true;
  const role = deletingRole.value;
  try {
    const res = await api(`/api/roles/${encodeURIComponent(role.id)}`, { method: 'DELETE' });
    const n = res && res.movedToViewer;
    notify(`Role "${role.name}" deleted.${n ? ` ${n} ${n === 1 ? 'account is now a Viewer' : 'accounts are now Viewers'}.` : ''}`);
    deletingRole.value = null;
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
    await refresh().catch(() => {});
  }
}
</script>

<template>
  <SettingsSection title="Users and roles" text="Who has an account, and what each role may do.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageUsers')" type="info" variant="tonal">Your role can't manage accounts.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The accounts couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && can('manageUsers') && !loadError">
      <v-card variant="flat" class="us__card" data-test="users-panel">
        <div class="us__head">
          <span class="us__title">Accounts</span>
          <v-chip size="small" variant="tonal" data-test="users-count">{{ users.length }}</v-chip>
          <v-btn color="primary" :prepend-icon="mdiAccountPlusOutline" class="us__head-btn" data-test="users-invite" @click="openInvite">Invite</v-btn>
        </div>
        <ul class="us__guide" data-test="users-guide">
          <li v-for="r in info.roles" :key="r.id"><strong>{{ r.name }}:</strong> {{ r.description || summary(r) }}</li>
        </ul>
        <p v-if="!users.length" class="us__hint">No accounts yet.</p>
        <v-list v-else class="us__list" lines="two" data-test="users-list">
          <v-list-item v-for="u in sorted" :key="u.id" class="us__row" :data-user="u.username">
            <template #prepend><v-avatar color="primary" variant="tonal" size="36" class="us__avatar">{{ String(u.username || '?').trim().charAt(0).toUpperCase() || '?' }}</v-avatar></template>
            <v-list-item-title class="us__name">
              <span>{{ u.username }}</span>
              <v-chip v-if="u.role === 'owner'" size="x-small" color="primary" variant="tonal" title="The first account. It can do everything, its role can't be changed and it can't be deleted.">Owner</v-chip>
              <v-chip v-if="isMe(u)" size="x-small" variant="tonal">You</v-chip>
            </v-list-item-title>
            <v-list-item-subtitle>{{ u.email || 'No email' }}</v-list-item-subtitle>
            <div class="us__actions">
              <v-select v-if="u.role !== 'owner' && mayManage(u)" :model-value="roleOf(u)" :items="givable(u)" density="compact" hide-details :aria-label="`Role of ${u.username}`" class="us__role" data-test="users-role" @update:model-value="changeRole(u, $event)" />
              <span v-else class="us__fixed" data-test="users-role-fixed">{{ roleName(roleOf(u)) }}</span>
              <v-btn v-if="u.role !== 'owner' && !isMe(u) && mayManage(u)" variant="text" color="error" size="small" :aria-label="`Delete ${u.username}`" data-test="users-delete" @click="deletingUser = u">Delete</v-btn>
            </div>
          </v-list-item>
        </v-list>
      </v-card>

      <v-card v-if="info.canEdit" variant="flat" class="us__card" data-test="roles-panel">
        <div class="us__head">
          <span class="us__title">Roles</span>
          <v-chip size="small" variant="tonal" data-test="roles-count">{{ info.roles.length }}</v-chip>
          <v-btn color="primary" :prepend-icon="mdiPlus" class="us__head-btn" data-test="roles-add" @click="openRole()">Add role</v-btn>
        </div>
        <p class="us__hint">Choose what each role may do. The Owner always has everything. Admin, Uploader and Viewer can't be renamed or deleted: new accounts start as Uploaders, and an account whose role you delete becomes a Viewer.</p>
        <v-list class="us__list" lines="two" data-test="roles-list">
          <v-list-item v-for="r in info.roles" :key="r.id" class="us__row" :data-role="r.id">
            <v-list-item-title class="us__name">
              <span>{{ r.name }}</span>
              <v-chip v-if="r.id === 'owner'" size="x-small" color="primary" variant="tonal">Locked</v-chip>
              <v-chip v-else-if="r.builtIn" size="x-small" variant="tonal">Built in</v-chip>
            </v-list-item-title>
            <v-list-item-subtitle>{{ summary(r) }}<template v-if="r.userCount != null"> · {{ r.userCount }} {{ r.userCount === 1 ? 'account' : 'accounts' }}</template></v-list-item-subtitle>
            <div class="us__actions">
              <v-btn v-if="r.id !== 'owner'" variant="text" size="small" :aria-label="`Edit ${r.name}`" data-test="roles-edit" @click="openRole(r)">Edit</v-btn>
              <v-btn v-if="!r.builtIn" variant="text" color="error" size="small" :aria-label="`Delete ${r.name}`" data-test="roles-delete" @click="deletingRole = r">Delete</v-btn>
            </div>
          </v-list-item>
        </v-list>
      </v-card>
    </template>

    <ModelDialog v-model="inviteOpen" title="Invite someone">
      <template v-if="!inviteLink">
        <v-text-field v-model="inviteEmail" type="email" maxlength="254" label="Email address" placeholder="name@example.com" autocomplete="off" autofocus hint="The new account starts as an Uploader; you can change its role after it signs up. The invite works for 7 days." persistent-hint data-test="invite-email" @keydown.enter.prevent="invite" />
        <v-alert v-if="inviteError" type="error" variant="tonal" data-test="invite-error">{{ inviteError }}</v-alert>
      </template>
      <template v-else>
        <p data-test="invite-why">{{ inviteWhy }} Send this link to <strong>{{ inviteEmail }}</strong> yourself. It works for 7 days, and only with that email address.</p>
        <v-text-field :model-value="inviteLink" readonly label="Invite link" data-test="invite-link" @focus="$event.target.select()">
          <template #append-inner><v-btn icon variant="text" size="small" aria-label="Copy the invite link" @click="copyLink"><v-icon :icon="mdiContentCopy" /></v-btn></template>
        </v-text-field>
      </template>
      <template #actions>
        <template v-if="!inviteLink">
          <v-btn variant="text" @click="inviteOpen = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :loading="inviting" data-test="invite-send" @click="invite">Send invite</v-btn>
        </template>
        <v-btn v-else color="primary" variant="flat" @click="inviteOpen = false">Done</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog :model-value="Boolean(deletingUser)" title="Delete an account" @update:model-value="!$event && (deletingUser = null)">
      <p v-if="deletingUser">Delete the account <strong>{{ deletingUser.username }}</strong>? This can't be undone. The models this account added stay, with no owner, so only admins can change them until an admin gives them a new one with Change owner.</p>
      <template #actions>
        <v-btn variant="text" @click="deletingUser = null">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="busy" data-test="users-delete-confirm" @click="deleteUser">Delete account</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog v-model="roleOpen" :title="editingRole ? `Edit ${editingRole.name}` : 'Add a role'" wide>
      <v-text-field v-model="roleForm.name" label="Name" maxlength="40" placeholder="Printer operator" autocomplete="off" :readonly="Boolean(editingRole && editingRole.builtIn)" :hint="editingRole && editingRole.builtIn ? 'A built-in role keeps its name.' : ''" persistent-hint data-test="role-name" />
      <v-text-field v-model="roleForm.description" label="Description (optional)" maxlength="200" placeholder="What this role is for" autocomplete="off" data-test="role-description" />
      <fieldset v-for="g in groups" :key="g.name" class="us__perms">
        <legend class="us__legend">{{ g.name }}</legend>
        <v-checkbox v-for="p in g.items" :key="p.key" v-model="roleForm.permissions" :value="p.key" hide-details density="compact" :data-test="`role-perm-${p.key}`">
          <template #label><span class="us__perm"><strong>{{ p.label }}</strong><span class="us__hint">{{ p.description }}</span></span></template>
        </v-checkbox>
      </fieldset>
      <v-alert v-if="roleError" type="error" variant="tonal" data-test="role-error">{{ roleError }}</v-alert>
      <template #actions>
        <v-btn v-if="editingRole && editingRole.builtIn" variant="text" data-test="role-reset" @click="resettingRole = editingRole">Put back as it came</v-btn>
        <v-btn variant="text" @click="roleOpen = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="savingRole" data-test="role-save" @click="saveRole">{{ editingRole ? 'Save' : 'Add role' }}</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog :model-value="Boolean(resettingRole)" title="Put a role back as it came" @update:model-value="!$event && (resettingRole = null)">
      <p v-if="resettingRole">Put {{ resettingRole.name }} back as it came? Its description and permissions go back to what LayerLoft started with.</p>
      <template #actions>
        <v-btn variant="text" @click="resettingRole = null">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="busy" data-test="role-reset-confirm" @click="resetRole">Put back</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog :model-value="Boolean(deletingRole)" title="Delete a role" @update:model-value="!$event && (deletingRole = null)">
      <p v-if="deletingRole">Delete the role <strong>{{ deletingRole.name }}</strong>?
        <template v-if="deletingRole.userCount">{{ deletingRole.userCount }} {{ deletingRole.userCount === 1 ? 'account has this role and will become a Viewer' : 'accounts have this role and will become Viewers' }}.</template>
        <template v-else>No account has this role.</template>
        This can't be undone.</p>
      <template #actions>
        <v-btn variant="text" @click="deletingRole = null">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="busy" data-test="roles-delete-confirm" @click="deleteRole">Delete role</v-btn>
      </template>
    </ModelDialog>
  </SettingsSection>
</template>

<style scoped>
.us__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.us__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.us__title {
  font-weight: 600;
  font-size: var(--ll-text-lg);
}
.us__head-btn {
  margin-left: auto;
  min-height: var(--ll-touch-target);
}
.us__guide {
  margin: 0;
  padding-left: var(--ll-space-5);
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.us__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.us__list {
  background: transparent;
  padding: 0;
}
.us__row {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.us__row :deep(.v-list-item-subtitle) {
  overflow-wrap: anywhere;
  white-space: normal;
}
.us__avatar {
  margin-right: var(--ll-space-3);
  font-weight: 700;
}
.us__name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  white-space: normal;
}
.us__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  margin-top: var(--ll-space-2);
}
.us__role {
  max-width: 220px;
  min-width: 160px;
}
.us__fixed {
  font-size: var(--ll-text-sm);
  font-weight: 600;
}
.us__perms {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--ll-radius-md);
  padding: var(--ll-space-2) var(--ll-space-3);
  margin: 0;
}
.us__legend {
  padding: 0 var(--ll-space-1);
  font-weight: 600;
}
.us__perm {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
@media (max-width: 599px) {
  .us__card {
    padding: var(--ll-space-3);
  }
}
</style>
