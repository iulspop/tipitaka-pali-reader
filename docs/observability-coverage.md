# Manual measurement coverage · TPR Web

23 December 2026 UTC · Engineering · Evidence is recorded per reader build. The table tracks the current source contract. Local evidence covers the named path. Each open issue needs separate evidence on the release being reviewed.

All timed journeys use trace, interaction, span, event, release, phase and receipt time. Look for exactly one terminal outcome per start. Missing finishes, duplicate IDs and conflicting outcomes are separate reconciliation counts. Points document an action without implying completion. Intake applies the field allowlist in `contracts/events.mjs`. Never send text, search terms, clipboard contents, URLs or private feedback in these events.

| Question | Manual entry point | Event | Decision fields and outcome | Dashboard measure | Local check and open issue |
|---|---|---|---|---|---|
| Did the quick search index load? | tools/reader_cloud/home.js | home.search_ready | ready point | Startup | home_test.cjs |
| Were results shown? | tools/reader_cloud/home.js | home.matches | paint point | Startup | home_test.cjs |
| Did the reader acknowledge a search? | tools/reader_cloud/home.js | home.action | action point | Startup | home_test.cjs |
| Did full search take over? | tools/reader_cloud/home.js | home.fallback | error_code | Startup | Corrupt title index fixture |
| Did Flutter take over? | tools/reader_cloud/reading_preview.js | preview.handoff | duration_ms | Preview | automatic_handoff_test.cjs |
| Did a preview interaction complete? | tools/reader_cloud/reading_preview.js | preview.intent | duration_ms | Preview | automatic_handoff_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_1 | 1 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_2 | 2 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_3 | 3 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_4 | 4 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_5 | 5 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_6 | 6 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_7 | 7 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_8 | 8 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_9 | 9 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_10 | 10 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_11 | 11 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_12 | 12 reads | Preview | volume_windows_test.cjs |
| How many packs were read? | tools/reader_cloud/reading_preview.js | preview.packs_over | Over 12 reads | Preview | volume_windows_test.cjs |
| Did the preview appear? | tools/reader_cloud/reading_preview.js | preview.paint | duration_ms, paint point | Reading trace | journey.cjs preview. A paint alone cannot establish readiness |
| Did startup finish? | tools/observability/reader.js | reader.start | duration_ms, success or failure | Overview startup | preview-handoff.mjs on 4dee3f988b75cd79 checks support script failure, scroll cancellation and keyboard retry with reporting on and off. Physical upgrades pending |
| Which library path led to an open? | lib/reader/discovery.dart | library.navigate | library_action, step and backtrack points | Reading discovery | journey.cjs library. Device failures pending |
| Did the document load? | lib/reader/workspace.dart | document.open | entry_point, duration_ms, success, cancel or failure | Reading opens | journey.cjs library. Repeat offline on device |
| Which tab, Choose for me or bookmark action worked? | lib/observability/operation.dart | workspace.action | action, outcome | Reading actions and engaged days | journey.cjs tabs and growth.test.mjs. bookmark.cjs verified save, reload, removal, undo, reopen and daily reconciliation in local build 95976cdc13f23961 with reporting on and off. Heading-only bookmark action unavailable |
| Did submitted search complete? | lib/observability/operation.dart | search.execute | search_mode, search_scope, result_bucket, duration_ms | Reading search | journey.cjs search and retry. Local 375 and 1280 px tests cover concurrent index failures and recovery in ca25b577940afbe3. Empty results can succeed |
| Did the reader choose a result? | tools/observability/reader.js | search.open_result | linked span, rank_bucket, point | Reading search attribution | observability.test.mjs cutoff test. Compare document outcome separately |
| Did they reformulate? | tools/observability/reader.js | search.resubmit | linked span, point | Reading search attribution | observability.test.mjs expired token test |
| Did lookup find a word? | lib/reader/tools.dart | dictionary.lookup | lookup_strategy, local_readiness, outcome | Reading lookup | journey.cjs selection. selection-recovery.mjs --lookup on 70236cf03a9788fb verifies a failed shard and successful retry in touch-emulated Chrome, including opt-out. Physical phone checks pending |
| Clip editor | tools/sharing/client.js | clip.editor | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip publish | tools/sharing/client.js | clip.publish | Outcome and bounded error_code on failure | Sharing and clips | editor.test.mjs checks stale, denied, capacity, unavailable and success through isolated intake and growth. Physical devices pending. |
| Clip share | tools/sharing/client.js | clip.share | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip fallback | tools/sharing/client.js | clip.fallback | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip landing | tools/sharing/client.js | clip.landing | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip eligible | tools/observability/reader.js | clip.eligible | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip play | tools/sharing/client.js | clip.play | First explicit start request before progress, entry_point=play. Legacy events without a marker are excluded from the tap rate. | Sharing and clips | Private pilot fixture, device verification pending |
| Clip started | tools/sharing/client.js | clip.started | First visible advance, entry_point=direct for autoplay or play following a request. | Sharing and clips | Private pilot fixture, device verification pending |
| Clip error | tools/sharing/client.js | clip.error | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip engaged | tools/sharing/client.js | clip.engaged | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip complete | tools/sharing/client.js | clip.complete | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Clip continue | tools/sharing/client.js | clip.continue | First Read in context tap per visible visit | Sharing and clips | check-context.mjs follows an immediate tap or Enter. browser-identity.test.mjs verifies a single flush before pagehide and respects opt-out. |
| Clip context | tools/observability/reader.js | clip.context | Independent reader arrival | Sharing and clips | check-context.mjs checks one arrival across HTML and Flutter, no duplicate share.landing, real session associations and isolated growth counts. |
| Clip reshare | tools/sharing/client.js | clip.reshare | Bounded clip event | Sharing and clips | Private pilot fixture, device verification pending |
| Did a selected action work? | lib/reader/tools.dart | selection.action | action, input_kind, selection_kind, outcome | Reading actions and sharing | journey.cjs selection. selection-recovery.mjs verified offline keyboard and touch copy plus a touch share cancelled by a Web Share stub on 95dea86fcbaafdce. Physical OS share sheet unverified |
| Did a share lead to another visit? | tools/observability/reader.js | share.landing | session point | Overview sharing | growth.test.mjs. Recipient identity intentionally excluded |
| How long was the reader active? | tools/observability/reader.js | reader.active | active_ms, visibility, bounded intervals | Overview engagement | growth.test.mjs overlapping tabs |
| Did Play or Read from here advance? | lib/reader/tools.dart | narration.start | entry_point, requested_voice, delivered_voice, cache_layer, freshness, script, decode_ms, success or fallback | Audio start and cached start | narration_store_test.dart covers Opus and PCM from a network asset and verified local replay with decode timing. A current Kannada manifest with a gap selects a legacy Roman passage. Unverified offline copies omit the source. First tap on device pending |
| Did playback continue? | tools/observability/reader.js | narration.window | intended_ms, advanced_ms, stalled_ms, window_end | Audio continuity | browser.mjs --release --transport on fb802df8d06ef08b verifies pause, explicit Play, seek, automatic restart and stop in Chromium and WebKit. Physical resume pending |
| How much background time was observed? | tools/observability/reader.js | narration.hidden | duration_ms, completed intervals only | Audio hidden time | observability.test.mjs continuity and browser.mjs --background on 5b11ecc758bfacc6 link simulated hidden intervals to Play and Read from here in WebKit and Chromium. Killed browsers remain unknown |
| Was cached audio available? | tools/audio/worker.mjs | audio.resolve | freshness, script, outcome | Audio trace | worker.test.mjs verifies the primary manifest offered for current Kannada, legacy Roman and rollback to current Roman. Compare with narration.start for the selected opening passage |
| Did admission succeed? | tools/audio/worker.mjs | audio.admit | job_ref, outcome | Audio trace | shared-job.mjs and worker.test.mjs. Each of 100 traces retained one admission through the delayed retry |
| Did the provider answer? | tools/audio/worker.mjs | generation.attempt | job_ref, outcome | Audio service stages | shared-job.mjs fake provider. Immediate success and 429 followed by success passed |
| Was the job charged once? | tools/audio/pool.mjs | generation.settled | job_ref, settlement point | Audio spend | shared-job.mjs and pool.test.mjs. One reported job after replay and delayed retry, including a separate restart exercise. Compare actual provider ledger separately |
| Was audio encoded? | tools/audio/worker.mjs | audio.encode | codec, outcome | Audio trace | shared-job.mjs verified Opus publication on each trace. worker.test.mjs covers queue rejection, missing master and failed storage reads. observability.test.mjs checks dashboard counts after replay. Live release pending |
| Was an artifact published? | tools/audio/worker.mjs | audio.publish | job_ref, outcome | Audio trace | shared-job.mjs verified PCM publication on each trace. worker.test.mjs verified skipped assembly with missing pieces and failure on storage outage |
| Was audio delivered? | tools/audio/worker.mjs | audio.deliver | cache_layer, outcome, duration_ms | Audio trace | shared-job.mjs checks 100 linked deliveries from R2 and edge cache. narration_store_test.dart checks revocation during lookup, other hosts and rejected request headers. browser.mjs --release --dashboard checks the owner timeline for Play, Read from here and a browser denial after successful delivery |
| Did the queue progress? | tools/audio/pool.mjs | document.completion | job state transition | Audio queue | completion.test.mjs. Three sections reached ready after a 429 with 1,000 duplicate requests and three reported costs |
| Did the reader receive confirmation? | web/conversation.js | feedback.send | duration_ms, outcome, unconfirmed retry | Feedback delivery | feedback.mjs Chrome and WebKit retry, edit, revocation and outage passed locally. Signed-in conversation pending |
| Did the service persist it? | tools/feedback/worker.mjs | feedback.delivery | linked trace, outcome | Feedback service trace | observability.test.mjs conflicting write. feedback.mjs image replay and linked delivery passed locally |
| Which release changed? | tools/observability/ingest/worker.mjs | release.published | release, deployment point | Admin releases | observability.test.mjs rollback comparison. Release pipeline pending |
| Is collection working? | tools/observability/ingest/worker.mjs | telemetry.probe | event ID, scheduled and visible times | Admin health | observability.test.mjs scheduler gaps. Seven real days pending |

Run `node --test tools/observability/coverage.test.mjs` to catch missing event families or renamed source locations. This checks the index only. Exercise the named journeys separately. In particular, verify cross-tab revocation in `fixtures/consent.mjs`, independent switches in `ingest/consent.test.mjs`, and preservation of reading and cached playback during collector failure before device sign-off.
