# TPR Admin · Agents

An editor needs to know whether a reader would reach the right passage. A maintainer needs to know whether TPR served the request and whether the measurements are complete. The proposed dashboard gives each question its own evidence. Keep **Synthetic data** beside the **28 days** selector on every screen, including phone detail views. The examples below describe a prototype. No production traffic or participant results are implied.

## Activity · What changed?

[Cloudflare AI Crawl Control](https://developers.cloudflare.com/ai-crawl-control/features/analyze-ai-traffic/) groups crawlers by operator and separates requests from referrals. [Bing Webmaster Tools](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/) measures source appearances inside supported AI answers. These dashboards observe different events. Preserve that distinction in TPR.

- **Requests** count observed requests by reported role. **Operators** count distinct recognized organizations in the selected interval. Two crawlers from one company count once toward operators. Keep unknown requests visible. [Google warns that user agents can be spoofed](https://developers.google.com/search/docs/crawling-indexing/googlebot), so label the classification “Reported role.”
- **Referrals** count incoming requests carrying a recognized AI referrer. A reader can see a citation without following it. Only display citation counts with an answer-side source and explicit coverage. Otherwise show “Citations unavailable.”
- **Failed checks** count failed evaluations. Show the number evaluated alongside failures so a larger test run is apparent. With no completed evaluations, show “No checks run.”

Plot daily requests by role. Align failed checks and referrals underneath on the same dates with separate labeled scales. Selecting a day reveals counts and an action to inspect failures. On a phone, open Checks directly from the failure count. Back should restore the selected date, filters and focus.

## Library · Which documents drew requests?

Size each bubble by area proportional to aggregate requests for a public document. Provide a sortable table with the same filters, document links and counts. Add a sentence summarizing the leading documents, following [W3C guidance for complex images](https://www.w3.org/WAI/tutorials/images/complex/). Serve both views from the same privacy-safe aggregates. Exclude IPs, raw referrers, query strings, prompts and individual histories. Apply suppression before sending results to the browser, including totals that could reveal a withheld count by subtraction.

## Checks · Did the result support the answer?

Open the **Dhp 183** failure with the expected commentary **Dhp-a 2916:1–4** beside the returned repetition **2905–6**. Show each passage’s identifier, excerpt, surrounding context and link to the source. Highlight matching words and label each passage’s function. An editor can then explain why shared wording alone fails this fixture. Stack expected evidence above returned evidence on narrow screens. Keep both readable without hovering.

## Delivery · Can we trust the trend?

Show [edge response statuses](https://developers.cloudflare.com/logs/logpush/logpush-job/datasets/zone/http_requests/) separately from the sanitized Worker aggregates arriving in five-minute batches. A successful response can still contain the wrong passage. Label each feed with its last complete interval and time zone. If a batch is late, mark coverage “Delayed,” leave a gap and compare only complete intervals. A zero requires confirmed coverage. [Google’s SRE Workbook](https://sre.google/workbook/monitoring/) explains how stale signals can mislead incident responders.

Keep the warm palette. Pair status colors with words and distinct markers. Check keyboard access, visible focus, 4.5:1 contrast for normal text and 3:1 for essential graphics against [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

## Moderated test script

Recruit editors and maintainers, including assistive technology users. Following [GOV.UK’s testing guidance](https://www.gov.uk/service-manual/user-research/using-moderated-usability-testing), invite participants to think aloud and avoid naming controls.

1. “A colleague says citations doubled. What can you establish from these figures?”
2. “Which two documents received the most requests? How far apart were they?”
3. “On your phone, investigate yesterday’s failure. Which passage would you send the editor, and why?”
4. “The latest interval looks quiet. What would you check before announcing a traffic drop?”

Record independent completion, first wrong turn, assistance and evidence cited. Retest any confusion between referrals and citations, repeated text and commentary, or delayed coverage and zero traffic.
