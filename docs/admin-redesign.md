# TPR Admin design and release plan

## Objective

Make the most important information on each tab easy to scan. Keep the reader’s type, warm colors and leaf mark, and give technical controls a consistent appearance. Preserve permissions, passkeys, live data by default, the synthetic switch, saved investigations and all write confirmations.

## Priorities

| Rank | Approach | Impact | Risk | Decision |
|---|---|---|---|---|
| 1 | Shared theme, controls and responsive navigation | All five screens | Low | Build first |
| 2 | Separate primary results from diagnostic detail | Shorter path to frequent tasks | Medium | Keep warnings and active filters visible |
| 3 | Accessible component primitives for complex interactions | Keyboard and touch consistency | Medium | Use Kobalte where it adds behavior and preserve native form semantics |
| 4 | Replace every form element or change frameworks | Limited incremental value | High | Defer |

## Work sequence

1. Design the component states and review the five layouts. Use rendered browser prototypes when the Figma bridge is offline. Check typography, focus, selected, busy, failed and empty states.
2. Consolidate CSS tokens, form controls, navigation, status indicators, disclosure panels, data tables and chart styling. Keep the current SolidJS and TanStack stack.
3. Lead Overview with the map, usage and objectives. Give Reading a compact filter bar and clear paths to latency, searches and individual attempts. Separate Audio experience from queue and recording operations. Put conversations first in Feedback. Make access management and cost evidence easy to find in Admin.
4. Exercise all five tabs with fixtures, keyboard controls and narrow viewports. Check live and synthetic separation, role restrictions and saved links. Run the admin tests and production build.
5. Deploy the admin Worker only with the current production bindings. Record the previous version, check the sign-in page and protected endpoints, and confirm the scheduled jobs and secrets remain present. Restore the previous version if the deployment breaks access.
