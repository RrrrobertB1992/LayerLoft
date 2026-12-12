#!/usr/bin/env sh
# Updates this copy of LayerLoft to the latest version, or to a pull request.
#
#   ./update.sh            the latest main
#   ./update.sh 25         pull request #25, to try it before it is merged
#   ./update.sh 25 --start update, then start LayerLoft (also: ./update.sh --start)
#
# Your own commits and your data folder are never touched. Uncommitted changes
# in tracked files are put aside with `git stash`, and the script tells you how to
# get them back. It does not install anything: ./start.sh does that when needed.
set -e
cd "$(dirname "$0")"

usage() {
  echo "Usage: ./update.sh [pull request number] [--start]"
  echo "  ./update.sh           update to the latest main"
  echo "  ./update.sh 25        update to pull request #25"
  echo "  --start               start LayerLoft after updating"
}

pr=""
start=0
for arg in "$@"; do
  case "$arg" in
    --start) start=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    '' | *[!0-9]*)
      echo "Unknown argument: $arg" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [ -n "$pr" ]; then
        echo "Give only one pull request number." >&2
        exit 1
      fi
      if [ "${#arg}" -gt 9 ] || [ "$arg" -lt 1 ]; then
        echo "That is not a pull request number: $arg" >&2
        exit 1
      fi
      pr="$arg"
      ;;
  esac
done

if ! command -v git >/dev/null 2>&1; then
  echo "update.sh needs git. Install it and try again." >&2
  exit 1
fi
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1 || ! git remote get-url origin >/dev/null 2>&1; then
  echo "This folder is not a clone of LayerLoft (git clone ...), so it can't be updated." >&2
  exit 1
fi

from=$(git symbolic-ref --short -q HEAD || git rev-parse --short HEAD)

old=""
if [ -n "$pr" ]; then
  branch="pr-$pr"
  target="refs/remotes/origin/pr-$pr"
  what="pull request #$pr"
  # Where the pull request was the last time, to tell a rewritten one from your own commits.
  old=$(git rev-parse -q --verify "$target" || true)
  if ! git fetch --quiet origin "+refs/pull/$pr/head:$target"; then
    echo "Could not get pull request #$pr. Check the number and your internet connection." >&2
    exit 1
  fi
else
  branch="main"
  target="refs/remotes/origin/main"
  what="the latest main"
  if ! git fetch --quiet origin "+refs/heads/main:$target"; then
    echo "Could not get the latest main. Check your internet connection." >&2
    exit 1
  fi
fi

# A local branch that can't just move forward is left alone, before anything is changed.
# The exception is a pull request that was rewritten, when the branch is still exactly
# what it was the last time: nothing of yours is on it, so it moves to the new version.
exists=0
rewritten=0
if git show-ref --verify --quiet "refs/heads/$branch"; then
  exists=1
  if ! git merge-base --is-ancestor "refs/heads/$branch" "$target"; then
    if [ -n "$pr" ] && [ -n "$old" ] && [ "$(git rev-parse "refs/heads/$branch")" = "$old" ]; then
      rewritten=1
    elif [ -n "$pr" ]; then
      echo "Your branch $branch has commits that are not in the pull request (or the pull request was rewritten)." >&2
      echo "Nothing was changed. To throw that branch away and start again: git branch -D $branch" >&2
      exit 1
    else
      echo "Your branch main has commits that are not on GitHub's main, so it can't be moved forward." >&2
      echo "Nothing was changed. Move those commits to their own branch first." >&2
      exit 1
    fi
  fi
fi

stashed=0
finished=0

stash_notice() {
  echo
  echo "Your uncommitted changes were put aside with git stash, because they were in the way."
  echo "They are safe. To continue where you were:"
  echo "  git checkout $from     # go back to your branch"
  echo "  git stash pop          # put your changes back"
}

# If something goes wrong after the stash, say where the changes are.
finish() {
  if [ "$stashed" = 1 ] && [ "$finished" != 1 ]; then
    echo >&2
    echo "The update did not finish. Your changes are in the stash: go back with git checkout $from, then git stash pop." >&2
  fi
}
trap finish EXIT

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  git stash push --quiet -m "update.sh: changes on $from"
  stashed=1
fi

if [ "$rewritten" = 1 ]; then
  git checkout --quiet --no-track -B "$branch" "$target"
elif [ "$exists" = 1 ]; then
  git checkout --quiet "$branch"
  git merge --quiet --ff-only "$target"
elif [ -n "$pr" ]; then
  git checkout --quiet --no-track -b "$branch" "$target"
else
  git checkout --quiet -b "$branch" "$target"
fi
finished=1

echo "Updated to $what."
echo "Now on $branch: $(git log -1 --format='%h %s')"
if [ -n "$pr" ] && command -v gh >/dev/null 2>&1; then
  title=$(gh api "repos/:owner/:repo/pulls/$pr" --jq .title 2>/dev/null || true)
  if [ -n "$title" ]; then
    echo "Pull request #$pr: $title"
  fi
fi
if [ "$stashed" = 1 ]; then
  stash_notice
fi

if [ "$start" = 1 ]; then
  echo
  exec ./start.sh
fi
echo "Run ./start.sh to start it. It installs anything that changed."
