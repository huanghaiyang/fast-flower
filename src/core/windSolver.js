/**
 * 环境风求解器
 * ------------------------------------------------------------
 * 上一版是"把时间塞进几个 sin()"—— 那是动画, 不是求解器:
 *   1. 风一变, 花立刻在目标位置上, 没有加速、没有惯性;
 *   2. 风一停, sin 照样按自己的周期摆, 因为它是时钟驱动的, 不是力驱动的;
 *   3. 阵风只能做"匀速摆动", 做不出"被吹弯 → 过冲 → 弹回 → 衰减停住"。
 *
 * 这里换成真正的二阶系统: 每个自由度都是 弹簧-阻尼-质量 三个量,
 * 用户给的是"力", 解出来的是"位移", 所以惯性、过冲、余震全都是解出来的, 不是调的。
 *
 *   茎干  bend     受风力驱动, ω≈0.75Hz, 阻尼比可调 → 整株像芦苇一样被压弯又弹回;
 *   果冻  jelly    由茎干加速度驱动 (惯性耦合), ω≈3.2Hz → 花头比茎干慢半拍, 才有"肉";
 *   布料  cloth    相位由风速积分, 风停即停, 不是定时器;
 *   风速  speed    一阶低通, 模拟空气把阵风"推"过来的滞后。
 *
 * 固定子步 (1/120s) 积分: 半隐式欧拉。不固定子步的话, 帧率一变刚度就变,
 * 120Hz 屏和 60Hz 屏上会看到两种不同的花。
 */
const H = 1 / 120
const TAU = Math.PI * 2

export class WindSolver {
  constructor(seed = 1.7) {
    this.phase = seed
    this.time = 0
    // 茎干顶端弯曲位移 (世界单位, xz 平面)
    this.bendX = 0
    this.bendZ = 0
    this.bendVX = 0
    this.bendVZ = 0
    // 果冻: 保体积挤压的标量, 负 = 压扁, 正 = 拉长
    this.jelly = 0
    this.jellyVel = 0
    // 平滑风速 (0 起) 与布料累积相位
    this.speed = 0
    this.cloth = 0
  }

  reset() {
    this.time = 0
    this.bendX = this.bendZ = this.bendVX = this.bendVZ = 0
    this.jelly = this.jellyVel = 0
    this.speed = 0
    this.cloth = 0
  }

  /**
   * @param {number} dt 帧间隔 (秒)
   * @param {object} w  params.wind
   */
  step(dt, w = {}) {
    let remain = Math.min(Math.max(dt, 0), 0.1)
    while (remain > 1e-6) {
      const h = Math.min(H, remain)
      this._integrate(h, w)
      remain -= h
    }
    return this
  }

  _integrate(h, w) {
    this.time += h
    const t = this.time
    const strength = w.strength ?? 0.6

    // ---- 1. 目标风速: 两个不可通约频率 + 一次湍流调制 ----
    const gustAmt = w.gust ?? 0.85
    const gust = 0.55 + 0.30 * Math.sin(t * 0.63 + this.phase) + 0.15 * Math.sin(t * 1.77 + this.phase * 1.7)
    const turb = 0.10 * Math.sin(t * 2.9 + 0.7) * Math.sin(t * 4.3 + 2.1) * gustAmt
    const target = Math.max(0, (gust + turb) * gustAmt + (1 - gustAmt) * 0.6) * strength

    // ---- 2. 空气滞后: 一阶低通, 风不会"瞬间到位" ----
    this.speed += (target - this.speed) * (1 - Math.exp(-8 * h))

    // ---- 3. 茎干: 二阶弹簧-阻尼, 驱动力 = 风 ----
    const stiff = Math.max(0.15, w.stiffness ?? 1)
    const w0 = TAU * 0.75 * Math.sqrt(stiff)   // 固有角频率
    const zeta = Math.max(0.02, w.damping ?? 0.35) // 阻尼比
    const c = 2 * zeta * w0
    // 稳态弯曲量 ≈ 0.18 * soft * speed: gain 取 k * 目标位移, 这样改刚度只改"多快到位", 不改"弯多少"
    const gain = w0 * w0 * 0.18 * (w.soft ?? 1)
    const dirL = Math.hypot(w.dirXv ?? 0, w.dirZv ?? 1) || 1
    const dx = (w.dirXv ?? 0) / dirL
    const dz = (w.dirZv ?? 1) / dirL
    const fx = dx * this.speed * gain
    const fz = dz * this.speed * gain

    const ax = fx - w0 * w0 * this.bendX - c * this.bendVX
    const az = fz - w0 * w0 * this.bendZ - c * this.bendVZ
    this.bendVX += ax * h
    this.bendVZ += az * h
    this.bendX += this.bendVX * h
    this.bendZ += this.bendVZ * h

    // ---- 4. 果冻: 由茎干加速度驱动 (惯性耦合), 不是自己按周期抖 ----
    // 单位换算: 应变 = 惯性力/弹性刚度。这里把"茎干加速度"标定成无量纲应变,
    // 1.0 ≈ 着色器里 5% 的挤压量 —— 少了这个标定, 解出来的 jelly 只有 0.001,
    // 画面上完全看不出来 (第一版就栽在这里)。
    const accel = ax * dx + az * dz
    const JELLY_GAIN = 220
    const wj = TAU * 3.2 * Math.sqrt(stiff * 0.8)
    const cj = 2 * (zeta * 0.5 + 0.06) * wj
    const jDrive = accel * JELLY_GAIN * (w.inertia ?? 1)
    const jAcc = -jDrive - wj * wj * this.jelly - cj * this.jellyVel
    this.jellyVel += jAcc * h
    this.jelly += this.jellyVel * h
    // 数值兜底: 极端参数下不许炸开
    if (this.jelly > 1.5) { this.jelly = 1.5; this.jellyVel = 0 }
    if (this.jelly < -1.5) { this.jelly = -1.5; this.jellyVel = 0 }

    // ---- 5. 布料: 相位按风速积分, 风停布料就停 ----
    this.cloth += h * (2.2 + 5.5 * this.speed)
  }
}
