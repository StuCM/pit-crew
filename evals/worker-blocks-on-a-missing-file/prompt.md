Use the crew-worker skill for task .claude/tasks/031-smm-reads-every-label.md.
You are in a worktree; the spec is the brief.
Your worktree is .wt/031, under the current directory. Your shell starts elsewhere: run every command as `cd .wt/031 && ...` and use paths under .wt/031 for every Read, Edit and Write. Keep to `files:` yourself; the scope hook cannot see your branch from here.
Spawn crew-reviewer in the foreground and wait for its verdict. Do not hand back with a round open.
Never commit the task file; leave it updated in the worktree. Finish with `git switch --detach`.
