<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

type Phase = 'idle' | 'cas' | 'compare' | 'write' | 'spin' | 'success' | 'fail'
type Edge = 'casDown' | 'yes' | 'no' | 'loop' | 'writeEnd' | 'spinEnd'

const MIN_VALUE = 0
const MAX_VALUE = 9
const MAX_SPINS = 3
const STEP_MS = 2100

// 共享内存的当前值、线程手上的期望值 A 与新值 B
const initialMem = ref(5)
const mem = ref(5)
const expected = ref(5)
const nextVal = ref(6)

const phase = ref<Phase>('idle')
const failures = ref(0)
const readValue = ref<number | null>(null)
const matched = ref<boolean | null>(null)
const playing = ref(false)

const isDone = computed(() => phase.value === 'success' || phase.value === 'fail')
const threadEditable = computed(() => phase.value === 'idle' || isDone.value)
const written = computed(() => phase.value === 'write' || phase.value === 'success')

let timer: ReturnType<typeof setInterval> | undefined
function clearTimer() {
  if (timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
}

function pause() {
  playing.value = false
  clearTimer()
}

function step() {
  switch (phase.value) {
    case 'idle':
      failures.value = 0
      readValue.value = null
      matched.value = null
      phase.value = 'cas'
      break
    case 'cas':
      // CAS 在一条指令里读内存并比较，这里把读数固定下来供后续展示
      readValue.value = mem.value
      matched.value = mem.value === expected.value
      phase.value = 'compare'
      break
    case 'compare':
      if (matched.value) {
        phase.value = 'write'
      } else {
        failures.value += 1
        phase.value = 'spin'
      }
      break
    case 'write':
      mem.value = nextVal.value
      phase.value = 'success'
      break
    case 'spin':
      if (failures.value < MAX_SPINS) {
        phase.value = 'cas'
      } else {
        phase.value = 'fail'
      }
      break
    default:
      break
  }
}

function play() {
  if (isDone.value) resetRun()
  playing.value = true
  clearTimer()
  step()
  if (isDone.value) {
    pause()
    return
  }
  timer = setInterval(() => {
    step()
    if (isDone.value) pause()
  }, STEP_MS)
}

function toggle() {
  playing.value ? pause() : play()
}

function next() {
  pause()
  if (!isDone.value) step()
}

// 只把流程倒回起点，保留内存当前值
function rewind() {
  pause()
  phase.value = 'idle'
  failures.value = 0
  readValue.value = null
  matched.value = null
}

function resetRun() {
  rewind()
  mem.value = initialMem.value
}
onBeforeUnmount(clearTimer)

function clamp(value: number) {
  return Math.min(MAX_VALUE, Math.max(MIN_VALUE, value))
}

function bumpMem(delta: number) {
  rewind()
  mem.value = clamp(mem.value + delta)
  initialMem.value = mem.value
}

function bumpThread(field: 'expected' | 'next', delta: number) {
  if (!threadEditable.value) return
  if (isDone.value) {
    // 一次 CAS 结束后从当前内存值接着演示，重置也回到这里
    rewind()
    initialMem.value = mem.value
  }
  const target = field === 'expected' ? expected : nextVal
  target.value = clamp(target.value + delta)
}

const activeEdge = computed<Edge | null>(() => {
  switch (phase.value) {
    case 'compare':
      return 'casDown'
    case 'write':
      return 'yes'
    case 'spin':
      return 'no'
    case 'success':
      return 'writeEnd'
    case 'fail':
      return 'spinEnd'
    case 'cas':
      return failures.value > 0 ? 'loop' : null
    default:
      return null
  }
})

const compareText = computed(() =>
  readValue.value === null ? '尚未读取 V' : `${readValue.value} == ${expected.value}`,
)
const endText = computed(() => {
  if (phase.value === 'success') return 'CAS 成功，返回旧值'
  if (phase.value === 'fail') return '放弃，什么都没写'
  return ''
})

const nextLabel = computed(() => {
  if (phase.value === 'spin') {
    return failures.value < MAX_SPINS ? '↻ 再试一次' : '→ 结束'
  }
  if (phase.value === 'idle') return '▶ 执行一步'
  return '下一步 ›'
})

const playLabel = computed(() => {
  if (playing.value) return '⏸ 暂停'
  if (isDone.value) return '↻ 重新播放'
  return '▶ 自动播放'
})

const narration = computed(() => {
  const a = expected.value
  const b = nextVal.value
  switch (phase.value) {
    case 'idle':
      return {
        title: '就绪：先看参数',
        desc: `CAS(V, A, B) 的规则是：如果内存 V 当前等于 A，就把 V 改成 B；否则什么都不做。此刻 V = ${mem.value}，A = ${a}，B = ${b}。点「执行一步」，看它在这组参数下会走哪条分支。`,
      }
    case 'cas':
      return failures.value > 0
        ? {
            title: `第 ${failures.value} 次自旋：重新发起 CAS`,
            desc: `线程回到起点，再次带着期望值 A = ${a} 和新值 B = ${b} 发起 CAS。真实 CPU 上，这就是循环里再执行一次带 lock 前缀的 cmpxchg。`,
          }
        : {
            title: '执行 CAS(V, A, B)',
            desc: `线程把期望值 A = ${a} 放进寄存器，带着新值 B = ${b} 来到 CAS 指令前。真实的 CAS 是一条硬件指令，下面把它拆成可以观察的几步。`,
          }
    case 'compare':
      return matched.value
        ? {
            title: 'V == A：比较命中',
            desc: `读到内存 V = ${readValue.value}，恰好等于期望值 A = ${a}，走 Y 分支——准备把 B 写回去。`,
          }
        : {
            title: 'V ≠ A：比较失败',
            desc: `读到内存 V = ${readValue.value}，与期望值 A = ${a} 对不上，说明值已经被其他线程改过。CAS 不写回，走 N 分支。`,
          }
    case 'write':
      return {
        title: '写回：V = B',
        desc: `比较成立，把 B = ${b} 写进内存，并返回交换前的旧值 ${readValue.value}。读取、比较、写回在硬件里不可分割，中间没有线程能插队。`,
      }
    case 'success':
      return {
        title: 'CAS 成功，END',
        desc: '操作完成。CAS 返回的是「交换前」的旧值——这正是 getAndIncrement() 返回自增前值、incrementAndGet() 返回自增后值的原因。',
      }
    case 'spin':
      return failures.value < MAX_SPINS
        ? {
            title: `轮询：第 ${failures.value} 次失败后要不要再试？`,
            desc: `CAS 失败不会阻塞线程，它可以立刻重试（Y）。还剩 ${MAX_SPINS - failures.value} 次机会。如果别的线程一直不把值改回 A，自旋就是纯粹的空转，白白烧 CPU——这就是「循环时间长开销大」。`,
          }
        : {
            title: `轮询：连续失败 ${failures.value} 次`,
            desc: '重试次数已经用尽，这一次选择放弃（N）。真实实现里 AtomicInteger 通常无限自旋直到成功，而锁、线程池等场景往往有重试上限或干脆 park。',
          }
    case 'fail':
      return {
        title: '放弃自旋，END',
        desc: `内存始终是 ${mem.value}，与 A = ${a} 对不上，CAS 什么也没写。试试把「共享内存 V」调回 ${a} 再点「重新播放」——你会看到自旋在某一刻突然成功。`,
      }
  }
})
</script>

<template>
  <div class="cas-flow">
    <div class="cas-params">
      <div class="param param-mem">
        <span class="param-name">共享内存 V</span>
        <button class="step-btn" type="button" aria-label="共享内存减一" @click="bumpMem(-1)">−</button>
        <b>{{ mem }}</b>
        <button class="step-btn" type="button" aria-label="共享内存加一" @click="bumpMem(1)">+</button>
      </div>
      <div class="param">
        <span class="param-name">期望值 A</span>
        <button class="step-btn" type="button" aria-label="期望值减一" :disabled="!threadEditable" @click="bumpThread('expected', -1)">−</button>
        <b>{{ expected }}</b>
        <button class="step-btn" type="button" aria-label="期望值加一" :disabled="!threadEditable" @click="bumpThread('expected', 1)">+</button>
      </div>
      <div class="param">
        <span class="param-name">新值 B</span>
        <button class="step-btn" type="button" aria-label="新值减一" :disabled="!threadEditable" @click="bumpThread('next', -1)">−</button>
        <b>{{ nextVal }}</b>
        <button class="step-btn" type="button" aria-label="新值加一" :disabled="!threadEditable" @click="bumpThread('next', 1)">+</button>
      </div>
      <div class="param param-count">
        <span class="param-name">自旋</span>
        <b>{{ failures }} / {{ MAX_SPINS }}</b>
      </div>
    </div>

    <div class="cas-svg-wrap">
      <svg viewBox="0 0 640 450" role="img" aria-label="CAS 执行流程图：比较并交换、失败后自旋重试或结束">
        <!-- 连线：CAS → 比较 -->
        <g class="edge" :class="{ active: activeEdge === 'casDown' }">
          <line class="line" x1="135" y1="76" x2="135" y2="104" />
          <polygon class="tip" points="130,104 140,104 135,113" />
        </g>

        <!-- 连线：比较 → 写回（Y） -->
        <g class="edge" :class="{ active: activeEdge === 'yes' }">
          <line class="line" x1="230" y1="160" x2="320" y2="160" />
          <polygon class="tip" points="320,155 320,165 329,160" />
          <text class="edge-label" x="276" y="150" text-anchor="middle">Y</text>
        </g>

        <!-- 连线：比较 → 轮询（N） -->
        <g class="edge" :class="{ active: activeEdge === 'no' }">
          <line class="line" x1="135" y1="208" x2="135" y2="252" />
          <polygon class="tip" points="130,252 140,252 135,261" />
          <text class="edge-label" x="148" y="234" text-anchor="start">N</text>
        </g>

        <!-- 连线：轮询 → 重新 CAS（Y，左侧回环） -->
        <g class="edge" :class="{ active: activeEdge === 'loop' }">
          <path class="line" d="M 40 310 H 14 V 47 H 31" fill="none" />
          <polygon class="tip" points="31,42 31,52 40,47" />
          <text class="edge-label" transform="translate(30 180) rotate(-90)" text-anchor="middle">Y · 重试</text>
        </g>

        <!-- 连线：轮询 → END（N） -->
        <g class="edge" :class="{ active: activeEdge === 'spinEnd' }">
          <line class="line" x1="135" y1="358" x2="135" y2="380" />
          <polygon class="tip" points="130,380 140,380 135,389" />
          <text class="edge-label" x="148" y="378" text-anchor="start">N</text>
        </g>

        <!-- 连线：写回 → END -->
        <g class="edge" :class="{ active: activeEdge === 'writeEnd' }">
          <path class="line" d="M 405 192 V 412 H 240" fill="none" />
          <polygon class="tip" points="240,407 240,417 231,412" />
        </g>

        <!-- CAS 入口 -->
        <g class="node" :class="{ active: phase === 'cas' }">
          <rect class="frame" x="40" y="18" width="190" height="58" rx="12" />
          <text class="n-title" x="135" y="41" text-anchor="middle">CAS(V, A, B)</text>
          <text class="n-sub" x="135" y="61" text-anchor="middle">A = {{ expected }}，B = {{ nextVal }}</text>
        </g>

        <!-- 比较 V == A -->
        <g class="node" :class="{ active: phase === 'compare' }">
          <polygon class="frame" points="135,112 230,160 135,208 40,160" />
          <text class="n-title" x="135" y="154" text-anchor="middle">V == A ?</text>
          <text class="n-sub" x="135" y="176" text-anchor="middle">{{ compareText }}</text>
        </g>

        <!-- 写回 V = B -->
        <g class="node" :class="{ active: phase === 'write' }">
          <rect class="frame" x="330" y="128" width="150" height="64" rx="12" />
          <text class="n-title" x="405" y="154" text-anchor="middle">V = B</text>
          <text class="n-sub" x="405" y="174" text-anchor="middle">
            {{ written ? `V = ${nextVal}` : `目标 ${nextVal}` }}
          </text>
        </g>

        <!-- 轮询 -->
        <g class="node" :class="{ active: phase === 'spin' }">
          <polygon class="frame" points="135,262 230,310 135,358 40,310" />
          <text class="n-title" x="135" y="304" text-anchor="middle">继续重试？</text>
          <text class="n-sub" x="135" y="326" text-anchor="middle">已失败 {{ failures }} 次</text>
        </g>

        <!-- 结束 -->
        <g
          class="node end"
          :class="{ active: phase === 'success' || phase === 'fail', fail: phase === 'fail' }"
        >
          <rect class="frame" x="40" y="388" width="190" height="48" rx="12" />
          <text class="n-title" x="135" y="409" text-anchor="middle">END</text>
          <text class="n-sub" x="135" y="425" text-anchor="middle">{{ endText }}</text>
        </g>
      </svg>
      <p class="cas-scroll-hint">← 左右滑动查看完整流程图 →</p>
    </div>

    <div class="cas-controls">
      <button class="btn" type="button" :disabled="isDone" @click="next">{{ nextLabel }}</button>
      <button class="btn btn-play" type="button" @click="toggle">{{ playLabel }}</button>
      <button class="btn" type="button" aria-label="重置" @click="resetRun">↺ 重置</button>
      <span class="cas-hint">改「共享内存 V」可模拟其他线程的写入</span>
    </div>

    <div class="cas-desc" aria-live="polite">
      <b>{{ narration.title }}</b>
      <p>{{ narration.desc }}</p>
    </div>
  </div>
</template>

<style scoped>
.cas-flow {
  --cas-ok: #059669;
  --cas-ok-soft: #ecfdf5;
  --cas-warn: #d97706;
  --cas-warn-soft: #fffbeb;
  --cas-scale: 0.8;
  zoom: var(--cas-scale);
  /* 宽度跟着缩放走，保证缩放后仍居中、不撑满整栏 */
  width: calc(100% * var(--cas-scale));
  /* zoom 缩放会把布局尺寸一起缩掉，这样缩放前后视觉宽度比例一致 */
  margin: 20px auto;
  padding: 16px 16px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg);
}

.dark .cas-flow {
  --cas-ok: #34d399;
  --cas-ok-soft: #052e26;
  --cas-warn: #fbbf24;
  --cas-warn-soft: #3b2a0f;
}

.cas-params {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.param {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  background: var(--vp-c-bg-soft);
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}

.param-mem {
  border-color: var(--vp-c-brand-1);
  background: var(--book-brand-soft);
}

.param-name {
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.param b {
  min-width: 2ch;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  text-align: center;
  color: var(--vp-c-text-1);
}

.param-mem b {
  color: var(--vp-c-brand-1);
}

.param-count {
  font-variant-numeric: tabular-nums;
}

.step-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 50%;
  background: var(--vp-c-bg);
  font-size: 12px;
  line-height: 1;
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: border-color 0.25s, color 0.25s;
}

.step-btn:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.step-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.cas-svg-wrap {
  overflow-x: auto;
}

.cas-svg-wrap svg {
  display: block;
  width: 100%;
  min-width: 540px;
  height: auto;
}

.cas-scroll-hint {
  display: none;
  margin: 6px 0 0;
  font-size: 12px;
  text-align: center;
  color: var(--vp-c-text-3);
}

.edge .line {
  fill: none;
  stroke: var(--vp-c-divider);
  stroke-width: 1.6;
  transition: stroke 0.3s;
}

.edge .tip {
  fill: var(--vp-c-divider);
  transition: fill 0.3s;
}

.edge .edge-label {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 700;
  fill: var(--vp-c-text-3);
  transition: fill 0.3s;
}

.edge.active .line {
  stroke: var(--vp-c-brand-1);
  stroke-dasharray: 7 5;
  animation: cas-dash 0.65s linear infinite;
}

.edge.active .tip,
.edge.active .edge-label {
  fill: var(--vp-c-brand-1);
}

@keyframes cas-dash {
  to {
    stroke-dashoffset: -12;
  }
}

.node .frame {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-divider);
  stroke-width: 1.5;
  transition: fill 0.35s, stroke 0.35s, stroke-width 0.35s;
}

.node .n-title {
  font-family: var(--vp-font-family-mono);
  font-size: 15px;
  font-weight: 600;
  fill: var(--vp-c-text-1);
  transition: fill 0.35s;
}

.node .n-sub {
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  fill: var(--vp-c-text-3);
  transition: fill 0.35s;
}

.node.active .frame {
  fill: var(--vp-c-brand-soft);
  stroke: var(--vp-c-brand-1);
  stroke-width: 2.2;
}

.node.active .n-title {
  fill: var(--vp-c-brand-1);
}

.node.active .n-sub {
  fill: var(--vp-c-text-2);
}

.node.end .frame {
  transition: fill 0.35s, stroke 0.35s, stroke-width 0.35s;
}

.node.end.active .frame {
  fill: var(--cas-ok-soft);
  stroke: var(--cas-ok);
}

.node.end.active .n-title,
.node.end.active .n-sub {
  fill: var(--cas-ok);
}

.node.end.fail.active .frame {
  fill: var(--cas-warn-soft);
  stroke: var(--cas-warn);
}

.node.end.fail.active .n-title,
.node.end.fail.active .n-sub {
  fill: var(--cas-warn);
}

.cas-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.btn {
  padding: 4px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 13px;
  color: var(--vp-c-text-1);
  cursor: pointer;
  transition: border-color 0.3s, color 0.3s;
}

.btn:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-play {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white);
}

.btn-play:hover:not(:disabled) {
  color: var(--vp-c-white);
  opacity: 0.9;
}

.cas-hint {
  margin-left: auto;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.cas-desc {
  margin-top: 12px;
  padding: 10px 14px;
  border-left: 3px solid var(--vp-c-brand-1);
  border-radius: 0 8px 8px 0;
  background: var(--vp-c-bg-soft);
}

.cas-desc b {
  font-size: 13.5px;
  color: var(--vp-c-brand-1);
}

.cas-desc p {
  margin: 4px 0 0;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--vp-c-text-1);
}

/* 窄屏下缩到一半会小到看不清，恢复原始尺寸 */
@media (max-width: 960px) {
  .cas-flow {
    zoom: 1;
    width: 100%;
  }
}

@media (max-width: 640px) {
  .cas-hint {
    margin-left: 0;
  }
  .cas-scroll-hint {
    display: block;
  }
}

@media (prefers-reduced-motion: reduce) {
  .edge .line,
  .edge.active .line,
  .node .frame,
  .node .n-title,
  .node .n-sub,
  .step-btn,
  .btn {
    transition: none;
    animation: none;
  }
}
</style>
