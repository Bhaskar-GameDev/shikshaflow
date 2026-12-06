#!/bin/bash
cd /home/user/shikshaflow && npx vitest run --root /tmp/claude-0/s/020875640366/scratchpad/audit/data --testTimeout 120000 "$@"
