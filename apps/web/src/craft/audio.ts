import { Clock, Context, Effect, Layer } from 'effect'

type ToneModule = typeof import('tone')
type TonePolySynth = InstanceType<ToneModule['PolySynth']>
type ToneReverb = InstanceType<ToneModule['Reverb']>
type ToneVolume = InstanceType<ToneModule['Volume']>

/** Major pentatonic pitch classes used for harmonious concurrent cues. */
export const PENTATONIC_SCALE = ['C', 'D', 'E', 'G', 'A'] as const

const BASE_OCTAVE = 3
const WALK_MIN_OCTAVE = 4
const WALK_MAX_OCTAVE = 6
const WALK_SPAN =
  (WALK_MAX_OCTAVE - WALK_MIN_OCTAVE + 1) * PENTATONIC_SCALE.length
const WALK_MAX_INDEX = WALK_SPAN - 1
const WALK_DELTAS = [1, 2, -1, 1, -2, 2, 1, -1] as const

const DEFAULT_VOLUME = 0.72
const UI_VOLUME_SCALE = 0.7
const CHORD_WINDOW_MS = 100
const CLICK_DEBOUNCE_MS = 150
const ERROR_DEBOUNCE_MS = 200
const MUTE_TAILS_MS = 260

/**
 * Maps a normalized linear gain `[0..1]` onto decibels (`-Infinity` at `0`, `-40..0 dB` otherwise).
 * @param volume Normalized volume level.
 */
export const volumeToDecibels = (volume: number): number =>
  Number.isNaN(volume) || volume <= 0
    ? -Infinity
    : -40 + Math.min(1, volume) * 40

/**
 * Picks the next ascending pentatonic pitch for overlapping triggers inside a chord window.
 * @param recentCount Number of recent overlapping triggers.
 * @param baseOctave Starting octave for index 0.
 */
export const nextPentatonicNote = (
  recentCount: number,
  baseOctave = BASE_OCTAVE,
): string => {
  const index = Math.max(0, Math.floor(recentCount))
  const degree = PENTATONIC_SCALE[index % PENTATONIC_SCALE.length] ?? 'C'
  const octave =
    Math.trunc(baseOctave) + Math.floor(index / PENTATONIC_SCALE.length)
  return `${degree}${octave}`
}

/**
 * Returns a C major triad (`C-E-G`) at the requested octave.
 * @param rootOctave Octave number for the triad.
 */
export const confirmTriadNotes = (rootOctave = 4): ReadonlyArray<string> => {
  const octave = Math.trunc(rootOctave)
  return [`C${octave}`, `E${octave}`, `G${octave}`]
}

/**
 * Advances a melodic walk bounded strictly within octaves 4 through 6.
 * @param currentIndex Current pentatonic step index in `0..14`.
 * @param stepDelta Signed pentatonic degree offset.
 */
export const boundedWalkNote = (
  currentIndex: number,
  stepDelta: number,
): { readonly index: number; readonly note: string } => {
  const clamped = Math.max(
    0,
    Math.min(WALK_MAX_INDEX, Math.trunc(currentIndex) + Math.trunc(stepDelta)),
  )
  const degree = PENTATONIC_SCALE[clamped % PENTATONIC_SCALE.length] ?? 'C'
  const octave = WALK_MIN_OCTAVE + Math.floor(clamped / PENTATONIC_SCALE.length)
  return {
    index: clamped,
    note: `${degree}${octave}`,
  }
}

/** Semantic audio cue names emitted by Milestone interactions and transitions. */
export type AudioCue =
  | 'click'
  | 'signing'
  | 'confirmed'
  | 'error'
  | 'step'
  | 'mute'
  | 'unmute'
  | 'tallyBalanced'

/** Procedural Web Audio service guarded by browser autoplay rules. */
export interface AudioService {
  readonly play: (cue: AudioCue, stepIndex?: number) => Effect.Effect<void>
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  readonly unlockFromGesture: Effect.Effect<void>
}

/** Effect service tag for Milestone procedural Web Audio feedback. */
export const AudioService = Context.Service<AudioService>('AudioService')

type SynthGraphKey = 'volume' | 'reverb' | 'synth'

interface SynthNodeEntry {
  readonly key: SynthGraphKey
  readonly to: 'output' | SynthGraphKey
  readonly dispose: () => void
}

interface ToneGraph {
  readonly tone: ToneModule
  readonly volume: ToneVolume
  readonly reverb: ToneReverb
  readonly synth: TonePolySynth
  readonly nodes: ReadonlyArray<SynthNodeEntry>
}

const buildSynthGraph = (tone: ToneModule, enabled: boolean): ToneGraph => {
  const volume = new tone.Volume(
    volumeToDecibels(enabled ? DEFAULT_VOLUME : 0),
  ).toDestination()
  const reverb = new tone.Reverb({ decay: 2.5, wet: 0.3 }).connect(volume)
  const synth = new tone.PolySynth(tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: {
      attack: 0.005,
      decay: 0.14,
      sustain: 0.06,
      release: 0.25,
    },
  }).connect(reverb)

  const nodes: ReadonlyArray<SynthNodeEntry> = [
    { key: 'volume', to: 'output', dispose: () => volume.dispose() },
    { key: 'reverb', to: 'volume', dispose: () => reverb.dispose() },
    { key: 'synth', to: 'reverb', dispose: () => synth.dispose() },
  ]

  return { tone, volume, reverb, synth, nodes }
}

const disposeSynthGraphBestEffort = (graph: ToneGraph): void => {
  const reversed = [...graph.nodes].reverse()
  reversed.forEach(entry => {
    try {
      entry.dispose()
    } catch {
      // Disposal is best effort because the audio context can already be closed.
    }
  })
}

const createAudioController = (): {
  readonly service: AudioService
  readonly dispose: () => void
} => {
  let disposed = false
  let enabled = true
  let gestureReceived = false
  let loadedTone: ToneModule | null = null
  let toneLoadPromise: Promise<ToneModule | null> | null = null
  let graph: ToneGraph | null = null
  let initPromise: Promise<ToneGraph | null> | null = null
  let lastClickMs = 0
  let lastErrorMs = 0
  let chordTriggerCount = 0
  let chordWindowTimer: ReturnType<typeof setTimeout> | null = null
  let muteHoldTimer: ReturnType<typeof setTimeout> | null = null
  let walkIndex = 0
  let walkCursor = 0

  const preloadTone = (): Promise<ToneModule | null> => {
    if (loadedTone !== null) {
      return Promise.resolve(loadedTone)
    }
    if (toneLoadPromise !== null) {
      return toneLoadPromise
    }
    const pending = import('tone')
      .then(tone => {
        if (!disposed) {
          loadedTone = tone
        }
        return disposed ? null : tone
      })
      .catch(() => null)
    toneLoadPromise = pending
    return pending
  }

  const clearTimers = () => {
    if (chordWindowTimer !== null) {
      clearTimeout(chordWindowTimer)
      chordWindowTimer = null
    }
    if (muteHoldTimer !== null) {
      clearTimeout(muteHoldTimer)
      muteHoldTimer = null
    }
  }

  const syncVolumeNode = (activeGraph: ToneGraph, isEnabled: boolean): void => {
    activeGraph.volume.volume.value = volumeToDecibels(
      isEnabled ? DEFAULT_VOLUME : 0,
    )
  }

  const ensureGraph = async (): Promise<ToneGraph | null> => {
    if (disposed || !gestureReceived || typeof window === 'undefined') {
      return null
    }
    if (graph !== null && graph.tone.getContext().state === 'running') {
      return graph
    }
    if (initPromise !== null) {
      return initPromise
    }

    const pending = (async (): Promise<ToneGraph | null> => {
      try {
        if (graph !== null) {
          if (graph.tone.getContext().state !== 'running') {
            await graph.tone.start()
          }
          return disposed ? null : graph
        }

        const tone = loadedTone ?? (await preloadTone())
        if (disposed || tone === null) {
          return null
        }
        if (tone.getContext().state !== 'running') {
          await tone.start()
        }
        if (disposed) {
          return null
        }
        const created = buildSynthGraph(tone, enabled)
        await created.reverb.ready
        if (disposed) {
          disposeSynthGraphBestEffort(created)
          return null
        }
        syncVolumeNode(created, enabled)
        graph = created
        return created
      } catch {
        return null
      }
    })()

    initPromise = pending
    void pending.finally(() => {
      if (initPromise === pending) {
        initPromise = null
      }
    })
    return pending
  }

  const onDirectUserGesture = (): void => {
    if (disposed) {
      return
    }
    gestureReceived = true
    if (loadedTone !== null && loadedTone.getContext().state !== 'running') {
      void loadedTone.start().catch(() => {})
    }
    void ensureGraph()
  }

  if (typeof window !== 'undefined') {
    void preloadTone()
    window.addEventListener('pointerdown', onDirectUserGesture, {
      capture: true,
      passive: true,
    })
    window.addEventListener('touchstart', onDirectUserGesture, {
      capture: true,
      passive: true,
    })
    window.addEventListener('keydown', onDirectUserGesture, { capture: true })
  }

  const playCueOnGraph = (
    activeGraph: ToneGraph,
    cue: AudioCue,
    nowMs: number,
    stepIndex?: number,
  ): void => {
    if (disposed) {
      return
    }
    const audioNow = activeGraph.tone.now()
    const { synth } = activeGraph

    if (cue === 'mute' || cue === 'unmute') {
      if (muteHoldTimer !== null) {
        clearTimeout(muteHoldTimer)
        muteHoldTimer = null
      }
      syncVolumeNode(activeGraph, true)
      const notes = cue === 'mute' ? ['E5', 'C5'] : ['C5', 'E5']
      notes.forEach((note, index) => {
        synth.triggerAttackRelease(
          note,
          '32n',
          audioNow + index * 0.08,
          0.35 * UI_VOLUME_SCALE,
        )
      })
      if (cue === 'mute') {
        muteHoldTimer = setTimeout(() => {
          muteHoldTimer = null
          if (!disposed && !enabled && graph !== null) {
            syncVolumeNode(graph, false)
          }
        }, MUTE_TAILS_MS)
      }
      return
    }

    if (!enabled) {
      return
    }

    if (cue === 'click') {
      if (nowMs - lastClickMs < CLICK_DEBOUNCE_MS) {
        return
      }
      lastClickMs = nowMs
      synth.triggerAttackRelease('G5', '32n', audioNow, 0.25 * UI_VOLUME_SCALE)
      return
    }

    if (cue === 'signing') {
      const note = nextPentatonicNote(chordTriggerCount, BASE_OCTAVE)
      chordTriggerCount += 1
      if (chordWindowTimer !== null) {
        clearTimeout(chordWindowTimer)
      }
      chordWindowTimer = setTimeout(() => {
        chordWindowTimer = null
        chordTriggerCount = 0
      }, CHORD_WINDOW_MS)
      synth.triggerAttackRelease(note, '16n', audioNow, 0.38)
      return
    }

    if (cue === 'confirmed') {
      const triad = confirmTriadNotes(4)
      triad.forEach((note, index) => {
        synth.triggerAttackRelease(note, '8n', audioNow + index * 0.055, 0.45)
      })
      return
    }

    if (cue === 'error') {
      if (nowMs - lastErrorMs < ERROR_DEBOUNCE_MS) {
        return
      }
      lastErrorMs = nowMs
      synth.triggerAttackRelease('Eb3', '16n', audioNow, 0.4)
      synth.triggerAttackRelease('C3', '8n', audioNow + 0.07, 0.36)
      return
    }

    if (cue === 'step') {
      if (stepIndex !== undefined) {
        const target = boundedWalkNote(stepIndex, 0)
        walkIndex = target.index
        synth.triggerAttackRelease(
          target.note,
          '32n',
          audioNow,
          0.3 * UI_VOLUME_SCALE,
        )
        return
      }
      const rawDelta = WALK_DELTAS[walkCursor % WALK_DELTAS.length] ?? 1
      walkCursor += 1
      const candidate = boundedWalkNote(walkIndex, rawDelta)
      const next =
        candidate.index === walkIndex
          ? boundedWalkNote(walkIndex, -rawDelta)
          : candidate
      walkIndex = next.index
      synth.triggerAttackRelease(
        next.note,
        '32n',
        audioNow,
        0.3 * UI_VOLUME_SCALE,
      )
      return
    }

    if (cue === 'tallyBalanced') {
      synth.triggerAttackRelease('G4', '16n', audioNow, 0.28 * UI_VOLUME_SCALE)
      synth.triggerAttackRelease(
        'D5',
        '16n',
        audioNow + 0.05,
        0.28 * UI_VOLUME_SCALE,
      )
    }
  }

  const unlockFromGesture: AudioService['unlockFromGesture'] = Effect.sync(
    () => {
      if (!disposed) {
        gestureReceived = true
      }
    },
  ).pipe(
    Effect.flatMap(() =>
      Effect.tryPromise({
        try: () => ensureGraph(),
        catch: () => 'audio-unlock-unavailable',
      }),
    ),
    Effect.asVoid,
    Effect.catch(() => Effect.void),
  )

  const play: AudioService['play'] = (cue, stepIndex) =>
    Effect.suspend(() => {
      if (disposed || !gestureReceived) {
        return Effect.void
      }
      if (!enabled && cue !== 'mute' && cue !== 'unmute') {
        return Effect.void
      }
      if (graph !== null && graph.tone.getContext().state === 'running') {
        const readyGraph = graph
        return Clock.currentTimeMillis.pipe(
          Effect.flatMap(nowMs =>
            Effect.sync(() => {
              playCueOnGraph(readyGraph, cue, nowMs, stepIndex)
            }),
          ),
        )
      }
      return Effect.tryPromise({
        try: () => ensureGraph(),
        catch: () => 'audio-init-unavailable',
      }).pipe(
        Effect.flatMap(loadedGraph =>
          loadedGraph === null
            ? Effect.void
            : Clock.currentTimeMillis.pipe(
                Effect.flatMap(nowMs =>
                  Effect.sync(() => {
                    playCueOnGraph(loadedGraph, cue, nowMs, stepIndex)
                  }),
                ),
              ),
        ),
        Effect.catch(() => Effect.void),
      )
    })

  const setEnabled: AudioService['setEnabled'] = nextEnabled =>
    Effect.sync(() => {
      enabled = nextEnabled
      if (graph !== null) {
        if (!nextEnabled && muteHoldTimer !== null) {
          return
        }
        syncVolumeNode(graph, nextEnabled)
      }
    })

  const dispose = (): void => {
    disposed = true
    clearTimers()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', onDirectUserGesture, {
        capture: true,
      })
      window.removeEventListener('touchstart', onDirectUserGesture, {
        capture: true,
      })
      window.removeEventListener('keydown', onDirectUserGesture, {
        capture: true,
      })
    }
    if (graph !== null) {
      disposeSynthGraphBestEffort(graph)
      graph = null
    }
  }

  return {
    service: {
      play,
      setEnabled,
      unlockFromGesture,
    },
    dispose,
  }
}

/** Scoped Layer managing the procedural Tone.js synth graph lifecycle. */
export const audioServiceLayer: Layer.Layer<AudioService> = Layer.effect(
  AudioService,
  Effect.acquireRelease(
    Effect.sync(() => createAudioController()),
    controller => Effect.sync(() => controller.dispose()),
  ).pipe(Effect.map(controller => controller.service)),
)
