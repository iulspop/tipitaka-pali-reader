# TPR web · Faster returns and readable links

22 December 2026 · Second performance milestone

## What a reader should experience

Open a shared link and start reading the correct passage. Return tomorrow and resume at the same line promptly. Keep the reader usable through an interrupted update. Measure the time to readable text separately from the time to a working word lookup.

## Where the time goes

The first milestone cut the local Chromium home screen p75 from 57.42 to 40.01 seconds at 1.6 Mbps. Warm p75 was 3.65 seconds. Four runs per variant give a direction, not a field estimate. A direct link needs its own baseline.

The normal web build sent 7.16 MB before home. At 1.6 Mbps that alone requires at least 35.8 seconds, and at 256 kbps at least 224 seconds. Request reordering can remove idle time but cannot overcome this limit. The normal warm trace fetched the 478 KB manifest again. That costs at least 2.39 seconds at 1.6 Mbps when transferred in full. Check actual CDN revalidation before drawing conclusions about production.

## Ranked experiments

Scores from 1 to 5 are engineering estimates. Higher impact is better. Higher effort and risk require more work. Rank reflects the order to run after instrumenting the control.

| Rank | Experiment | Return impact | First visit impact | Effort | Risk |
|---|---|---:|---:|---:|---:|
| 1 | Reuse a verified corpus on return | 5 | 1 | 2 | 3 |
| 2 | Defer dictionary font and chanting bodies when unused | 1 | 3 | 3 | 2 |
| 3 | Deliver readable HTML for a shared passage | 1 | 5 | 4 | 4 |
| 4 | Compare renderer, compression and bootstrap changes | 2 | 3 | 4 | 3 |
| 5 | Split the catalog into smaller startup data sets | 2 | 3 | 5 | 4 |

**1 · Return visits.** Trace the real cache headers and 200 versus 304 responses. Compare conditional validation with opening a locally verified manifest and catalog immediately. Pin each session to one compatible release. Refresh in the background, verify the new catalog before promotion and keep the previous copy if interrupted. Test two tabs updating together, a missing pack, a changed translation, invalid data, an unknown link that exists in a newer release and an offline restart. Respect explicit offline mode.

**2 · First visit.** Literata and the compressed chanting bundle together account for about 1.01 MB. The original 40% savings target requires 6.216 MB or less, about 0.95 MB below the current build. This is a narrow margin. Keep a small chanting directory and load bodies when needed. Audit both service-worker prefetch and Dart initialization. Preserve saved Literata, picker previews, dictionary, footnotes, non-Roman text and cached chanting. Charge delayed downloads to the first action that triggers them. Reject changes that push an unacceptable delay onto that action.

**3 · Shared links.** Reuse the existing local indexing pilot for SN 1.1 and MN 10, followed by Daily Chanting if parity holds. Compare the same URL in two private builds. Serve selectable, attributed passage text with minimal CSS immediately, prioritizing it over Flutter assets. Preserve script, translation, position and selection. Test waiting to activate Flutter until requested versus starting it after text paints. Avoid automatic replacement while the reader is scrolling or selecting. Keep one reader and one source of passage data. Stay on the existing path when the correct text cannot be guaranteed. No public indexing changes.

**4–5 · Larger investments.** Chromium CanvasKit and main.dart.js together account for 3.48 MB. Trace service-worker install, renderer, compile, and first frame before changing runtime. Compare compressed sizes, compatibility and CPU on WebKit as well as Chromium. Pursue a compact catalog only if measurements still put it on the critical path. Defer a rewrite.

## Test and decision rules

- Freeze the current local release as the control. Measure home, SN 1.1, MN 10, SN 22.59, Daily Chanting and saved position. Use at least eight independent cold and warm pairs for headline home and short-link comparisons, alternating order. Report failures, raw samples, median and nearest-rank p75.
- Use one shared 1.6 Mbps link with 80 ms response delay, a fast control and full end-to-end 256 kbps checks. Verify throughput, count worker traffic, and separate transferred bytes before text, before interaction and after 30 seconds. Include interruptions and an upgrade. Record the browser, build and device. Separate physical Safari and Android evidence from emulation.
- Replace the screenshot density proxy with checks for the requested passage, script, translation and a real interaction. Verify working navigation on home, a correct dictionary entry on a passage, and a stable reading anchor after handoff. A spinner, missing glyphs or a notification cannot pass.
- Aim for warm p75 ≤1.5 seconds, cold home ≤35 seconds and ≤6.216 MB, and first readable SN 1.1 ≤3 seconds at 1.6 Mbps and ≤10 seconds at 256 kbps in the HTML experiment. Count Flutter readiness separately. Keep unsolicited search downloads at zero.
- Investigate regressions above the larger of 10% or 200 ms for lookup, first search, playback of cached audio and interactive readiness. Reject wrong text, lost selection or position, broken offline access, mixed releases, and unexplained regressions. Use local synthetic data, no paid generation and no reader telemetry.
- Keep each experiment independently reversible. Record keep, revise or reject with measured evidence. Leave the HTML route opt-in. Document unavailable hardware, unmet targets, rollback and the next decision. No deployment or public routing changes.
