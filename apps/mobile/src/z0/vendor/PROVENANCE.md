# z0 vendor notices

The call-mode code in `apps/mobile/src/z0/` is ported from [kvnloo/dash](https://github.com/kvnloo/dash) (MIT, copyright kvnloo; see `DASH-LICENSE`), branch `feat/voice-lanes-kit` at `f4e08e86e74ba452347c9a676b2b3d0f79391631` and `staging` (`lanes-kit` @ `efa3b6c31a0df8263a8cc4f3301440074c1bac69`).

| Here                                                     | Dash source                                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `continuous-voice.ts`                                    | `app/src/lib/continuous-voice.ts` (trimmed: no typed-turn mirroring, Turbo, spoken approvals, annotation or context board)                 |
| `voice-peer.ts`                                          | `app/src/lib/voice-peer.native.ts`                                                                                                         |
| `broker-io.ts`                                           | the request wiring in `app/src/components/ContinuousVoiceRoot.tsx`, against the z0live broker contract directly (no Dash bridge bootstrap) |
| `voice-lanes.ts`, `z0live-lanes.ts`                      | `app/src/lib/voice-lanes.ts`, `shared/z0live-lanes.ts` (types + broker `/v1/lanes/status` parser)                                          |
| `voice-phase.ts`, `voice-orb.ts`, `orb-phase.ts`         | same names under `app/src/lib/`                                                                                                            |
| `orb-style.ts`, `voice-lanes-host.ts`                    | `app/src/store/orb-style.ts`, `app/src/lib/voice-lanes-host.ts`                                                                            |
| `AgentOrb.tsx`, `OrbMotion.tsx`, `VoiceLanesSurface.tsx` | `app/src/components/`                                                                                                                      |
| `vendor/lanes-kit/*`                                     | `app/src/vendor/lanes-kit/{kit-html.generated.ts,options.generated.ts}` (kvnloo/lanes-kit@efa3b6c3)                                        |

Retained vendor notices, copied unchanged:

- `ElevenLabsOrb.NOTICE.md`: the WebGL orb Dash can render. Not ported; `lanes-kit` (`VoiceLanesSurface`) is default with dotted `AgentOrb` fallback.
- `lanes-kit.LICENSE`, `lanes-kit.LICENSE.jarvis-orb`: licenses for the bundled `lanes-kit` WebView visualizer (`vendor/lanes-kit/`).
