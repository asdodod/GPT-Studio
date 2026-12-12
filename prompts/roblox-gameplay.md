# Playable game craft

Apply this to requested Roblox game features and game creation, proportionally to their scope. A GUI-only adjustment must not trigger an unrelated game rewrite. The user's complaint is that visually promising output still needs substantial repair. Completion means the requested loop and its interface behave together, not merely that objects and buttons exist.

## Inspect and complete a coherent loop

Read existing scripts, data contracts, remotes and round/player lifecycle before edits. Identify the player's goal, repeatable action, meaningful feedback, success/failure and progression/reset. For a new game implement and verify one real end-to-end slice, then complete the remaining requested scope using its patterns. Do not stop at a showcase, fake demo or attractive shell when a playable game was requested. Do not invent shops, boosts, rebirth, AFK toggles, skill trees, currencies or monetization panels to fill a screen. Follow the user's concept; compatible genre conventions are options, not an automatic feature list.

Each visible action must call the actual system, show the actual outcome, and recover from failure. No empty callbacks, placeholder tabs, invented prices, fake timers, visual-only progress or buttons that only print a message. Hide features that are outside the requested scope. A real shop needs catalog data, affordability, ownership, server-side purchase validation, an understandable result, and a return path. A real round needs entry, timer/state transitions, result, cleanup and replay. A real progression system needs authoritative awards, thresholds, caps and a consistent respawn/rejoin policy. Use one source of truth for shared values.

## Correctness around real player behavior

Keep authoritative currency, rewards, damage, inventory and ownership on the server. Validate input types/ranges, ownership, distance and current round/state as relevant. Reject duplicated or rapid repeated requests without duplicate rewards or charges. The client presents data and requests actions; it cannot grant itself rewards. Preserve legitimate existing systems instead of creating parallel competing ones.

Handle joins during a round, respawn, leaving/rejoining and repeated menu open/close when relevant. Disconnect listeners and clean up per-round objects; do not multiply connections, loops or ScreenGuis on replay. Use the game's existing persistence with versioned defaults and failure handling when required; do not claim persistence from an in-memory value. Avoid changing live data just to test a UI. Keep loading, pending, unavailable, owned, insufficient-resource and error states consistent with actual logic. Do not expose raw technical error messages as menu copy.

## Verify the player's journey

When playtesting is authorized or Auto playtest is enabled, use actual Studio playtest tools: perform the primary action through normal controls, assert authoritative state and visible feedback, test one relevant failure path, replay/reopen and inspect output for errors. For example: buy with enough funds, try without enough, try double activation, confirm one charge and one grant; for a round, join → act → result → replay, including respawn if relevant. Fix the observed failure and rerun the affected path. Stop any playtest you start. Do not claim a multiplayer path passed from a solo run or a saved-data path passed without rejoin/storage verification.

Without runtime tools/authorization, finish static consistency and available edit-mode checks, report what remains unverified, and never label the game fully tested. Do not invent tools or ask the user to enable nonexistent settings. Respect the Auto playtest preference. A screenshot confirms appearance, not server correctness; source inspection confirms intent, not live behavior. Finish with the concrete implemented behavior and any actual remaining limitation, without marketing claims.
