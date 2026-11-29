<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vitepress'

const STORAGE_KEY = 'book-outline-width'
const MIN_WIDTH = 220
const MAX_WIDTH = 640
const DESKTOP_WIDTH = 1280
const route = useRoute()
const handle = ref<HTMLElement>()
const width = ref(320)
const maximum = ref(MAX_WIDTH)
const dragging = ref(false)
const scrolling = ref(false)
const thumbHeight = ref(0)
const thumbTop = ref(0)
const canScroll = ref(false)
let preferred: number | null = null
let scroller: HTMLElement | null = null
let observer: ResizeObserver | undefined
let drag: {
  pointerId: number; x: number; y: number; width: number; preferred: number | null
  mode: 'pending' | 'resize' | 'scroll'; scrollTop: number; onThumb: boolean
} | null = null

function refreshScroll() {
  if (!scroller || !handle.value) return
  const track = handle.value.clientHeight
  const range = scroller.scrollHeight - scroller.clientHeight
  canScroll.value = range > 1
  thumbHeight.value = Math.min(track, Math.max(32, track * scroller.clientHeight / scroller.scrollHeight))
  thumbTop.value = range > 0 ? scroller.scrollTop / range * (track - thumbHeight.value) : 0
}

function scrollToPointer(y: number) {
  if (!scroller || !handle.value || !canScroll.value) return
  const track = handle.value.getBoundingClientRect()
  const travel = track.height - thumbHeight.value
  if (travel <= 0) return
  scroller.scrollTop = (y - track.top - thumbHeight.value / 2) / travel
    * (scroller.scrollHeight - scroller.clientHeight)
  refreshScroll()
}

function parseWidth(value: string | null): number | null {
  if (!value?.trim()) return null
  const number = Number(value)
  return Number.isFinite(number) && number >= MIN_WIDTH && number <= MAX_WIDTH
    ? number : null
}

function refreshWidth() {
  // Match CSS vw units, which include the browser's scrollbar gutter.
  const viewport = window.innerWidth
  maximum.value = Math.min(MAX_WIDTH, Math.floor(viewport * 0.45))
  const defaultWidth = Math.min(380, Math.max(280, viewport * 0.25))
  width.value = Math.round(Math.max(MIN_WIDTH, Math.min(maximum.value, preferred ?? defaultWidth)))
  if (preferred === null) {
    document.documentElement.style.removeProperty('--book-outline-preferred-width')
  } else {
    document.documentElement.style.setProperty('--book-outline-preferred-width', `${preferred}px`)
  }
}

function persist() {
  try {
    if (preferred === null) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, String(preferred))
  } catch {
    // Resizing remains available when browser storage is disabled or full.
  }
}

function setWidth(value: number) {
  preferred = Math.round(Math.max(MIN_WIDTH, Math.min(maximum.value, value)))
  refreshWidth()
}

function finishDrag(save = true) {
  if (!drag) return
  const previous = drag
  drag = null
  dragging.value = false
  scrolling.value = false
  document.documentElement.classList.remove('book-outline-resizing')
  document.documentElement.classList.remove('book-outline-scrolling')
  if (!save) {
    preferred = previous.preferred
    refreshWidth()
    if (scroller) scroller.scrollTop = previous.scrollTop
  }
  if (handle.value?.hasPointerCapture(previous.pointerId)) {
    handle.value.releasePointerCapture(previous.pointerId)
  }
  if (save && previous.mode === 'resize') persist()
}

function startDrag(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || drag) return
  if (window.innerWidth < DESKTOP_WIDTH) return
  event.preventDefault()
  refreshWidth()
  refreshScroll()
  drag = {
    pointerId: event.pointerId, x: event.clientX, y: event.clientY,
    width: width.value, preferred, mode: 'pending', scrollTop: scroller?.scrollTop ?? 0,
    onThumb: (event.target as HTMLElement).classList.contains('book-outline-scroll-thumb'),
  }
  handle.value?.focus({ preventScroll: true })
  handle.value?.setPointerCapture(event.pointerId)
}

function moveDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (drag.mode === 'pending') {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return
    drag.mode = Math.abs(dx) >= Math.abs(dy) || !canScroll.value ? 'resize' : 'scroll'
    dragging.value = drag.mode === 'resize'
    scrolling.value = drag.mode === 'scroll'
    document.documentElement.classList.add(dragging.value ? 'book-outline-resizing' : 'book-outline-scrolling')
  }
  if (drag.mode === 'resize') {
    setWidth(drag.width + dx)
  } else if (scroller && handle.value) {
    const travel = handle.value.clientHeight - thumbHeight.value
    if (!drag.onThumb) scrollToPointer(event.clientY)
    else if (travel > 0) {
      scroller.scrollTop = drag.scrollTop + dy / travel * (scroller.scrollHeight - scroller.clientHeight)
      refreshScroll()
    }
  }
}

function endDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  moveDrag(event)
  if (drag.mode === 'pending' && !drag.onThumb && event.detail < 2) scrollToPointer(event.clientY)
  finishDrag()
}

function onWheel(event: WheelEvent) {
  if (!scroller || !event.deltaY || event.ctrlKey) return
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1)
  const before = scroller.scrollTop
  scroller.scrollTop += delta
  if (scroller.scrollTop !== before) event.preventDefault()
  refreshScroll()
}

function resetWidth() {
  finishDrag(false)
  preferred = null
  refreshWidth()
  persist()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && drag) {
    event.preventDefault()
    finishDrag(false)
    return
  }
  const step = event.shiftKey ? 40 : 10
  if (scroller && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key)) {
    event.preventDefault()
    finishDrag()
    scroller.scrollTop += (event.key.endsWith('Up') ? -1 : 1)
      * (event.key.startsWith('Page') ? scroller.clientHeight * 0.8 : 40)
    refreshScroll()
    return
  }
  const values: Record<string, number> = {
    ArrowLeft: width.value - step,
    ArrowRight: width.value + step,
    Home: MIN_WIDTH,
    End: maximum.value,
  }
  if (!(event.key in values)) return
  event.preventDefault()
  finishDrag()
  setWidth(values[event.key])
  persist()
}

function onResize() {
  finishDrag()
  // Only clamp the displayed width; retain the preference for larger windows.
  refreshWidth()
  refreshScroll()
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return
  finishDrag(false)
  preferred = parseWidth(event.newValue)
  refreshWidth()
}

function onBlur() { finishDrag() }

watch(() => route.path, () => finishDrag())

onMounted(() => {
  try { preferred = parseWidth(localStorage.getItem(STORAGE_KEY)) } catch { /* use default */ }
  refreshWidth()
  scroller = handle.value?.closest<HTMLElement>('.aside-container') ?? null
  scroller?.addEventListener('scroll', refreshScroll, { passive: true })
  observer = new ResizeObserver(refreshScroll)
  if (scroller) {
    observer.observe(scroller)
    const content = scroller.querySelector('.aside-content')
    if (content) observer.observe(content)
    scroller.classList.add('has-outline-control')
  }
  if (handle.value) observer.observe(handle.value)
  refreshScroll()
  window.addEventListener('resize', onResize)
  window.addEventListener('storage', onStorage)
  window.addEventListener('blur', onBlur)
})

onBeforeUnmount(() => {
  finishDrag()
  observer?.disconnect()
  scroller?.removeEventListener('scroll', refreshScroll)
  scroller?.classList.remove('has-outline-control')
  window.removeEventListener('resize', onResize)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('blur', onBlur)
})
</script>

<template>
  <div
    ref="handle"
    class="book-outline-resize-handle"
    :class="{ 'is-dragging': dragging, 'is-scrolling': scrolling }"
    role="separator"
    tabindex="0"
    aria-label="目录控制栏：左右调整宽度，上下滚动"
    aria-orientation="vertical"
    :aria-valuemin="MIN_WIDTH"
    :aria-valuemax="maximum"
    :aria-valuenow="width"
    :aria-valuetext="`${width} 像素`"
    title="横向拖动调整宽度，纵向拖动滚动目录；双击恢复默认宽度；方向键微调"
    @pointerdown="startDrag"
    @pointermove="moveDrag"
    @pointerup="endDrag"
    @pointercancel="finishDrag(false)"
    @lostpointercapture="finishDrag()"
    @keydown="onKeydown"
    @dblclick="resetWidth"
    @wheel="onWheel"
  >
    <span
      v-show="canScroll"
      class="book-outline-scroll-thumb"
      aria-hidden="true"
      :style="{ height: `${thumbHeight}px`, transform: `translateY(${thumbTop}px)` }"
    />
  </div>
</template>
