import { createApp } from 'vue';
import 'jointjs/dist/joint.css';

import App from '@/App.vue';
import RappidPlugin from '@/plugins/rappid';
import router from './router';

const app = createApp(App);

app.use(RappidPlugin);

app.mount('#app');
