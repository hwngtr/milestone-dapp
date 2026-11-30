import { Effect, Queue, Stream } from 'effect'
import { Dom, Mount } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Message } from '../message'
import { type Model, type MotionPreference, type SurfaceTheme } from '../model'

const GRID_SPACING = 18
const DOT_SIZE = 3
const DOT_OFFSET = Math.floor((GRID_SPACING - DOT_SIZE) / 2)
const BASE_DOT_OPACITY = 0.08
const RIPPLE_DURATION_MS = 900
const RIPPLE_MAX_RADIUS = 180
const RIPPLE_SIGMA = 28
const MAX_ACTIVE_RIPPLES = 8
const HOLD_DURATION_MS = 1200
const CHORD_TIMEOUT_MS = 500
const SHORTCUTS_MODAL_ID = 'shortcuts-modal'
const SHORTCUTS_MODAL_CLOSE_ID = 'shortcuts-modal-close'

const easeOutExpo = (progress: number): number =>
  progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress)

const readThemeFromDom = (): SurfaceTheme =>
  typeof document !== 'undefined' &&
  document.documentElement.dataset.theme === 'paper'
    ? 'paper'
    : 'dark'

const readMotionFromDom = (): MotionPreference => {
  if (typeof document === 'undefined') {
    return 'auto'
  }
  const value = document.documentElement.dataset.motion
  if (value === 'full' || value === 'reduced' || value === 'auto') {
    return value
  }
  return 'auto'
}

/**
 * Resolves whether reduced motion is currently active, honoring the in-app `data-motion` override.
 */
export const isReducedMotionEffective = (): boolean => {
  const pref = readMotionFromDom()
  if (pref === 'full') {
    return false
  }
  if (pref === 'reduced') {
    return true
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

const readStoredTheme = (): SurfaceTheme | null => {
  if (typeof localStorage === 'undefined') {
    return null
  }
  try {
    const stored = localStorage.getItem('milestone-theme')
    if (stored === 'paper' || stored === 'dark') {
      return stored
    }
    return null
  } catch {
    return null
  }
}

const readStoredMotion = (): MotionPreference | null => {
  if (typeof localStorage === 'undefined') {
    return null
  }
  try {
    const stored = localStorage.getItem('milestone-motion')
    if (stored === 'auto' || stored === 'full' || stored === 'reduced') {
      return stored
    }
    return null
  } catch {
    return null
  }
}

interface DotRipple {
  readonly x: number
  readonly y: number
  readonly startMs: number
}

/**
 * Mounts a diagram-local 2D dot grid with pointerdown ripples on its parent surface.
 */
export const MountDotGrid = Mount.define('MountDotGrid', {
  messages: [Message.CompletedMountDotGrid],
  execute: ({ element }) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (
            typeof window === 'undefined' ||
            !(element instanceof HTMLCanvasElement)
          ) {
            return () => {}
          }
          const context = element.getContext('2d')
          if (context === null) {
            return () => {}
          }
          const surface = element.parentElement

          let disposed = false
          let rafId: number | null = null
          let width = 1
          let height = 1
          let ripples: Array<DotRipple> = []
          let dotColor = readThemeFromDom() === 'paper' ? '#1b1d18' : '#ffffff'

          const reducedMotionQuery =
            typeof window.matchMedia === 'function'
              ? window.matchMedia('(prefers-reduced-motion: reduce)')
              : null

          const isReducedMotion = (): boolean => isReducedMotionEffective()

          const syncSize = (): void => {
            width = Math.max(
              1,
              element.clientWidth || surface?.clientWidth || 1,
            )
            height = Math.max(
              1,
              element.clientHeight || surface?.clientHeight || 1,
            )
            const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2))
            element.width = Math.floor(width * dpr)
            element.height = Math.floor(height * dpr)
            context.setTransform(dpr, 0, 0, dpr, 0, 0)
          }

          const renderGrid = (nowMs: number): void => {
            context.clearRect(0, 0, width, height)
            context.fillStyle = dotColor

            if (ripples.length === 0) {
              context.globalAlpha = BASE_DOT_OPACITY
              for (let x = DOT_OFFSET; x < width; x += GRID_SPACING) {
                for (let y = DOT_OFFSET; y < height; y += GRID_SPACING) {
                  context.fillRect(x, y, DOT_SIZE, DOT_SIZE)
                }
              }
              return
            }

            const activeWaves = ripples.map(ripple => {
              const progress = Math.min(
                1,
                Math.max(0, (nowMs - ripple.startMs) / RIPPLE_DURATION_MS),
              )
              return {
                x: ripple.x,
                y: ripple.y,
                radius: easeOutExpo(progress) * RIPPLE_MAX_RADIUS,
                fade: 1 - progress,
              }
            })

            const bandReach = RIPPLE_MAX_RADIUS + RIPPLE_SIGMA * 3
            const twoSigmaSq = 2 * RIPPLE_SIGMA * RIPPLE_SIGMA

            for (let x = DOT_OFFSET; x < width; x += GRID_SPACING) {
              const cx = x + DOT_SIZE * 0.5
              for (let y = DOT_OFFSET; y < height; y += GRID_SPACING) {
                const cy = y + DOT_SIZE * 0.5
                let boost = 0
                for (let index = 0; index < activeWaves.length; index += 1) {
                  const wave = activeWaves[index]
                  if (wave === undefined) {
                    continue
                  }
                  const dist = Math.hypot(cx - wave.x, cy - wave.y)
                  if (dist <= bandReach) {
                    const delta = dist - wave.radius
                    const gaussian = Math.exp(-(delta * delta) / twoSigmaSq)
                    boost += gaussian * wave.fade * 0.36
                  }
                }
                context.globalAlpha = Math.min(0.55, BASE_DOT_OPACITY + boost)
                context.fillRect(x, y, DOT_SIZE, DOT_SIZE)
              }
            }
          }

          const tick = (nowMs: number): void => {
            if (disposed) {
              rafId = null
              return
            }
            ripples = ripples.filter(
              ripple => nowMs - ripple.startMs < RIPPLE_DURATION_MS,
            )
            renderGrid(nowMs)
            if (ripples.length > 0 && !isReducedMotion()) {
              rafId = window.requestAnimationFrame(tick)
            } else {
              rafId = null
            }
          }

          const scheduleStaticRender = (): void => {
            if (!disposed && rafId === null) {
              renderGrid(performance.now())
            }
          }

          const onPointerDown = (event: PointerEvent): void => {
            if (disposed || isReducedMotion()) {
              return
            }
            const bounds = element.getBoundingClientRect()
            ripples.push({
              x: event.clientX - bounds.left,
              y: event.clientY - bounds.top,
              startMs: performance.now(),
            })
            if (ripples.length > MAX_ACTIVE_RIPPLES) {
              ripples = ripples.slice(-MAX_ACTIVE_RIPPLES)
            }
            if (rafId === null) {
              rafId = window.requestAnimationFrame(tick)
            }
          }

          const onResize = (): void => {
            syncSize()
            scheduleStaticRender()
          }

          const onReducedMotionChange = (): void => {
            if (isReducedMotion()) {
              ripples = []
              if (rafId !== null) {
                window.cancelAnimationFrame(rafId)
                rafId = null
              }
              renderGrid(performance.now())
            }
          }

          const themeObserver =
            typeof MutationObserver !== 'undefined'
              ? new MutationObserver(() => {
                  dotColor =
                    readThemeFromDom() === 'paper' ? '#1b1d18' : '#ffffff'
                  onReducedMotionChange()
                  scheduleStaticRender()
                })
              : null

          const resizeObserver =
            typeof ResizeObserver !== 'undefined'
              ? new ResizeObserver(() => {
                  onResize()
                })
              : null

          syncSize()
          renderGrid(performance.now())

          themeObserver?.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme', 'data-motion'],
          })
          resizeObserver?.observe(element)
          window.addEventListener('resize', onResize, { passive: true })
          surface?.addEventListener('pointerdown', onPointerDown, {
            passive: true,
          })
          reducedMotionQuery?.addEventListener?.(
            'change',
            onReducedMotionChange,
          )

          return () => {
            disposed = true
            if (rafId !== null) {
              window.cancelAnimationFrame(rafId)
              rafId = null
            }
            ripples = []
            themeObserver?.disconnect()
            resizeObserver?.disconnect()
            window.removeEventListener('resize', onResize)
            surface?.removeEventListener('pointerdown', onPointerDown)
            reducedMotionQuery?.removeEventListener?.(
              'change',
              onReducedMotionChange,
            )
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      return Message.CompletedMountDotGrid()
    }),
})

/**
 * Requires a 1200ms pointer hold for pointer clicks while letting keyboard and test clicks trigger immediately.
 */
export const MountHoldConfirm = Mount.define('MountHoldConfirm', {
  messages: [Message.CompletedMountHoldConfirm],
  execute: ({ element }) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (
            typeof window === 'undefined' ||
            !(element instanceof HTMLElement)
          ) {
            return () => {}
          }

          let holding = false
          let armed = false
          let justTriggeredByHold = false
          let suppressNextClick = false
          let holdTimer: ReturnType<typeof setTimeout> | null = null
          let suppressResetTimer: ReturnType<typeof setTimeout> | null = null

          const clearHoldTimer = (): void => {
            if (holdTimer !== null) {
              clearTimeout(holdTimer)
              holdTimer = null
            }
          }

          const clearSuppressTimer = (): void => {
            if (suppressResetTimer !== null) {
              clearTimeout(suppressResetTimer)
              suppressResetTimer = null
            }
          }

          const scheduleSuppressReset = (): void => {
            clearSuppressTimer()
            suppressResetTimer = setTimeout(() => {
              suppressResetTimer = null
              suppressNextClick = false
            }, 60)
          }

          const resetHoldState = (): void => {
            clearHoldTimer()
            clearSuppressTimer()
            holding = false
            armed = false
            justTriggeredByHold = false
            suppressNextClick = false
            delete element.dataset.holding
          }

          const stopHolding = (): void => {
            clearHoldTimer()
            holding = false
            delete element.dataset.holding
          }

          const isDisabledElement = (): boolean =>
            element instanceof HTMLButtonElement
              ? element.disabled
              : element.hasAttribute('disabled') ||
                element.getAttribute('aria-disabled') === 'true'

          const onPointerDown = (event: PointerEvent): void => {
            if (
              event.pointerType === '' ||
              event.button !== 0 ||
              isDisabledElement()
            ) {
              return
            }
            resetHoldState()
            holding = true
            element.dataset.holding = 'true'

            holdTimer = setTimeout(() => {
              holdTimer = null
              if (
                document.visibilityState === 'hidden' ||
                !document.hasFocus()
              ) {
                resetHoldState()
                return
              }
              holding = false
              armed = true
              justTriggeredByHold = true
              delete element.dataset.holding
              element.click()
            }, HOLD_DURATION_MS)
          }

          const onPointerUp = (event: PointerEvent): void => {
            if (event.pointerType === '') {
              return
            }
            if (justTriggeredByHold) {
              justTriggeredByHold = false
              suppressNextClick = true
              scheduleSuppressReset()
              return
            }
            if (holding && !armed) {
              stopHolding()
              suppressNextClick = true
              scheduleSuppressReset()
            }
          }

          const onPointerCancelOrLeave = (event: PointerEvent): void => {
            if (event.pointerType === '') {
              return
            }
            if (holding || justTriggeredByHold) {
              justTriggeredByHold = false
              stopHolding()
            }
          }

          const onWindowBlur = (): void => {
            resetHoldState()
          }

          const onVisibilityChange = (): void => {
            if (document.visibilityState === 'hidden') {
              resetHoldState()
            }
          }

          const onClickCapture = (event: MouseEvent): void => {
            if (armed) {
              armed = false
              suppressNextClick = false
              holding = false
              delete element.dataset.holding
              return
            }
            if (event.detail === 0) {
              return
            }
            if (suppressNextClick || holding) {
              suppressNextClick = false
              clearSuppressTimer()
              event.preventDefault()
              event.stopImmediatePropagation()
            }
          }

          element.addEventListener('pointerdown', onPointerDown)
          element.addEventListener('pointerup', onPointerUp)
          element.addEventListener('pointercancel', onPointerCancelOrLeave)
          element.addEventListener('pointerleave', onPointerCancelOrLeave)
          element.addEventListener('click', onClickCapture, { capture: true })
          window.addEventListener('blur', onWindowBlur)
          document.addEventListener('visibilitychange', onVisibilityChange)

          return () => {
            resetHoldState()
            element.removeEventListener('pointerdown', onPointerDown)
            element.removeEventListener('pointerup', onPointerUp)
            element.removeEventListener('pointercancel', onPointerCancelOrLeave)
            element.removeEventListener('pointerleave', onPointerCancelOrLeave)
            element.removeEventListener('click', onClickCapture, {
              capture: true,
            })
            window.removeEventListener('blur', onWindowBlur)
            document.removeEventListener('visibilitychange', onVisibilityChange)
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      return Message.CompletedMountHoldConfirm()
    }),
})

const observeShortcutsDialog = (
  root: HTMLElement,
): Stream.Stream<HTMLDialogElement | null> =>
  Stream.callback(queue =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          let currentDialog: HTMLDialogElement | null = null

          const syncDialog = (): void => {
            const candidate = root.querySelector(`#${SHORTCUTS_MODAL_ID}`)
            const nextDialog =
              candidate instanceof HTMLDialogElement ? candidate : null
            if (nextDialog === currentDialog) {
              return
            }
            currentDialog = nextDialog
            Queue.offerUnsafe(queue, nextDialog)
          }

          const onCancel = (event: Event): void => {
            if (
              !(event.target instanceof HTMLDialogElement) ||
              event.target.id !== SHORTCUTS_MODAL_ID
            ) {
              return
            }
            event.preventDefault()
            const closeControl = root.querySelector(
              `#${SHORTCUTS_MODAL_CLOSE_ID}`,
            )
            if (closeControl instanceof HTMLElement) {
              closeControl.click()
            }
          }

          const observer =
            typeof MutationObserver === 'undefined'
              ? null
              : new MutationObserver(syncDialog)
          observer?.observe(root, { childList: true, subtree: true })
          root.addEventListener('cancel', onCancel, true)
          syncDialog()

          return () => {
            observer?.disconnect()
            root.removeEventListener('cancel', onCancel, true)
          }
        }),
        cleanup =>
          Effect.sync(cleanup).pipe(
            Effect.andThen(
              Effect.asVoid(Dom.releaseDialogResources(SHORTCUTS_MODAL_ID)),
            ),
          ),
      )

      return yield* Effect.never
    }),
  )

const syncShortcutsDialog = (
  dialog: HTMLDialogElement | null,
): Effect.Effect<void> =>
  dialog === null
    ? Effect.asVoid(Dom.releaseDialogResources(SHORTCUTS_MODAL_ID))
    : Dom.showDialog(`#${SHORTCUTS_MODAL_ID}`, {
        focusSelector: `#${SHORTCUTS_MODAL_CLOSE_ID}`,
        isModal: true,
      }).pipe(
        Effect.catch(() => Effect.succeed(false)),
        Effect.asVoid,
      )

/**
 * Registers shell input effects, owns shortcuts dialog isolation, and hydrates stored preferences.
 */
export const MountShellEffects = Mount.define('MountShellEffects', {
  messages: [
    Message.HydratedShellPreferences,
    Message.CompletedMountShellEffects,
  ],
  execute: ({ element }) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof window === 'undefined') {
            return () => {}
          }

          const emitAudioUnlock = (): void => {
            window.dispatchEvent(new CustomEvent('milestone-audio-unlock'))
          }

          const onWindowClick = (event: MouseEvent): void => {
            if (!(event.target instanceof Element)) {
              return
            }
            const button = event.target.closest('button')
            if (button !== null && !button.disabled) {
              window.dispatchEvent(new CustomEvent('milestone-ui-click'))
            }
          }

          window.addEventListener('pointerdown', emitAudioUnlock, {
            capture: true,
            passive: true,
          })
          window.addEventListener('touchstart', emitAudioUnlock, {
            capture: true,
            passive: true,
          })
          window.addEventListener('keydown', emitAudioUnlock, { capture: true })
          window.addEventListener('click', onWindowClick)

          return () => {
            window.removeEventListener('pointerdown', emitAudioUnlock, {
              capture: true,
            })
            window.removeEventListener('touchstart', emitAudioUnlock, {
              capture: true,
            })
            window.removeEventListener('keydown', emitAudioUnlock, {
              capture: true,
            })
            window.removeEventListener('click', onWindowClick)
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      if (element instanceof HTMLElement) {
        yield* Effect.forkChild(
          Stream.runForEach(
            observeShortcutsDialog(element),
            syncShortcutsDialog,
          ),
        )
      }

      return yield* Effect.sync(() => {
        const storedTheme = readStoredTheme()
        const storedMotion = readStoredMotion()
        const resolvedTheme = storedTheme ?? readThemeFromDom()
        const resolvedMotion = storedMotion ?? readMotionFromDom()
        element.setAttribute('data-theme', resolvedTheme)
        element.setAttribute('data-motion', resolvedMotion)
        if (typeof document !== 'undefined') {
          document.documentElement.dataset.theme = resolvedTheme
          document.documentElement.dataset.motion = resolvedMotion
        }
        return storedTheme !== null || storedMotion !== null
          ? Message.HydratedShellPreferences({
              theme: resolvedTheme,
              motion: resolvedMotion,
            })
          : Message.CompletedMountShellEffects()
      })
    }),
})

/**
 * Reports whether an event target belongs to a text-entry control or editable region.
 * @param target DOM event target.
 */
export const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) {
    return false
  }
  const tagName = target.tagName.toUpperCase()
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true
  }
  const contentEditableAttr = target.getAttribute('contenteditable')
  if (contentEditableAttr === 'false') {
    return false
  }
  if (
    contentEditableAttr === '' ||
    contentEditableAttr === 'true' ||
    contentEditableAttr === 'plaintext-only'
  ) {
    return true
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true
  }
  return (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
    ) !== null
  )
}

const isInteractiveActivationTarget = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('button, a[href], summary, [role="button"]') !== null

const isHotkeyOptOutTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-hotkeys="off"]') !== null

const mapSingleHotkey = (event: KeyboardEvent): Message | null => {
  if (event.key === 'j') {
    return Message.MovedLedgerFocus({ delta: 1 })
  }
  if (event.key === 'k') {
    return Message.MovedLedgerFocus({ delta: -1 })
  }
  if (event.key === '[') {
    return Message.SteppedProof({ delta: -1 })
  }
  if (event.key === ']') {
    return Message.SteppedProof({ delta: 1 })
  }
  if (event.repeat) {
    return null
  }
  if (event.key === 'Enter' && !isInteractiveActivationTarget(event.target)) {
    return Message.OpenedFocusedCampaign()
  }
  if (event.key === 'Escape') {
    return Message.ClosedOverlayOrCampaign()
  }
  if (event.key === 'r') {
    return Message.ClickedRefreshCampaigns()
  }
  if (event.key === 't') {
    return Message.ToggledTheme()
  }
  if (event.key === 'm') {
    return Message.ToggledAudio()
  }
  if (event.key === 'v') {
    return Message.CycledMotion()
  }
  if (event.key === 'p') {
    return Message.ToggledProofDrawer()
  }
  if (event.key === '?') {
    return Message.ToggledShortcuts()
  }
  return null
}

/**
 * Capture-phase shortcut stream with editable, interactive, and opt-out filtering plus 500ms chords.
 */
export const hotkeyStream: Stream.Stream<Message> = Stream.callback<Message>(
  queue =>
    Effect.gen(function* () {
      if (typeof window === 'undefined') {
        Queue.endUnsafe(queue)
        return
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          let pendingPrefix: string | null = null
          let chordTimer: ReturnType<typeof setTimeout> | null = null

          const clearChord = (): void => {
            pendingPrefix = null
            if (chordTimer !== null) {
              clearTimeout(chordTimer)
              chordTimer = null
            }
          }

          const onKeyDown = (event: KeyboardEvent): void => {
            if (
              event.defaultPrevented ||
              event.isComposing ||
              event.keyCode === 229
            ) {
              return
            }
            if (isEditableTarget(event.target)) {
              clearChord()
              return
            }
            const isEscape = event.key === 'Escape'
            if (
              !isEscape &&
              (isInteractiveActivationTarget(event.target) ||
                isHotkeyOptOutTarget(event.target))
            ) {
              clearChord()
              return
            }
            const isQuestion = event.key === '?'
            if (
              (event.metaKey || event.ctrlKey || event.altKey) &&
              !isQuestion
            ) {
              clearChord()
              return
            }

            if (pendingPrefix === 'g') {
              clearChord()
              if (!event.repeat && event.key === 'l') {
                event.preventDefault()
                Queue.offerUnsafe(queue, Message.ClickedCloseCampaign())
                return
              }
            }

            if (!event.repeat && event.key === 'g' && !event.shiftKey) {
              pendingPrefix = 'g'
              chordTimer = setTimeout(() => {
                chordTimer = null
                pendingPrefix = null
              }, CHORD_TIMEOUT_MS)
              return
            }

            const mapped = mapSingleHotkey(event)
            if (mapped !== null) {
              event.preventDefault()
              Queue.offerUnsafe(queue, mapped)
            }
          }

          window.addEventListener('keydown', onKeyDown, { capture: true })
          return () => {
            clearChord()
            window.removeEventListener('keydown', onKeyDown, { capture: true })
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      return yield* Effect.never
    }),
)

/**
 * Window CustomEvent Stream notifying subscriptions of audio unlock gestures and button clicks.
 */
export const audioGestureStream: Stream.Stream<'unlock' | 'click'> =
  Stream.callback<'unlock' | 'click'>(queue =>
    Effect.gen(function* () {
      if (typeof window === 'undefined') {
        Queue.endUnsafe(queue)
        return
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const onUnlock = (): void => {
            Queue.offerUnsafe(queue, 'unlock')
          }
          const onClick = (): void => {
            Queue.offerUnsafe(queue, 'click')
          }

          window.addEventListener('milestone-audio-unlock', onUnlock)
          window.addEventListener('milestone-ui-click', onClick)

          return () => {
            window.removeEventListener('milestone-audio-unlock', onUnlock)
            window.removeEventListener('milestone-ui-click', onClick)
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      return yield* Effect.never
    }),
  )

/**
 * Renders an inline SVG mechanical keycap with a 6px base lip and press state.
 * @param keyLabel Visible key legend.
 * @param h Foldkit Html builder.
 * @param pressed Whether the keycap is currently depressed.
 */
export const keycapView = (
  keyLabel: string,
  h: HtmlBuilder<Message>,
  pressed = false,
): Html => {
  const lipHeight = 6
  const faceHeight = 22
  const svgHeight = faceHeight + lipHeight
  const width = Math.max(26, keyLabel.length * 9 + 14)
  const capOffsetY = pressed ? lipHeight - 1 : 0
  const capFill = pressed ? '#141414' : '#000000'
  const capStroke = pressed ? '#666666' : '#333333'

  return h.svg(
    [
      h.Class(pressed ? 'svg-keycap is-pressed' : 'svg-keycap'),
      h.ViewBox(`0 0 ${width} ${svgHeight}`),
      h.Width(String(width)),
      h.Height(String(svgHeight)),
      h.AriaHidden(true),
    ],
    [
      h.rect([
        h.Class('svg-keycap-lip'),
        h.X('0.5'),
        h.Y(String(lipHeight)),
        h.Width(String(width - 1)),
        h.Height(String(faceHeight - 0.5)),
        h.Rx('2'),
        h.Fill('#1a1a1a'),
        h.Stroke('#222222'),
        h.StrokeWidth('1'),
      ]),
      h.g(
        [h.Class('svg-keycap-cap'), h.Transform(`translate(0, ${capOffsetY})`)],
        [
          h.rect([
            h.Class('svg-keycap-face'),
            h.X('0.5'),
            h.Y('0.5'),
            h.Width(String(width - 1)),
            h.Height(String(faceHeight - 1)),
            h.Rx('2'),
            h.Fill(capFill),
            h.Stroke(capStroke),
            h.StrokeWidth('1'),
          ]),
          h.text(
            [
              h.Class('svg-keycap-label'),
              h.X(String(width / 2)),
              h.Y(String(faceHeight / 2 + 0.5)),
              h.TextAnchor('middle'),
              h.DominantBaseline('central'),
              h.Fill('#f1efe8'),
              h.FontFamily('var(--display), ui-monospace, monospace'),
              h.FontSize('11'),
              h.FontWeight('600'),
            ],
            [keyLabel],
          ),
        ],
      ),
    ],
  )
}

interface ShortcutDefinition {
  readonly id: string
  readonly keys: ReadonlyArray<string>
  readonly description: string
}

const SHORTCUT_DEFINITIONS: ReadonlyArray<ShortcutDefinition> = [
  {
    id: 'focus-next',
    keys: ['j'],
    description: 'Move ledger focus down',
  },
  {
    id: 'focus-prev',
    keys: ['k'],
    description: 'Move ledger focus up',
  },
  {
    id: 'open-campaign',
    keys: ['Enter'],
    description: 'Open focused campaign',
  },
  {
    id: 'close-overlay',
    keys: ['Esc'],
    description: 'Close overlay or campaign',
  },
  {
    id: 'close-chord',
    keys: ['g', 'l'],
    description: 'Return to campaign ledger',
  },
  {
    id: 'refresh',
    keys: ['r'],
    description: 'Refresh campaigns',
  },
  {
    id: 'theme',
    keys: ['t'],
    description: 'Toggle dark and paper theme',
  },
  {
    id: 'audio',
    keys: ['m'],
    description: 'Toggle procedural audio',
  },
  {
    id: 'motion',
    keys: ['v'],
    description: 'Cycle motion preference (Auto / Full / Reduced)',
  },
  {
    id: 'proof-drawer',
    keys: ['p'],
    description: 'Toggle Campaign.sol proof drawer',
  },
  {
    id: 'proof-prev',
    keys: ['['],
    description: 'Previous proof step',
  },
  {
    id: 'proof-next',
    keys: [']'],
    description: 'Next proof step',
  },
  {
    id: 'shortcuts',
    keys: ['?'],
    description: 'Toggle keyboard shortcuts',
  },
]

/**
 * Renders the keyboard shortcuts reference overlay when `model.shortcutsOpen` is true.
 * @param model Root application Model.
 * @param h Foldkit Html builder.
 */
export const shortcutsModalView = (
  model: Model,
  h: HtmlBuilder<Message>,
): Html => {
  if (!model.shortcutsOpen) {
    return h.empty
  }

  return h.div(
    [h.Class('shortcuts-backdrop')],
    [
      h.dialog(
        [
          h.Class('shortcuts-panel'),
          h.Id(SHORTCUTS_MODAL_ID),
          h.Role('dialog'),
          h.AriaModal(true),
          h.AriaLabelledBy('shortcuts-modal-title'),
        ],
        [
          h.div(
            [
              h.Class('shortcuts-header'),
              h.Style({
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
              }),
            ],
            [
              h.div(
                [],
                [
                  h.p([h.Class('eyebrow')], ['Keyboard control']),
                  h.h2([h.Id('shortcuts-modal-title')], ['Shortcuts']),
                ],
              ),
              h.button(
                [
                  h.Class('action-button button-quiet'),
                  h.Id(SHORTCUTS_MODAL_CLOSE_ID),
                  h.Type('button'),
                  h.AriaLabel('Close keyboard shortcuts'),
                  h.OnClick(Message.ToggledShortcuts()),
                ],
                ['Close'],
              ),
            ],
          ),
          h.ul(
            [h.Class('shortcuts-list')],
            SHORTCUT_DEFINITIONS.map(shortcut =>
              h.keyed('li')(
                shortcut.id,
                [h.Class('shortcut-row')],
                [
                  h.span(
                    [
                      h.Class('shortcut-keys'),
                      h.Style({
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        flexShrink: '0',
                      }),
                    ],
                    shortcut.keys.map(key => keycapView(key, h)),
                  ),
                  h.span([h.Class('shortcut-desc')], [shortcut.description]),
                ],
              ),
            ),
          ),
        ],
      ),
    ],
  )
}
