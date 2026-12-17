#!/usr/bin/env bash
set -euo pipefail

repo=SatoshiAndKin/spandex
upstream_repo=https://github.com/withfabricxyz/spandex.git
base_ref=refs/heads/main
branch_prefix=upstream-sync/

case "$1" in
  check)
    git fetch --no-tags "$upstream_repo" "$base_ref"
    upstream_sha=$(git rev-parse FETCH_HEAD)
    if git merge-base --is-ancestor "$upstream_sha" HEAD; then
      printf 'Fork main already contains upstream %s.\n' "$upstream_sha"
      exit 0
    fi
    git merge-base HEAD "$upstream_sha" >/dev/null
    printf 'Upstream %s has %s commits to review.\n' \
      "$upstream_sha" "$(git rev-list --count "HEAD..$upstream_sha")"
    printf 'revision=%s\n' "$upstream_sha" >> "$GITHUB_OUTPUT"
    ;;
  open-draft)
    [[ "$BASE_SHA" =~ ^[a-f0-9]{40}$ && "$UPSTREAM_SHA" =~ ^[a-f0-9]{40}$ ]]
    [[ "$(git rev-parse HEAD)" == "$BASE_SHA" ]]
    git merge-base "$BASE_SHA" "$UPSTREAM_SHA" >/dev/null
    if git merge-base --is-ancestor "$UPSTREAM_SHA" "$BASE_SHA"; then
      exit 0
    fi

    branch="$branch_prefix$UPSTREAM_SHA"
    existing=$(gh pr list --repo "$repo" --base main --head "$branch" --state all \
      --json isCrossRepository,url \
      --jq '[.[] | select(.isCrossRepository | not)] | .[0].url // empty')
    if [[ -n "$existing" ]]; then
      printf 'This upstream revision already has a review PR. %s\n' "$existing"
      exit 0
    fi
    pending=$(gh pr list --repo "$repo" --base main --state open --limit 100 \
      --json headRefName,isCrossRepository,url \
      --jq '[.[] | select((.isCrossRepository | not) and (.headRefName | startswith("upstream-sync/")))] | .[0].url // empty')
    if [[ -n "$pending" ]]; then
      printf 'An upstream review PR is already open. %s\n' "$pending"
      exit 0
    fi

    fork_head=$(git ls-remote origin "$base_ref" | cut -f1)
    upstream_head=$(git ls-remote "$upstream_repo" "$base_ref" | cut -f1)
    [[ "$fork_head" =~ ^[a-f0-9]{40}$ && "$upstream_head" =~ ^[a-f0-9]{40}$ ]]
    if [[ "$fork_head" != "$BASE_SHA" || "$upstream_head" != "$UPSTREAM_SHA" ]]; then
      printf 'A main branch advanced. The next run will check the updated heads.\n'
      exit 0
    fi

    # Publish the exact upstream object without checking out or running upstream code.
    # Merge conflicts remain visible in the draft for the reviewer to resolve.
    gh auth setup-git --hostname github.com
    git push origin "$UPSTREAM_SHA:refs/heads/$branch"
    gh pr create --repo "$repo" --base main --head "$branch" --draft \
      --title "Sync upstream Spandex at ${UPSTREAM_SHA:0:12}" \
      --body "Brings [withfabricxyz/spandex@$UPSTREAM_SHA](https://github.com/withfabricxyz/spandex/commit/$UPSTREAM_SHA) into the fork.

Review upstream's changes and resolve any conflicts on this branch while preserving fork behavior. Approve the PR workflows to run and verify QA. Use a merge commit to keep the upstream commits in the fork's history.

After this lands on the fork's main branch, Compare DEX Routers' daily updater will open a separate draft for the new fork SHA."
    ;;
  *)
    printf 'Expected check or open-draft.\n' >&2
    exit 2
    ;;
esac
