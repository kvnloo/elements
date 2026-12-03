# z0 vendor notices

The call-mode code in `apps/mobile/src/z0/` is ported from [kvnloo/dash](https://github.com/kvnloo/dash) (MIT, copyright kvnloo; see `DASH-LICENSE`), branch `feat/voice-lanes-kit` at `f4e08e86e74ba452347c9a676b2b3d0f79391631`.

| Here                                             | Dash source                                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `continuous-voice.ts`                            | `app/src/lib/continuous-voice.ts` (trimmed: no typed-turn mirroring, Turbo, spoken approvals, annotation or context board)                 |
| `voice-peer.ts`                                  | `app/src/lib/voice-peer.native.ts`                                                                                                         |
| `broker-io.ts`                                   | the request wiring in `app/src/components/ContinuousVoiceRoot.tsx`, against the z0live broker contract directly (no Dash bridge bootstrap) |
| `voice-lanes.ts`, `z0live-lanes.ts`              | `app/src/lib/voice-lanes.ts`, `shared/z0live-lanes.ts` (types only)                                                                        |
| `voice-phase.ts`, `voice-orb.ts`, `orb-phase.ts` | same names under `app/src/lib/`                                                                                                            |
| `AgentOrb.tsx`, `OrbMotion.tsx`                  | `app/src/components/`                                                                                                                      |

Retained vendor notices, copied unchanged:

- `ElevenLabsOrb.NOTICE.md`: the WebGL orb Dash can render. Not ported in v1; the dotted `AgentOrb` is used.
- `lanes-kit.LICENSE`, `lanes-kit.LICENSE.jarvis-orb`: the lanes-kit visualizer (`app/src/vendor/lanes-kit/`). Its 221 KB generated WebView bundle is not ported in v1; lanes show as chips.
