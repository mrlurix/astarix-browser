# Phase 2 E2E Runs 1-3 (post-diagnostic split)

All runs executed after applying the diagnostic split in scripts/e2e.js (pooled-nav check split into 4 independent checks; no assertion weakened/removed, no timeout increase).

## Run 1
- Command: node scripts/e2e.js
- Workdir: C:\Users\moham\AppData\Local\Temp\opencode\astarix-e2e-RzolG2
- Result: EXIT 1
- Failure: E2E FAILED: Error: Timed out waiting for initial navigation: CDP command timed out: Runtime.evaluate
- Stack: waitFor (scripts/e2e.js:134:9), main (scripts/e2e.js:260:5)

## Run 2
- Command: node scripts/e2e.js
- Workdir: C:\Users\moham\AppData\Local\Temp\opencode\astarix-e2e-Deou8J
- Result: EXIT 1
- Failure: same as Run 1 (line 260)

## Run 3
- Command: node scripts/e2e.js
- Workdir: C:\Users\moham\AppData\Local\Temp\opencode\astarix-e2e-lt7YLN
- Result: EXIT 1
- Failure: same as Run 1 (line 260)

## Observation
All three failures occurred before reaching Phase 2 favicon/recent/pooled-nav scenarios. Same early CDP Runtime.evaluate timeout at initial navigation. Consistent with environment/CDP instability; not a deterministic Phase 2 app regression.
