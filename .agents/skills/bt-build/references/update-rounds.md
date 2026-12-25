## Update rounds for behind PRs

Read the PR with pull_request_read on wake. For an otherwise ready automatic
PR behind main, use the native branch update if offered, otherwise gh pr
update-branch. Resolve conflicts in the original builder's worktree and retest.
Never force push. Leave owner-only updates to Bob unless requested. Re-read
the SHA and gates. Only a verified clean merge or a verified non-sensitive test-only CI fix
(`scripts/merge-policy.mjs`) can carry approvals forward. Do not count a
main-only conflict resolution or a test-only CI fix as a fix round.
