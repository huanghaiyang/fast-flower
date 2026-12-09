/**
 * 浏览器内自检 (开发期专用)
 * ------------------------------------------------------------
 * 打开 ?selftest=1 时自动跑一遍交互链路, 结果写进 <pre id="selftest-out">
 * 并把 document.title 改成 SELFTEST:PASS / SELFTEST:FAIL,
 * 这样用 `chrome --headless --dump-dom` 就能拿到结果, 不需要 CDP。
 *
 * 覆盖: 就绪 → 预设切换 → 参数改写 → 线框 → 取景 → JSON 往返 → GLB 导出 → 截图
 */
import * as store from '../store/flowerStore.js'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export async function runSelfCheck() {
  const lines = []
  let failed = 0
  const log = (ok, msg) => {
    if (!ok) failed++
    lines.push(`${ok ? 'PASS' : 'FAIL'} ${msg}`)
  }

  try {
    // 1. 等首帧
    for (let i = 0; i < 120 && !store.state.ready; i++) await wait(100)
    log(store.state.ready, '渲染器与首帧就绪')

    // 2. 逐个预设
    for (const p of store.presetList) {
      store.applyPreset(p.id)
      store.rebuildNow('none')
      await wait(140)
      const s = store.state.stats
      log(
        s.petals > 0 && s.verts > 500 && s.tris > 500,
        `预设 ${p.id} (${p.name}): ${s.petals}瓣 ${s.verts}顶点 ${s.tris}三角面 ${s.buildMs.toFixed(0)}ms`,
      )
    }

    // 3. 参数改写触发重建
    store.applyPreset('rose')
    store.state.params.flower.layers = 5
    store.rebuildNow('none')
    await wait(160)
    log(store.state.stats.petals > 0, `改层数参数后重建 (${store.state.stats.petals}瓣)`)

    // 4. 线框
    store.setWireframe('faces')
    await wait(120)
    store.setWireframe('off')
    log(true, '线框开关')

    // 5. 取景
    store.frame('head')
    await wait(500)
    store.frame('all')
    await wait(500)
    log(true, '取景切换 (花头/整枝)')

    // 6. JSON 往返
    const before = JSON.stringify(store.state.params)
    const json = store.exportJSON()
    store.importJSON(json)
    await wait(200)
    const after = JSON.stringify(store.state.params)
    log(before === after && json.length > 200, `JSON 导出/导入一致 (${json.length} 字节)`)

    // 7/8. 导出类操作 (会触发浏览器下载, headless 下容易挂起 → 只在 ?selftest=full 时跑)
    const full = new URLSearchParams(location.search).get('selftest') === 'full'
    if (full) {
      const withTimeout = (p, ms, label) =>
        Promise.race([
          p,
          new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' 超时')), ms)),
        ])
      let glbOk = false
      let glbSize = 0
      try {
        const blob = await withTimeout(store.sceneApi.exportGLB?.('selftest'), 8000, 'GLB')
        glbSize = blob?.size ?? 0
        glbOk = glbSize > 10000
      } catch (e) {
        lines.push('WARN GLB 导出: ' + e.message)
      }
      log(glbOk, `GLB 导出 (${(glbSize / 1024).toFixed(0)} KB)`)

      let pngOk = false
      let pngLen = 0
      try {
        const blob = await withTimeout(store.sceneApi.screenshot?.('selftest'), 8000, '截图')
        pngLen = blob?.size ?? 0
        pngOk = pngLen > 5000
      } catch (e) {
        lines.push('WARN 截图: ' + e.message)
      }
      log(pngOk, `PNG 截图 (${(pngLen / 1024).toFixed(0)} KB)`)
    } else {
      lines.push('SKIP GLB/PNG 导出 (用 ?selftest=full 开启)')
    }

    // 9. 随机花
    store.randomFlower()
    await wait(200)
    log(store.state.stats.petals > 0, `随机花 (${store.state.params.preset || '?'} ${store.state.stats.petals}瓣)`)
  } catch (e) {
    failed++
    lines.push('FAIL 自检异常: ' + (e?.stack || e))
  }

  const summary = `${failed === 0 ? 'SELFTEST:PASS' : 'SELFTEST:FAIL'} (${lines.filter((l) => l.startsWith('PASS')).length}/${lines.length})`
  document.title = summary
  const pre = document.createElement('pre')
  pre.id = 'selftest-out'
  pre.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;background:#000;color:#0f0;font:12px monospace;padding:8px;max-height:100vh;overflow:auto'
  pre.textContent = [summary, ...lines].join('\n')
  document.body.appendChild(pre)
}