# 09 · Cloudflare delivery, crawler access and cost

Research date 2026-12-25. These are proposed tests and modeled USD costs. Production traffic, account allowances and latency remain unverified.

## Keep common reads static

Publish frequently cited passages and discovery files at distinct asset paths. Reserve Worker execution for arbitrary ranges. A whole chapter at the same asset path as a query-selected passage risks silently serving the chapter. Check [routing precedence](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) and count all generated files against [limits](https://developers.cloudflare.com/workers/platform/limits/) of 20,000 Free or 100,000 Paid per version and 25 MiB each. Avoid generating every possible range.

[Static Assets](https://developers.cloudflare.com/workers/static-assets/) already cache across locations. Keep opt-in [Workers Cache](https://developers.cloudflare.com/workers/cache/) off the asset-serving Worker. Enabling it bills every request including static hits. Logging all reads through Worker middleware also sacrifices free delivery. For dynamic reads, cache successful public responses by corpus revision, work, language, representation and validated bounds. Emit representation-specific ETags. The [Cache API](https://developers.cloudflare.com/workers/reference/how-the-cache-works/) is local to a data center and lookups still invoke code.

## Monthly cost sensitivity

Assume an existing [Workers Standard](https://developers.cloudflare.com/workers/platform/pricing/) subscription. Its $5 minimum alone precludes an all-in bill below $5. Model incremental usage excluding paid speech. Free permits 100,000 dynamic requests daily and 10 ms CPU per invocation.

Assume 95% direct assets, 5% dynamic including errors, mean 2 ms CPU per invocation and one 1,000-byte event per dynamic request through one SQL transform and one Iceberg sink. Static reads contribute no Worker events. For each meter subtract remaining allowance, floor at zero and multiply by rate.

| Monthly reads | Invocations | CPU ms | GB per pipeline stage | Fresh allowances | Exhausted allowances |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10K | 500 | 1,000 | 0.0005 | $0 | $0.00022 |
| 1M | 50,000 | 100,000 | 0.05 | $0 | $0.022 |
| 100M | 5M | 10M | 5 | $0 | $2.20 |

These four-meter estimates precede invoice rounding. Workers includes 10M requests and 30M CPU ms, then $0.30 and $0.02 per million respectively. [Basin](https://developers.cloudflare.com/basin/platform/pricing/) includes 50 GB transforms and 50 GB shared sink delivery, then $0.04/GB transformed and $0.06/GB uncompressed Iceberg delivery. At 100M entirely dynamic reads with fresh allowances, Workers costs $27 + $3.40 and Basin adds $5. Even zero CPU cannot remove the $27 request charge.

Add actual log, Catalog, compaction, query and storage deltas before approval. Catalog costs $9/M operations above 1M. Basin SQL costs $0.0025/GB compressed above 10 GB with a 10 MB scan minimum per data query. Batch writes and measure files per flush. [R2 Standard](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-month, 1M Class A and 10M Class B operations. One write over the Class A allowance can trigger a full $4.50 billing unit.

## Release checks

1. Compare Dhp 183 at `/text/dhp179-196/pi.md?from=p598-1&to=p599-1` with reader HTML. Verify Pāli, boundaries and citation first. Record compressed bytes, decoded tokens using one tokenizer, cold and warm p50/p95 time to first byte across locations, CPU and 304 behavior. Alternate adjacent ranges to detect cache collisions.
2. Probe the production hostname with an identified client. Record UTC, status, Ray ID, content type and error code. Correlate [403](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-403/) with Security Events and application logs. Check Host/SNI for early unlogged failures. [1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/) indicates browser-signature blocking. Try a descriptive application User-Agent. Managed `workers.dev` checks can leave no zone events. On a Worker custom domain, consider a narrowly scoped integrity-check exception only after diagnosis.
3. Reject oversized, reversed and duplicate bounds before fetching. [Rate-limit](https://developers.cloudflare.com/waf/rate-limiting-rules/) expensive paths and test 429 recovery. Replay the table, malformed bursts and exhausted allowances offline. Include existing shared observability spend in projections. Review manually at $2.50 and pause optional collection at $4.50. Verify static reading survives the pause. [Workers spending limits](https://developers.cloudflare.com/workers/platform/spend-management/) affect the entire account and exclude Basin.
