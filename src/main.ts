import { createApp, defineAsyncComponent, shallowRef } from 'vue';
import { windowVisibility } from './editor/windowVisibility';
import 'lattice-ui/style.css';
import './editor/settings';
import App from './App.vue';
import './style.css';

const app = createApp(location.hash === '#player'
  ? defineAsyncComponent(() => import('./editor/PlayerPreview.vue')) : App);
// LDialog supplies both a native title and an accessible label for its close button.
app.directive('no-tooltips', (element: HTMLElement) => {
  element.querySelectorAll('[aria-label][title]').forEach(button => button.removeAttribute('title'));
});
const visible = shallowRef<boolean>();
const offVisibility = window.desktop?.onWindowVisibility(value => { visible.value = value; });
app.provide(windowVisibility, visible);
if (offVisibility) app.onUnmount(offVisibility);
app.mount('#app');
