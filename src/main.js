import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')

// 开发期自检: 访问 /?selftest=1 会自动跑一遍交互链路并把结果写进 DOM
if (import.meta.env.DEV && new URLSearchParams(location.search).has('selftest')) {
  import('./dev/selfcheck.js').then((m) => m.runSelfCheck())
}