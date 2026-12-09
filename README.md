# FastFlower · 程序化精细花朵生成器

Vue 3 + Three.js 的程序化花朵生成器。花瓣不是贴图卡片，而是逐片生成的**参数化曲面**：轮廓曲线、截面曲率、纵向弓弯、边缘反卷、双层正弦褶皱、沿长轴扭转、尖端缺口全部由数学公式驱动，改一个滑杆整朵花立刻重算。

参考了同级目录 `fast-tree` 的工程结构（Vite + Vue + `src/core` 计算层 + `src/components/panels` 面板层 + 响应式 store），但花朵部分完全重写：fast-tree 的花是十字交叉贴图面片，这里换成了真正的曲面网格。

## 快速开始

```bash
npm install
npm run dev        # http://127.0.0.1:5183/
npm run build      # 产物在 dist/
npm run selftest   # Node 端几何自检: 10 预设 × 4 画质, 断言 UV/法线/索引/预算
```

浏览器内自检（会真的点一遍预设、线框、取景、JSON 往返）：

```
http://127.0.0.1:5183/?selftest=1       # 快速版
http://127.0.0.1:5183/?selftest=full    # 额外跑 GLB 导出与 PNG 截图
```

结果写在页面顶部的 `<pre id="selftest-out">` 里，`document.title` 会变成 `SELFTEST:PASS/FAIL`。

不想手动开服务器时，用一键脚本（内含启动 Vite → headless Chrome 跑自检 → 打印结果 → 关闭 Vite）：

```bash
pwsh -File scripts/selfcheck.ps1          # 快速版
pwsh -File scripts/selfcheck.ps1 -Full    # 额外验证 GLB/PNG 导出
```

批量截图（逐个预设渲染花头特写，产物在 `.shots/`）：

```bash
pwsh -File scripts/shoot.ps1 -Tag v1 -Elev 24 -Azim 18 -Presets rose,peony,lotus
node scripts/perf-probe.mjs        # 纯几何性能探针 (不依赖浏览器)
node scripts/_raster.mjs rose      # CPU 光栅验证（无 GUI 环境下看造型）
```

## 十个预设

| 预设 | 特征 | 花瓣数(standard) |
| --- | --- | --- |
| 玫瑰 rose | 7 层螺旋、内卷花心、边缘外翻 | 54 |
| 牡丹 peony | 宽瓣重褶、富丽层叠 | 54 |
| 樱花 cherry | 五瓣缺口、细长花蕊 | 8（含萼片） |
| 百合 lily | 六瓣尖头、长雄蕊 | 9 |
| 郁金香 tulip | 深杯闭合、圆润厚重 | 9 |
| 向日葵 sunflower | 放射舌瓣、致密花盘 | 47 |
| 菊花 chrysanthemum | 细长舌瓣、七层放射 | 105 |
| 荷花 lotus | 宽瓣尖头、莲蓬花心 | 31 |
| 山茶 camellia | 厚实圆瓣、规整排列 | 39 |
| 大丽花 dahlia | 尖瓣螺旋、饱满放射 | 77 |

## 建模思路（要点）

单片花瓣在局部坐标里是 `(u, v)` 参数曲面，`v` 沿长度、`u` 横跨瓣宽、`y` 是瓣面法向：

1. **轮廓** `w(v)`：基部窄爪 → 最宽处 → 收口。`tipShape` 决定收口方式（`round` 超椭圆圆钝端 / `point` 幂函数收尖 / `notch` 裂瓣 / `spatula` 匙形）。
2. **横向截面**：`cup·|u|^1.7` 边缘上翘成杯、`keel·(1-|u|)^3` 压出中肋、`plump·(1-u²)·sin(πv)` 中段鼓胀。
3. **纵向**：`arch·sin(πv)` 弓弯 + `droop·v²` 尖端下垂 + `reflex·|u|^2.2·v` 边缘反卷。
4. **褶皱**：两组不同频率的正弦叠加，同时推动 `y`、`z`、`x`，边缘才有"多余面料"而不是平板。
5. **扭转**：绕长轴旋转截面，制造花瓣自然卷曲（过大会把反卷的边缘摊成扇面，见下文避坑）。
6. **不对称 + 缺口**：左右宽度不等、尖端按高斯凹陷切出裂瓣。
7. 每片花瓣独立生成后 `mergeGeometries` 合并成**单个 mesh**，最终 `computeVertexNormals()` 在完整曲面上重算法线，一个花头 = 1 次 draw call。

更完整的推导、参数含义与调参经验见 [`docs/花瓣曲面建模-技术文档.md`](docs/花瓣曲面建模-技术文档.md)。

## 界面

- **左侧栏**：花型预设 / 花型结构 / 花瓣形态 / 花心与花茎 / 材质与配色 / 画质 / 导出，全部中文，滑杆改动 70ms 防抖后重建。
- **顶栏**：seed 输入、随机花、重建、取景（花头/整枝）、线框、GLB 导出。
- **快捷键**：`W` 线框、`F` 取景、`R` 重建、`S` 换种子。
- **画质档**：草稿 / 标准 / 高 / 极致，自适应细分会在花瓣过多时自动降段数，把顶点压在 30 万内。

## 调试入口

| 参数 | 作用 |
| --- | --- |
| `?fresh=1` | 忽略 localStorage，回到默认玫瑰 |
| `?preset=lily` | 指定启动预设 |
| `?set=flower.layers:5,petal.cup:1.2` | 任意参数覆盖（调试/分享链接） |
| `?frame=head&elev=30&azim=18` | 首帧直接切花头特写并指定机位 |
| `?veins=0` | 关闭脉纹 |
| `?debug=basic\|lambert` | 换成内置材质看几何 |
| `?term=1..7` | 单独输出某一光照项（wrap/fill/back/fres/sheen/spec/albedo） |
| `?aa=0`、`?shadow=0` | 关抗锯齿 / 关阴影 |

## 目录

```
src/
  core/
    petal.js          参数曲面（花瓣 / 叶片）
    flowerBuilder.js  花头分层组装、花心、花茎、叶、花苞
    materials.js      花瓣/叶片 ShaderMaterial（透光、绒光、脉纹、花喉 AO）
    sceneManager.js   渲染器、相机、灯光、地面、导出、取景
    params.js         默认参数、画质档、细分解析
    presets.js        十个预设
    geometryUtils.js  变径管、顶点色、几何统计
    rng.js, color.js  确定性随机、颜色工具
  components/         顶栏、侧栏面板、视口
  store/flowerStore.js  全局状态与动作
  dev/selfcheck.js   浏览器内自检
scripts/              selftest / selfcheck / shoot / perf-probe / CPU 光栅验证
```

## 已知限制

- 花瓣是**零厚度双面片**，贴近看边缘会显得薄；真实厚度需要双层壳或壳面偏移。
- 花瓣之间会出现穿插（尤其层数多、倾角接近时），目前靠"内层收窄 + 同层错位"缓解，没有做碰撞/避让。
- 没有花瓣自阴影（自定义 shader 未接入 shadowmap），层次感来自逐层环境遮蔽与花喉 AO。
- GLB 导出会把自定义材质降级为 `MeshStandardMaterial`（顶点色保留），导出的观感与页面不同。