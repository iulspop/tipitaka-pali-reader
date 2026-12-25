# TPR · Web launch checklist

General release at [tipitakapalireader.org](https://tipitakapalireader.org/) from [Iuliu’s repository](https://github.com/iulspop/tipitaka-pali-reader). Existing native apps stay unchanged.

## Mobile and web experience

- [x] Polish the mobile layout, typography, spacing and touch controls across browsing, reading and playback.
- [x] Remove inherited TPR settings that don’t apply to the web reader.
- [x] Add an About page that explains the different TPR products and where to find each one.
- [x] Add a Feedback page where readers can report problems and suggest improvements.

## Narration

- [x] Switch George’s Pāḷi narration to Kannada script after comparing the [pronunciation samples](narration-low-bandwidth.md). Keep English and the displayed text unchanged.
- [ ] Review recordings cached before the Kannada switch. Measure storage use, decide what to retain for rollback and when to clear older recordings, and verify that online playback uses the new versions.

## Permanent links and indexing

- [ ] Implement [document and passage routing](url-specification.md) in Flutter. Preserve links across text updates, support grouped citations, chanting sections, languages, scripts, editions and translators, and test refresh, Back and Forward.
- [ ] Render readable HTML for crawlers using the same resolver and public text as Flutter. Keep one reader experience. Verify the passage, language, script, translation and attribution match at the same URL.
- [ ] Publish canonical URLs, language alternatives and sitemaps. Check crawler access without JavaScript, missing-page responses and indexing of representative pages before expanding to the full corpus.

## Observability

Follow the [TPR observability design and implementation plan](observability-design.md).

- [ ] Verify Cloudflare Basin ingestion, freshness, deletion and a projected incremental cost under US$5/month with synthetic data.
- [ ] Add manual OpenTelemetry-compatible instrumentation in the web reader and Workers. Preserve existing consent and keep reading and search text private.
- [ ] Trace a playback issue from selection to resolution, including optional feedback diagnostics, without spending generation credits in tests.
- [ ] Extend the narration dashboard into TPR Admin with experience metrics, exploration, trace inspection and shadow SLOs. Verify low-traffic and missing-data behavior.

## Persistent agents for TPR

- [ ] Bootstrap the TPR software agent organization with long-running agents and clear responsibilities.
- [ ] Assign a production debugging agent to investigate live issues using telemetry and track them through resolution.
- [ ] Connect the Feedback page to agents that organize reports, group duplicates, answer readers and escalate issues that need human judgment.
