// The short message at the bottom of the screen after something is done, like
// "Print logged" (a snackbar). Any page or part can show one with notify().
import { reactive } from 'vue';

export const notice = reactive({ shown: false, text: '', color: 'success' });

export function notify(text, kind = 'success') {
  notice.text = String(text || '');
  notice.color = kind === 'error' ? 'error' : kind === 'info' ? 'info' : 'success';
  notice.shown = true;
}
