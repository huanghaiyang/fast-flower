import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')

// 调试句柄: 用 CDP/控制台直接驱动参数与重建, 方便做"拖动滑杆是否被节流"这类量化验证
if (import.meta.env.DEV) {
  import('./store/flowerStore.js').then((m) => {
    if (typeof window !== 'undefined') window.__ff = window.__ff || m
  })
}

// 开发期自检: 访问 /?selftest=1 会自动跑一遍交互链路并把结果写进 DOM
if (import.meta.env.DEV && new URLSearchParams(location.search).has('selftest')) {
  import('./dev/selfcheck.js').then((m) => m.runSelfCheck())
}