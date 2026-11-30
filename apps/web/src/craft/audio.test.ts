import { Effect, Fiber, Stream } from 'effect'
import { click, given, role, scene, expect as sceneExpect } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { update } from '../main'
import { Message } from '../message'
import { testData } from '../test-fixtures'
import {
  AudioService,
  PENTATONIC_SCALE,
  audioServiceLayer,
  boundedWalkNote,
  confirmTriadNotes,
  nextPentatonicNote,
  volumeToDecibels,
} from './audio'
import {
  MountHoldConfirm,
  MountShellEffects,
  audioGestureStream,
  hotkeyStream,
  isEditableTarget,
  shortcutsModalView,
} from './tactile'

const toneMockState = vi.hoisted(() => {
  const triggered: Array<{
    readonly notes: string | ReadonlyArray<string>
    readonly duration: string
    readonly time: number | undefined
    readonly velocity: number | undefined
  }> = []
  const disposedNodes: Array<string> = []
  const volumeHistory: Array<number> = []
  let startCount = 0
  let contextState: 'suspended' | 'running' = 'suspended'

  class MockVolume {
    readonly volume: { value: number }
    constructor(initialDb = 0) {
      volumeHistory.push(initialDb)
      const vol = {
        get value() {
          return initialDb
        },
        set value(next: number) {
          volumeHistory.push(next)
        },
      }
      this.volume = vol
    }
    toDestination() {
      return this
    }
    dispose() {
      disposedNodes.push('Volume')
      return this
    }
  }

  class MockReverb {
    readonly ready = Promise.resolve()
    constructor(_options?: {
      readonly decay?: number
      readonly wet?: number
    }) {}
    connect(_dest: unknown) {
      return this
    }
    dispose() {
      disposedNodes.push('Reverb')
      return this
    }
  }

  class MockSynth {}

  class MockPolySynth {
    constructor(_voice?: unknown, _options?: unknown) {}
    connect(_dest: unknown) {
      return this
    }
    triggerAttackRelease(
      notes: string | ReadonlyArray<string>,
      duration: string,
      time?: number,
      velocity?: number,
    ) {
      triggered.push({ notes, duration, time, velocity })
      return this
    }
    dispose() {
      disposedNodes.push('PolySynth')
      return this
    }
  }

  const reset = () => {
    triggered.length = 0
    disposedNodes.length = 0
    volumeHistory.length = 0
    startCount = 0
    contextState = 'suspended'
  }

  return {
    triggered,
    disposedNodes,
    volumeHistory,
    get startCount() {
      return startCount
    },
    reset,
    suspendContext: () => {
      contextState = 'suspended'
    },
    module: {
      Synth: MockSynth,
      PolySynth: MockPolySynth,
      Reverb: MockReverb,
      Volume: MockVolume,
      now: () => 10,
      getContext: () => ({ state: contextState }),
      start: async () => {
        startCount += 1
        contextState = 'running'
      },
      getTransport: vi.fn(() => {
        throw new Error('The audio service must not use Tone transport')
      }),
    },
  }
})

vi.mock('tone', () => toneMockState.module)

describe('PENTATONIC_SCALE and pure audio helpers', () => {
  test('defines C major pentatonic degrees', () => {
    expect(PENTATONIC_SCALE).toEqual(['C', 'D', 'E', 'G', 'A'])
  })

  test('volumeToDecibels maps zero, non-positive, and normalized values', () => {
    expect(volumeToDecibels(0)).toBe(-Infinity)
    expect(volumeToDecibels(-0.5)).toBe(-Infinity)
    expect(volumeToDecibels(Number.NaN)).toBe(-Infinity)
    expect(volumeToDecibels(0.5)).toBe(-20)
    expect(volumeToDecibels(1)).toBe(0)
    expect(volumeToDecibels(2)).toBe(0)
  })

  test('nextPentatonicNote wraps across octaves from baseOctave', () => {
    expect(nextPentatonicNote(0)).toBe('C3')
    expect(nextPentatonicNote(1)).toBe('D3')
    expect(nextPentatonicNote(2)).toBe('E3')
    expect(nextPentatonicNote(3)).toBe('G3')
    expect(nextPentatonicNote(4)).toBe('A3')
    expect(nextPentatonicNote(5)).toBe('C4')
    expect(nextPentatonicNote(6, 4)).toBe('D5')
    expect(nextPentatonicNote(-3)).toBe('C3')
  })

  test('confirmTriadNotes returns C-E-G triad at requested octave', () => {
    expect(confirmTriadNotes()).toEqual(['C4', 'E4', 'G4'])
    expect(confirmTriadNotes(3)).toEqual(['C3', 'E3', 'G3'])
    expect(confirmTriadNotes(5)).toEqual(['C5', 'E5', 'G5'])
  })

  test('boundedWalkNote clamps strictly within octaves 4 through 6', () => {
    expect(boundedWalkNote(0, 0)).toEqual({ index: 0, note: 'C4' })
    expect(boundedWalkNote(0, -2)).toEqual({ index: 0, note: 'C4' })
    expect(boundedWalkNote(0, 1)).toEqual({ index: 1, note: 'D4' })
    expect(boundedWalkNote(4, 1)).toEqual({ index: 5, note: 'C5' })
    expect(boundedWalkNote(9, 1)).toEqual({ index: 10, note: 'C6' })
    expect(boundedWalkNote(14, 2)).toEqual({ index: 14, note: 'A6' })
  })
})

describe('AudioService lifecycle', () => {
  beforeEach(() => {
    toneMockState.reset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  test('stays silent before user gesture and never starts Tone prematurely', async () => {
    const program = Effect.gen(function* () {
      const audio = yield* AudioService
      yield* audio.play('click')
      yield* audio.play('confirmed')
      yield* audio.play('error')
    }).pipe(Effect.provide(audioServiceLayer))

    await Effect.runPromise(program)
    expect(toneMockState.startCount).toBe(0)
    expect(toneMockState.triggered).toHaveLength(0)
  })

  test('unlocks on gesture, applies chord/debounce/mute rules, and disposes bottom-to-top', async () => {
    vi.useFakeTimers()
    const runPromise = Effect.runPromise(
      Effect.gen(function* () {
        const audio = yield* AudioService
        yield* audio.unlockFromGesture

        yield* audio.play('click')
        yield* audio.play('click')
        yield* Effect.sync(() => {
          vi.advanceTimersByTime(160)
        })
        yield* audio.play('click')

        yield* audio.play('signing')
        yield* audio.play('signing')
        yield* Effect.sync(() => {
          vi.advanceTimersByTime(120)
        })
        yield* audio.play('signing')

        yield* audio.play('confirmed')
        yield* audio.play('error')
        yield* audio.play('error')

        yield* audio.setEnabled(false)
        yield* audio.play('click')
        yield* audio.play('mute')
        yield* audio.setEnabled(true)
        yield* audio.play('unmute')
      }).pipe(Effect.provide(audioServiceLayer)),
    )

    await vi.runAllTimersAsync()
    await runPromise

    expect(toneMockState.startCount).toBe(1)
    expect(toneMockState.module.getTransport).not.toHaveBeenCalled()

    const playedNotes = toneMockState.triggered.map(entry => entry.notes)
    expect(playedNotes).toEqual([
      'G5',
      'G5',
      'C3',
      'D3',
      'C3',
      'C4',
      'E4',
      'G4',
      'Eb3',
      'C3',
      'E5',
      'C5',
      'C5',
      'E5',
    ])

    expect(toneMockState.disposedNodes).toEqual([
      'PolySynth',
      'Reverb',
      'Volume',
    ])
  })

  test('resumes an existing graph when a later gesture follows context suspension', async () => {
    vi.useFakeTimers()
    const runPromise = Effect.runPromise(
      Effect.gen(function* () {
        const audio = yield* AudioService
        yield* audio.unlockFromGesture
        yield* audio.unlockFromGesture

        yield* Effect.sync(() => {
          toneMockState.suspendContext()
        })
        yield* audio.unlockFromGesture
        yield* audio.play('click')
        yield* audio.play('confirmed')
      }).pipe(Effect.provide(audioServiceLayer)),
    )

    await vi.runAllTimersAsync()
    await runPromise

    expect(toneMockState.startCount).toBe(2)
    expect(toneMockState.triggered.map(entry => entry.notes)).toEqual([
      'G5',
      'C4',
      'E4',
      'G4',
    ])
  })

  test('unlocks synchronously on native pointerdown and resumes suspended context inside play', async () => {
    const program = Effect.gen(function* () {
      const audio = yield* AudioService
      yield* Effect.promise(
        () =>
          new Promise<void>(resolve => {
            setTimeout(resolve, 0)
          }),
      )
      yield* Effect.sync(() => {
        window.dispatchEvent(new Event('pointerdown'))
      })
      yield* Effect.sync(() => {
        expect(toneMockState.startCount).toBe(1)
      })
      yield* audio.play('click')
      yield* Effect.sync(() => {
        toneMockState.suspendContext()
      })
      yield* audio.play('confirmed')
    }).pipe(Effect.provide(audioServiceLayer))

    await Effect.runPromise(program)
    expect(toneMockState.startCount).toBe(2)
    expect(toneMockState.triggered.map(entry => entry.notes)).toEqual([
      'G5',
      'C4',
      'E4',
      'G4',
    ])
  })

  test('pitches proof steps upward when advancing and downward when stepping back', async () => {
    const program = Effect.gen(function* () {
      const audio = yield* AudioService
      yield* audio.unlockFromGesture
      yield* audio.play('step', 0)
      yield* audio.play('step', 1)
      yield* audio.play('step', 2)
      yield* audio.play('step', 3)
      yield* audio.play('step', 4)
      yield* audio.play('step', 5)
      yield* audio.play('step', 4)
      yield* audio.play('step', 3)
      yield* audio.play('step', 2)
      yield* audio.play('step', 1)
      yield* audio.play('step', 0)
    }).pipe(Effect.provide(audioServiceLayer))

    await Effect.runPromise(program)
    expect(toneMockState.triggered.map(entry => entry.notes)).toEqual([
      'C4',
      'D4',
      'E4',
      'G4',
      'A4',
      'C5',
      'A4',
      'G4',
      'E4',
      'D4',
      'C4',
    ])
  })
})

describe('isEditableTarget', () => {
  test('returns false for null and non-editable elements', () => {
    const div = document.createElement('div')
    const button = document.createElement('button')

    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget(div)).toBe(false)
    expect(isEditableTarget(button)).toBe(false)
  })

  test('returns true for input, textarea, select, and contenteditable targets', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    const editableDiv = document.createElement('div')
    editableDiv.setAttribute('contenteditable', 'true')
    const nestedSpan = document.createElement('span')
    editableDiv.appendChild(nestedSpan)
    const explicitFalse = document.createElement('div')
    explicitFalse.setAttribute('contenteditable', 'false')

    expect(isEditableTarget(input)).toBe(true)
    expect(isEditableTarget(textarea)).toBe(true)
    expect(isEditableTarget(select)).toBe(true)
    expect(isEditableTarget(editableDiv)).toBe(true)
    expect(isEditableTarget(nestedSpan)).toBe(true)
    expect(isEditableTarget(explicitFalse)).toBe(false)
  })
})

describe('hotkeyStream and audioGestureStream', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  test('maps single hotkeys, skips inputs and modifier chords, and handles 500ms g+l chord', async () => {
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

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', bubbles: true }),
    )

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'r', metaKey: true }),
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '[' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }))
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: '?', shiftKey: true }),
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }))
    await vi.advanceTimersByTimeAsync(600)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))

    await vi.advanceTimersByTimeAsync(0)
    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    input.remove()

    expect(collected).toEqual([
      Message.MovedLedgerFocus({ delta: 1 }),
      Message.MovedLedgerFocus({ delta: -1 }),
      Message.OpenedFocusedCampaign(),
      Message.ClosedOverlayOrCampaign(),
      Message.ClickedRefreshCampaigns(),
      Message.ToggledTheme(),
      Message.ToggledAudio(),
      Message.ToggledProofDrawer(),
      Message.SteppedProof({ delta: -1 }),
      Message.SteppedProof({ delta: 1 }),
      Message.ToggledShortcuts(),
      Message.ClickedCloseCampaign(),
    ])
  })

  test('MountShellEffects emits unlock/click events to audioGestureStream', async () => {
    const events: Array<'unlock' | 'click'> = []
    const shell = document.createElement('div')
    const button = document.createElement('button')
    shell.appendChild(button)
    document.body.appendChild(shell)

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const gestureFiber = yield* Stream.runForEach(
            audioGestureStream,
            event =>
              Effect.sync(() => {
                events.push(event)
              }),
          ).pipe(Effect.forkChild)
          const mountFiber = yield* MountShellEffects()
            .f(shell, Stream.empty)
            .pipe(Stream.runDrain, Effect.forkChild)
          yield* Effect.yieldNow

          window.dispatchEvent(new Event('pointerdown'))
          button.click()
          yield* Effect.yieldNow

          yield* Fiber.interrupt(mountFiber)
          yield* Fiber.interrupt(gestureFiber)
        }),
      ),
    )

    shell.remove()
    expect(events).toEqual(['unlock', 'click'])
  })
})

describe('MountHoldConfirm', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  test('triggers immediately on synthetic click and requires 1200ms hold for pointer presses', async () => {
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

    button.click()
    expect(clicks).toBe(1)

    button.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    expect(button.dataset.holding).toBe('true')
    await vi.advanceTimersByTimeAsync(400)
    button.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    button.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
    expect(button.dataset.holding).toBeUndefined()
    expect(clicks).toBe(1)

    button.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    await vi.advanceTimersByTimeAsync(1200)
    expect(clicks).toBe(2)

    button.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
      }),
    )
    button.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
    expect(clicks).toBe(2)

    const interruptPromise = Effect.runPromise(Fiber.interrupt(fiber))
    await vi.advanceTimersByTimeAsync(0)
    await interruptPromise
    button.remove()
  })
})

describe('shortcutsModalView', () => {
  test('renders nothing when closed and renders keyed rows with close button when open', () => {
    const openModel = modifyFields(testData.initialModel, {
      shortcutsOpen: () => true,
    })

    scene(
      {
        update,
        view: (model, h) => h.div([], [shortcutsModalView(model, h)]),
      },
      given(testData.initialModel),
      sceneExpect(role('dialog')).toBeAbsent(),
      given(openModel),
      sceneExpect(role('dialog', { name: 'Shortcuts' })).toExist(),
      sceneExpect(
        role('button', { name: 'Close keyboard shortcuts' }),
      ).toExist(),
      click(role('button', { name: 'Close keyboard shortcuts' })),
      sceneExpect(role('dialog')).toBeAbsent(),
    )
  })
})
