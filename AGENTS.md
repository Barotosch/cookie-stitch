# Git remote workflow

- At the start of repository work, check the current branch, working tree and configured upstream.
- At each tested milestone or release, check whether local changes or commits need to reach the remote. If a commit or push was requested or already authorized, perform it and verify the remote tip. Otherwise, call out pending synchronization at handoff.
- Keep private templates, progress backups, release archives and unrelated changes out of commits. Use the configured upstream and require explicit authorization for force-pushes.
