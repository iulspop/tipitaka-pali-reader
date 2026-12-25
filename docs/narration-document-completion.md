# Whole-document narration

Implemented locally · Production rollout pending · Web reader and shared Cloudflare audio service

**Pressing Play on a cloud narration requests a complete recording of that reader document.** Playback can begin immediately from any available passage. Once the service acknowledges the request, closing the reader leaves the job intact. Ready means every passage can play without another synthesis request. Network latency still applies.

A reader who starts midway through *A Chanting Guide* should be able to leave after a few seconds, return when it is ready and jump anywhere in that guide. Starting the Dhammapada’s Chapter of Pairs should queue that chapter alone.

## 1. Define and measure a complete document

- [x] Use the reader’s existing AudioPlan ID and the target generation version as the durable job key. The ID identifies the exact text edition. Keep a stable library reference for tracking later revisions. Playback language, user, device and starting passage do not create additional jobs.
- [x] Verify document boundaries against reader navigation and the narration catalog. Include the guide, individual Dhammapada chapters, front matter, a short sutta and a long discourse. Internal provider batches called chapters in tools/audio/catalog.mjs are size-based splits.
- [x] Derive the required passage groups from the authorized catalog. Count a group once, regardless of alternate takes. Track generated, published and playable groups separately. Verify required audio, timings, language maps and the default Opus delivery files before marking ready.
- [x] Produce a read-only baseline of complete, partial, legacy-only and missing documents, grouped by collection. Show estimated remaining characters and credits separately from actual billed credits. Separate canonical texts from other works, including chanting guides.

**Exit check.** Every fixture has an expected group count. A missing final group, absent delivery file or broken timing map prevents a ready result. No provider calls.

## 2. Persist a single request for the entire document

- [x] Add durable document records to the existing CapacityPool SQLite store. Persist edition, version, state, initial position, progress cursor, timestamps, retry time and blocker. Keep short-lived provider jobs and listener leases separate.
- [x] Send a foreground request when the reader explicitly starts cloud playback, including starts from a current partial cache, a legacy recording or a local copy while online. Also register foreground cold starts on the Worker. Validate the catalog ID, group and target server-side. Accept no client-supplied synthesis text.
- [x] Acknowledge only after durable insertion or confirmation of an existing job. Start playback in parallel. Retry unacknowledged requests idempotently while online. Show queued only after acknowledgement. Fully ready documents are a no-op.
- [x] Exclude browsing, availability checks, speculative prefetch, device speech, offline listening and downloads. Apply existing admission and abuse controls before accepting work. Track the potential cost of queued documents without adding a daily cap.
- [x] Fold pending passage upgrades into their corresponding document jobs, preserving pauses, retries and billing holds. Retain compatibility with in-flight tickets and older clients. Existing partial recordings with no demand stay idle.

**Exit check.** A thousand listeners starting at different positions produce one document job. Closing every tab after acknowledgement and restarting the Worker leaves that job recoverable.

## 3. Finish documents in the background

- [x] Replace the 12-group completion boundary in tools/audio/worker.mjs with a resumable scan of all groups. Keep each planning step bounded. Serve the requested passage and immediate lookahead first, then fill every remaining gap, including earlier sections.
- [x] Preserve existing short-work generation, natural batch boundaries, oversized passage handling, exact-text reuse and provider settings. Reserve group ranges before submission so overlapping foreground and background requests join existing work. Promote waiting work when a reader jumps.
- [x] Use the existing five-call account ceiling. Start with one shared background slot. Prioritize playback stalls and starts, then playback lookahead, then first-time document completion, then version upgrades. Rotate after each batch and age waiting jobs to prevent starvation when capacity exists.
- [x] Continue independently of listener heartbeats. Persist each successful batch before advancing. Reconcile against verified manifests after restarts. Use alarms and backoff for recoverable failures. Hold on exhausted credits or uncertain charges. Retry publication and encoding from saved masters without resubmitting paid text.
- [x] Keep separate controls for pausing all background work and pausing upgrades alone. An explicit operator pause must survive deployment.

**Exit check.** Start in the middle of a long guide, seek twice and disconnect. Under the mock provider the queue finishes both ends, no range is billed twice, and the service never exceeds five concurrent calls.

## 4. Publish and upgrade safely

- [x] For first recordings, expose completed passages progressively. Maintain a separate completion marker referencing the verified immutable manifest. A document can play while incomplete.
- [x] For upgrades, stage replacements while keeping the last complete compatible recording available. Promote the new document atomically after verification using the existing conditional R2 writes. Pin ongoing sessions to their chosen recording. A later session sees the promoted version.
- [x] Where only a partial older recording exists, serve matching old groups and fill gaps from verified new groups. Never label this mixed state fully upgraded. Reuse only matching text and compatible settings across translation changes.
- [x] Recheck the catalog edition and rollout target before claims and promotion. Supersede stale jobs and preserve valid finished assets. A new edition is eligible on its own playback request. Rollback must work during generation and after promotion.
- [x] Define a versioned download manifest with asset hashes, ordering, timing references and total bytes. Future offline storage can save and verify this snapshot. Offline UI and automatic downloads remain deferred.

**Exit check.** A changed translation, a rollback or an interrupted upload cannot promote incomplete or incorrect audio. A ready document plays every group with the provider disabled.

## 5. Make the promise visible

- [x] Show a quiet status in the player details. Use “Queued”, “Recording · 42 of 130 passages”, “Ready”, “Updating” and “Waiting to resume”. Keep immediate playback buffering separate. Show “You can close TPR while recording continues” after acknowledgement. Avoid completion estimates until throughput is measured.
- [x] Provide a read-only status endpoint. Refresh only while relevant, with backoff, and avoid scanning the whole library per poll.
- [x] Extend the narration dashboard with queue age, progress, blocked jobs, remaining work, costs, current and legacy coverage, and pause, resume and safe retry actions. Show recorded hours separately from estimated hours. Track how often a ready document later needs synthesis.
- [x] Keep background completion costs separate from interactive generation and version upgrades. Measure time to first audio, stalls and foreground queue waits against the existing baseline.

**Exit check.** Reader and dashboard agree after a refresh. A person can tell whether it is safe to leave, whether narration is playable now and whether the whole document is ready.

## 6. Verify and roll out

- [x] Run isolated tests with outbound provider access blocked, fake credentials and simulated billing. Replay 10,000 listeners at 20% initial cache hits and a fully populated legacy cache. Include duplicate requests, seeks, tab closure, queue redelivery, provider outages, credit exhaustion, deployment restarts, translation changes and rollback.
- [x] Compare foreground waits, abandonment and stalls against the same workload with completion disabled. Verify bounded planning, fair progress under spare capacity, no duplicate paid ranges and zero false ready states.
- [ ] Deploy additive schema, read-only inventory and status first. Run the planner in observation mode with background submissions disabled. Estimate the additional credits from real demand.
- [ ] Pilot a short sutta, one Dhammapada chapter and one long guide. Use fixtures for testing. Any live generation is a separate production rollout decision. Expand to all requested documents after verifying playback, completion and cost. No automatic corpus-wide backfill.
- [ ] If playback or billing regresses, pause background submissions, retain durable jobs and published assets, and revert the active version if needed. Reconcile outstanding claims before resuming.

**Release gate.** The long guide finishes without an open client, all its sections are immediately available for playback afterward, and a second listener causes zero extra synthesis. No live provider calls are needed to prove this in the test environment.


## Local verification record

The catalog dry run began in the middle and simulated two seeks, then
completed the document with no further listening. The Dhammayut guide
covered 801 groups in 193 planned batches, the Chapter of Pairs 18 in
four, SN 1.1 seven in one, and DN 1 422 in 68. These runs verified
coverage with real text. A separate synthetic integration test exercised
the queue, publication, encoding and verification with a mock provider.

The saved pre-upgrade snapshot contained 58 Roman editions, 50 with all
master groups and eight with partial coverage. This is a historical
baseline, not a fresh inventory. The exported canonical catalog had
70,401,285 remaining source characters before conversion, reuse or
replacement of existing recordings. Credits depend on the billed script
and rate.

Under 10,000 simulated arrivals with 20% initial reuse, five slots and
60 seconds of patience, the baseline had 3,120 abandonments. The first
background policy had 3,234. Reserving two seats reduced this to 3,139,
with 25 extra background calls during the day. This is a deliberate
saturation test with every title distinct and one unfinished batch per
title. It indicates that sustained cold traffic can outpace completion.
Compare actual waits and queue growth during the pilot before broadening it.

See the whole-document section of the [audio operations guide](../tools/audio/README.md)
for the rollout switches, pause behavior and reproducible local commands.
