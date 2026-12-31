// Unsaved changes on a Settings part (User Interface, System, Security), as today's
// Settings: leaving the part, or the page, with changes not saved asks first.
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { onBeforeRouteLeave, useRouter } from 'vue-router';

/**
 * `dirty` is a function that says whether there are unsaved changes. Returns what the
 * page's Leave dialog (components/settings/LeaveDialog.vue) needs.
 */
export function useUnsaved(dirty) {
  const router = useRouter();
  const asking = ref(false);
  let pending = null;
  let leaving = false;

  onBeforeRouteLeave(to => {
    if (leaving || !dirty()) return true;
    pending = to.fullPath;
    asking.value = true;
    return false;
  });

  const beforeUnload = event => {
    if (!dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  onMounted(() => window.addEventListener('beforeunload', beforeUnload));
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));

  function stay() {
    asking.value = false;
    pending = null;
  }
  function leave() {
    asking.value = false;
    leaving = true;
    if (pending) router.push(pending);
    pending = null;
  }
  return { asking, stay, leave };
}
