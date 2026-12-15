# Proposed TPR URL contract

Draft for discussion, 14 December 2026. No routes have been changed. See the [corpus audit](document-identity.md) for the evidence behind these decisions.

## Start with URLs people can say aloud

Use **/sn56.11** as the permanent work link. A reader can copy the work, the exact passage or their particular language and listening setup. Each choice adds only the information needed to reproduce it. Default to copying the work or passage without personal settings.

| Example | Intended behavior |
| --- | --- |
| /sn | Connected Discourses collection |
| /sn56 | Collection within SN |
| /sn56.11 | The discourse in the reader's preferred layout |
| /sn56.11#p12 | A permanent passage within the discourse |
| /sn56.11#p12-p16 | An inclusive passage range within one work |
| /sn51.55-66 | The complete grouped passage |
| /sn51.60 | Resolve to the group and preserve the requested member in the UI |
| /chanting/daily | Daily Chanting |
| /chanting/daily/tuesday | Tuesday within that guide |
| /volume/{id} | A volume, including introductory material |
| /work/{id} | A registered work without a standard citation |
| /sn56.11/commentary | Related commentary, with a choice if ambiguous |
| /sn56.11/subcommentary | Related subcommentary, with a choice if ambiguous |
| /dictionary/dukkha | A lookup, potentially with multiple senses |
| /entry/{id} | A particular dictionary entry |
| /search?q=metta | Search in Flutter, omitted from the sitemap |

The passage numbers above illustrate the proposed syntax. They have not been assigned. Keep a published passage key stable even if new paragraphs are inserted before it. Store reading order independently. If a citation scheme needs a prefix that would collide with a reserved path, register the fully qualified form under /work/. Prefer full Vinaya IDs over abbreviated display labels.

## Multilingual links

| Example | Requested content |
| --- | --- |
| /pi/sn56.11 | Original text only |
| /en/sn56.11 | Default English translation |
| /en/sn56.11?alongside=pi&script=thai | English alongside Thai-script Pāḷi |
| /en/sn56.11?translation={id} | A particular English translation |
| /pi/sn56.11?edition={id} | A particular Pāḷi edition |
| /sn56.11?listen=both#p12 | Start listening from a passage, subject to browser playback permission |
| /chanting/daily/tuesday?listen=pi&loop=section | Repeat the Tuesday section in Pāḷi |

Language codes specify content, independent of interface language. Use a registry of supported language tags and script aliases. The current packed translation inventory is English only. A translation ID identifies a specific translation, independent of the source edition. If multiple editions lack confirmed alignment, disclose this and avoid pairing unrelated lines.

For each setting apply explicit link values first, then saved preferences, then application defaults. An unqualified work link always opens the requested work, even if a different tab was active. An explicit translation request must never silently open a different translation. When content is partial, mark gaps. When unavailable, show the work with an explanation and available alternatives. Avoid advertising unavailable language routes. Unrecognized document paths return 404.

The script setting affects Pāḷi only. Keep familiar script names in shared links and map them to standard language-script tags in output. Avoid inferring language from script. Only expose language variants backed by actual content. A translation-focused link should open the corresponding translation-focused view in Flutter. For unqualified links, export the same default bilingual content a fresh installation would show.

## Resolution and navigation

1. Parse the path and decode each segment once. Reject invalid encodings, traversal segments, and encoded path separators. Keep citation normalization separate from free-text search. Normalize Unicode to NFC. Accept case, whitespace and dash variants only through explicit citation rules.
2. Match reserved resource paths and registered language prefixes before citation lookup. Resolve exact references before grouped membership. Preserve the original query when it names a member of a span. Never invent a precise individual passage from a group.
3. Resolve to a work key, edition, optional translation and ordered source intervals for the current release. Use Flutter's corrected tree when building the registry. Normalize legacy chanting redirects. Use registered section aliases for repeated labels. Return explicit ambiguity when a lookup has several possible targets.
4. Apply the fragment after the document loads. Fragments stay in the browser. Publish matching stable HTML IDs on the full crawler document. Provide passage selection separately to the API and CLI. Show a notice if an old anchor cannot be mapped.
5. Push browser history on deliberate document navigation. Replace history for incidental reading position updates if needed. Back and Forward restore the document and position without repeatedly creating tabs. Opening a direct link should reuse a matching tab. Offline links should open cached documents or identify the missing content.
6. Redirect the existing pilot paths /read/sn1.1, /read/sn56.11, /read/mn10 and /read/annya_chant_daily~1 to their registered equivalents after rollout. Preserve valid query and fragment semantics. Keep a compatibility table for legacy locations. Do not expose every raw database key as a public route.

Keep private notes, API keys, local voice credentials and session state out of shared URLs. Listening links express an intention. Require explicit consent before using a paid service or downloading a model for a shared link.

## Indexing and machine access

Readers use Flutter. Search clients get equivalent HTML from the same release and document resolver. The current pilot recognizes known bots first, then browser navigation metadata, then falls back to HTML. A webview without fetch metadata may receive HTML. Test these clients and cache behavior before production. Never use request classification as authorization.

Publish one preferred URL per independently meaningful work or edition. Exclude layout parameters, script permutations, playback options, search results and fragment variants from sitemaps. Point grouped member aliases to the canonical span. Use distinct translation pages only where available and keep locale alternates reciprocal. Keep a single absolute public origin configurable until stewardship of the domain is settled.

Reserve /api/, /mcp/, /assets/, /content/, /search, /dictionary/, /entry/, /volume/, /work/ and /chanting/. Serve machine representations under a separate namespace such as /api/v1/documents/sn56.11 with an explicit format. A period is part of a citation. API responses and CLI output should include the preferred human URL, source release, requested and resolved citations, passage identifiers, coverage and attribution.

## First resolver acceptance cases

| Input | Expected result on this release |
| --- | --- |
| SN 56.11 | S-v, paragraphs 2474 through 2487, 46 lines |
| MN 10 | M-i, paragraphs 280 through 414, 329 lines including subsections |
| SN 51.60 | SN 51.55–66, S-v, paragraphs 1745 through 1748, 4 lines |
| Daily Chanting, Tuesday | Guide annya_chant_daily, slot 177 |
| Daily Chanting, Reverence | Two candidates at slots 4 and 100 |
| Legacy annya_sadda_01 page 10 | Two candidates in Kacc, paragraphs 169 and 188 |
| Unknown citation | No guessed document or generic successful response |

Before rollout, round-trip the registry across Flutter and crawler output. Compare selected text at the beginning, middle and end. Run a migration fixture with inserted, split and merged passages. Confirm that incoming links preserve the same source under different saved languages and scripts.

## Decisions to review

- Prefer short work paths such as /sn56.11, keeping /read/ as an alias.
- Use language prefixes for a particular translation and query parameters for presentation.
- Assign permanent passage IDs before publishing paragraph links. Start the pilot at work level if migration tests are still pending.
- Use registered work and volume keys for uncited material. Choose public labels only where the identity is unambiguous.
