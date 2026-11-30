import { Effect, Fiber, Stream } from 'effect'
import { Mount } from 'foldkit'
import {
  given,
  role,
  scene,
  expect as sceneExpect,
  selector,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { update } from '../main'
import { Message } from '../message'
import { testData } from '../test-fixtures'
import {
  MountHoldConfirm,
  MountShellEffects,
  hotkeyStream,
  isReducedMotionEffective,
  shortcutsModalView,
} from './tactile'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('MountHoldConfirm cancellation', () => {
  test('cancels a pending hold and clears suppression when the window loses focus', async () => {
    vi.useFakeTimers()
    const button = document.createElement('button')
    document.body.appendChild(button)
    let clicks = 0
    button.addEventListener('click', () => {
      clicks += 1
    })

    const fiber = Effect.runFork(
      MountHoldConfirm().f(button, Stream.empty).pipe(Stream.runDrain),
    )
    await vi.advanceTimersByTimeAsync(0)

    button.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    await vi.advanceTimersByTimeAsync(600)
    window.dispatchEvent(new Event('blur'))

    expect(button.dataset.holding).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1200)
    expect(clicks).toBe(0)

    button.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    button.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
    expect(clicks).toBe(1)

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    button.remove()
  })

  test('cancels a pending hold when the document becomes hidden', async () => {
    vi.useFakeTimers()
    const button = document.createElement('button')
    document.body.appendChild(button)
    let clicks = 0
    button.addEventListener('click', () => {
      clicks += 1
    })
    const visibilityState = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')

    const fiber = Effect.runFork(
      MountHoldConfirm().f(button, Stream.empty).pipe(Stream.runDrain),
    )
    await vi.advanceTimersByTimeAsync(0)

    button.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    document.dispatchEvent(new Event('visibilitychange'))

    expect(button.dataset.holding).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1200)
    expect(clicks).toBe(0)

    visibilityState.mockRestore()
    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    button.remove()
  })

  test('clears post-hold suppression when the window loses focus', async () => {
    vi.useFakeTimers()
    const button = document.createElement('button')
    document.body.appendChild(button)
    let clicks = 0
    button.addEventListener('click', () => {
      clicks += 1
    })

    const fiber = Effect.runFork(
      MountHoldConfirm().f(button, Stream.empty).pipe(Stream.runDrain),
    )
    await vi.advanceTimersByTimeAsync(0)

    button.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    await vi.advanceTimersByTimeAsync(1200)
    expect(clicks).toBe(1)

    window.dispatchEvent(new Event('blur'))
    button.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    button.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
    expect(clicks).toBe(2)

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    button.remove()
  })
})

describe('MountShellEffects shortcuts dialog', () => {
  test('focuses Close, traps Tab, makes the background inert, and restores the opener', async () => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    const opener = document.createElement('button')
    const background = document.createElement('button')
    const dialog = document.createElement('dialog')
    const close = document.createElement('button')
    let closeClicks = 0
    opener.textContent = 'Open shortcuts'
    background.textContent = 'Background action'
    close.id = 'shortcuts-modal-close'
    close.textContent = 'Close'
    close.addEventListener('click', () => {
      closeClicks += 1
    })
    dialog.id = 'shortcuts-modal'
    dialog.appendChild(close)
    root.append(opener, background, dialog)
    document.body.appendChild(root)
    opener.focus()

    const fiber = Effect.runFork(
      MountShellEffects()
        .f(root, Mount.liveViewStateChanges)
        .pipe(Stream.runDrain),
    )
    await vi.advanceTimersByTimeAsync(20)

    expect(dialog.open).toBe(true)
    expect(document.activeElement).toBe(close)
    expect(background.inert).toBe(true)
    expect(opener.inert).toBe(true)

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    close.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    close.dispatchEvent(shiftTab)
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    close.dispatchEvent(escape)
    await vi.advanceTimersByTimeAsync(0)
    expect(escape.defaultPrevented).toBe(true)
    expect(closeClicks).toBe(1)

    dialog.remove()
    await vi.advanceTimersByTimeAsync(0)
    expect(document.activeElement).toBe(opener)
    expect(background.inert).toBe(false)
    expect(opener.inert).toBe(false)

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    root.remove()
  })
})

describe('hotkeyStream focus scope', () => {
  test('ignores hotkeys on interactive controls and opted-out regions but preserves Escape', async () => {
    vi.useFakeTimers()
    const collected: Array<Message> = []
    const fiber = Effect.runFork(
      Stream.runForEach(hotkeyStream, message =>
        Effect.sync(() => {
          collected.push(message)
        }),
      ),
    )
    await vi.advanceTimersByTimeAsync(0)

    const button = document.createElement('button')
    const buttonLabel = document.createElement('span')
    button.appendChild(buttonLabel)
    const link = document.createElement('a')
    link.href = '#campaign'
    const summary = document.createElement('summary')
    const roleButton = document.createElement('div')
    roleButton.setAttribute('role', 'button')
    const details = document.createElement('details')
    details.appendChild(summary)
    const optedOutRegion = document.createElement('div')
    optedOutRegion.setAttribute('data-hotkeys', 'off')
    const optedOutChild = document.createElement('span')
    optedOutRegion.appendChild(optedOutChild)
    const roots = [button, link, details, roleButton, optedOutRegion]
    roots.forEach(root => document.body.appendChild(root))

    button.focus()
    buttonLabel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'r', bubbles: true }),
    )
    link.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', bubbles: true }),
    )
    summary.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'm', bubbles: true }),
    )
    roleButton.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', bubbles: true }),
    )
    optedOutChild.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', bubbles: true }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(collected).toEqual([])

    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(collected).toEqual([Message.ClosedOverlayOrCampaign()])

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'r', bubbles: true }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(collected).toEqual([
      Message.ClosedOverlayOrCampaign(),
      Message.ClickedRefreshCampaigns(),
    ])

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    roots.forEach(root => root.remove())
  })

  test('clears a pending chord when focus enters an interactive control', async () => {
    vi.useFakeTimers()
    const collected: Array<Message> = []
    const fiber = Effect.runFork(
      Stream.runForEach(hotkeyStream, message =>
        Effect.sync(() => {
          collected.push(message)
        }),
      ),
    )
    await vi.advanceTimersByTimeAsync(0)

    const button = document.createElement('button')
    document.body.appendChild(button)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }))
    button.focus()
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'l', bubbles: true }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(collected).toEqual([])

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    button.remove()
  })
})

describe('shortcutsModalView', () => {
  test('renders a native dialog with an accessible close control', () => {
    const openModel = modifyFields(testData.initialModel, {
      shortcutsOpen: () => true,
    })

    scene(
      {
        update,
        view: (model, h) => h.div([], [shortcutsModalView(model, h)]),
      },
      given(openModel),
      sceneExpect(selector('#shortcuts-modal')).toExist(),
      sceneExpect(selector('#shortcuts-modal-close')).toExist(),
      sceneExpect(role('dialog', { name: 'Shortcuts' })).toExist(),
      sceneExpect(
        role('button', { name: 'Close keyboard shortcuts' }),
      ).toExist(),
    )
  })
})

describe('motion preference and override', () => {
  afterEach(() => {
    delete document.documentElement.dataset.motion
    vi.restoreAllMocks()
  })

  test('honors data-motion full/reduced overrides over OS prefers-reduced-motion', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })

    delete document.documentElement.dataset.motion
    expect(isReducedMotionEffective()).toBe(true)

    document.documentElement.dataset.motion = 'full'
    expect(isReducedMotionEffective()).toBe(false)

    document.documentElement.dataset.motion = 'reduced'
    expect(isReducedMotionEffective()).toBe(true)

    document.documentElement.dataset.motion = 'auto'
    expect(isReducedMotionEffective()).toBe(true)
  })

  test('cycles motion preference auto -> full -> reduced -> auto via CycledMotion', () => {
    const step1 = update(testData.initialModel, Message.CycledMotion())
    expect(step1.model.motion).toBe('full')

    const step2 = update(step1.model, Message.CycledMotion())
    expect(step2.model.motion).toBe('reduced')

    const step3 = update(step2.model, Message.CycledMotion())
    expect(step3.model.motion).toBe('auto')
  })
})
