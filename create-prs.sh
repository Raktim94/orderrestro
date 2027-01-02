#!/usr/bin/env bash
# Run this locally to create both PRs
# Usage: ./create-prs.sh

set -euo pipefail

REPO="zubershk/orderrestro"
BASE="master"

# PR 1: Confirm dialog + POS timer fixes
gh pr create \
  --repo "$REPO" \
  --base "$BASE" \
  --head fix/mobile-pos-i18n \
  --title "fix(web,mobile): add confirm dialog dismiss key and fix POS timer leaks" \
  --body $'## What changed\n\n- **confirm-dialog.tsx**: Added `dismissKey` support with localStorage-backed "Don\'t show again" checkbox. When checked, the confirmation is skipped on subsequent triggers for that key.\n- **en.json**: Added `confirm.dontShowAgain` i18n entry.\n- **mobile/www/pos/pos.js**: Cleared interval timers (`idleLockTimer`, `autoBackupTimer`, `refreshPausesTimer`, `gatedSyncTimer`) on logout/session end and restarted them on login. Fixed dangling `start().catch()` error handler. Added comment to `navigator.storage.persist` catch.\n\n## Why\n\nThe confirm-dialog "don\'t show this again" feature was partially implemented but broken (missing string quotes, incomplete JSX). The mobile POS timer cleanup prevents leaked intervals after logout.\n\n## Related issue\n\nNone\n\n## How I tested this\n\n- `npx tsc --noEmit` in `apps/web` — no errors related to confirm-dialog.tsx\n- Verified JSX balance and quote fixes visually\n- Verified pos.js start().catch() handler is complete\n\n## Checklist\n\n- [x] Conventional commit message\n- [ ] Tests pass\n- [ ] Lint pass'

# PR 2: Clipboard error handling
gh pr create \
  --repo "$REPO" \
  --base "$BASE" \
  --head fix/web-clipboard-copy-error-handling-2 \
  --title "fix(web): add error handling to clipboard writeText calls" \
  --body $'## What changed\n\n- **message.tsx**: Added `.catch()` handler to `navigator.clipboard.writeText()` call\n- **install-section.tsx**: Added `.catch()` handler to `navigator.clipboard.writeText()` call\n- **new-api-key-dialog.tsx**: Added `.catch()` handler to `navigator.clipboard.writeText()` call\n\n## Why\n\nClipboard API can be blocked (private browsing, permissions, etc.). Without error handling, failures are silently swallowed with no feedback.\n\n## Related issue\n\nNone\n\n## How I tested this\n\n- `npx tsc --noEmit` in `apps/web` — no errors in modified files\n- Verified syntax of all three changes\n\n## Checklist\n\n- [x] Conventional commit message\n- [ ] Tests pass\n- [ ] Lint pass'

echo "Both PRs created successfully"