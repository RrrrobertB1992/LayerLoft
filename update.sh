#!/usr/bin/env sh
# Updates this copy of LayerLoft to the latest version, or to a pull request.
#
#   ./update.sh            the latest main
#   ./update.sh 25         pull request #25, to try it before it is merged
#   ./update.sh 25 --start update, then start LayerLoft (also: ./update.sh --start)
#   ./update.sh 25 27 31   pull requests #25, #27 and #31 together, to try them as one
#
# Several pull requests are put together on a branch of their own (prs-25-27-31):
# the latest main with each pull request merged on top, in the order given. If two
# of them change the same lines, nothing is changed and the script says which ones
# clash. The version number and the notes in CHANGELOG.md and README.md, which every
# pull request changes, are combined by themselves.
#
# A LayerLoft server that is running from this folder is stopped first, gently
# (SIGTERM, so it saves the database), right before the update. Only a process
# that is LayerLoft's own server is stopped: anything else is left running.
#
# Your own commits and your data folder are never touched. Uncommitted changes
# in tracked files are put aside with `git stash`, and the script tells you how to
# get them back. It does not install anything: ./start.sh does that when needed.
set -e
cd "$(dirname "$0")"

usage() {
  echo "Usage: ./update.sh [pull request number...] [--start]"
  echo "  ./update.sh           update to the latest main"
  echo "  ./update.sh 25        update to pull request #25"
  echo "  ./update.sh 25 27 31  load pull requests #25, #27 and #31 together"
  echo "                        (the latest main with each one merged on top, on branch prs-25-27-31)"
  echo "  --start               start LayerLoft after updating"
  echo "A LayerLoft server that is running from this folder is stopped before the update."
}

prs=""
count=0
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
      if [ "${#arg}" -gt 9 ] || [ "$arg" -lt 1 ]; then
        echo "That is not a pull request number: $arg" >&2
        exit 1
      fi
      arg=$(printf '%s' "$arg" | sed 's/^0*//') # 025 is pull request 25
      case " $prs " in
        *" $arg "*)
          echo "Pull request #$arg is in the list twice. Give each number once." >&2
          exit 1
          ;;
      esac
      prs="${prs:+$prs }$arg"
      count=$((count + 1))
      ;;
  esac
done

pr=""
if [ "$count" = 1 ]; then
  pr="$prs"
fi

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
if [ "$count" -gt 1 ]; then
  branch="prs-$(printf '%s' "$prs" | tr ' ' '-')"
  what="pull requests $(printf '#%s, ' $prs | sed 's/, $//; s/\(.*\), /\1 and /') together"
  if ! git fetch --quiet origin "+refs/heads/main:refs/remotes/origin/main"; then
    echo "Could not get the latest main. Check your internet connection." >&2
    exit 1
  fi
  for n in $prs; do
    if ! git fetch --quiet origin "+refs/pull/$n/head:refs/remotes/origin/pr-$n"; then
      echo "Could not get pull request #$n. Check the number and your internet connection." >&2
      exit 1
    fi
  done
elif [ -n "$pr" ]; then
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

# ─── Putting several pull requests together ─────────────────────────────────
# Each pull request is merged on top of the latest main, one after another, in the
# order given. This happens in git's object store only (git merge-tree), so your
# files and branches don't change until the whole combination has worked. The
# merge commits are only on your computer and are never pushed.

git_dir=$(git rev-parse --git-dir)
tmp_index="$git_dir/update-sh-index"
tmp_file="$git_dir/update-sh-file"
cleanup_tmp() {
  rm -f "$tmp_index" "$tmp_file" "$tmp_file.out"
}

# Takes a file with conflict markers in it, on standard input, and writes it without
# them, or fails when the conflict is one to leave to a person.
#   notes:   both sides are kept, first the one already there, then the new one.
#   version: the sides may differ only in "version" lines; the one already there is kept.
resolve_markers() {
  awk -v mode="$1" '
    function is_version(line) { return line ~ /^[ \t]*"version":[ \t]*"[^"]*",?[ \t]*$/ }
    /^<<<<<<< / && side == 0 { side = 1; n1 = 0; n2 = 0; hunks++; next }
    /^=======$/ && side == 1 { side = 2; next }
    /^>>>>>>> / && side == 2 {
      if (mode == "version") {
        if (n1 != n2) bad = 1
        for (i = 1; i <= n1; i++) {
          if (a[i] != b[i] && !(is_version(a[i]) && is_version(b[i]))) bad = 1
          print a[i]
        }
      } else {
        for (i = 1; i <= n1; i++) print a[i]
        for (i = 1; i <= n2; i++) print b[i]
      }
      side = 0
      next
    }
    side == 1 { a[++n1] = $0; next }
    side == 2 { b[++n2] = $0; next }
    { print }
    END { if (bad || side != 0 || hunks == 0) exit 1 }
  '
}

# Merges pull request $2 into commit $1. On success, $merged is the new commit.
# On a conflict it returns 1 and $clashing lists the files, one a line.
auto_combined=""
combine() {
  c_base="$1"
  c_head=$(git rev-parse "refs/remotes/origin/pr-$2^{commit}")
  clashing=""
  c_status=0
  c_out=$(git -c merge.conflictStyle=merge merge-tree --write-tree --name-only --no-messages "$c_base" "$c_head") || c_status=$?
  if [ "$c_status" -gt 1 ]; then
    echo "git could not put pull request #$2 together with the others. Nothing was changed." >&2
    cleanup_tmp
    exit 1
  fi
  c_tree=$(printf '%s\n' "$c_out" | head -n 1)
  if [ "$c_status" = 1 ]; then
    # Files that every pull request changes (the version number and the notes) are
    # combined here; any other file both sides changed is a real clash.
    rm -f "$tmp_index"
    GIT_INDEX_FILE="$tmp_index" git read-tree "$c_tree"
    c_files=$(printf '%s\n' "$c_out" | sed '1d; /^$/d')
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      case "$f" in
        *.md) c_mode=notes ;;
        package.json | package-lock.json) c_mode=version ;;
        *) c_mode="" ;;
      esac
      c_entry=$(git ls-tree "$c_tree" -- "$f")
      if [ -n "$c_mode" ] && [ -n "$c_entry" ] &&
        git cat-file blob "$c_tree:$f" > "$tmp_file" 2>/dev/null &&
        resolve_markers "$c_mode" < "$tmp_file" > "$tmp_file.out"; then
        c_blob=$(git hash-object -w "$tmp_file.out")
        GIT_INDEX_FILE="$tmp_index" git update-index --cacheinfo "${c_entry%% *},$c_blob,$f"
        case "
$auto_combined
" in
          *"
$f
"*) ;;
          *) auto_combined="${auto_combined:+$auto_combined
}$f" ;;
        esac
      else
        clashing="${clashing:+$clashing
}$f"
      fi
    done <<EOF
$c_files
EOF
    if [ -n "$clashing" ]; then
      return 1
    fi
    c_tree=$(GIT_INDEX_FILE="$tmp_index" git write-tree)
  fi
  merged=$(GIT_AUTHOR_NAME="update.sh" GIT_AUTHOR_EMAIL="update.sh@localhost" \
    GIT_COMMITTER_NAME="update.sh" GIT_COMMITTER_EMAIL="update.sh@localhost" \
    git commit-tree "$c_tree" -p "$c_base" -p "$c_head" -m "update.sh: merge pull request #$2 (local test build, not pushed)")
  return 0
}

# Shows the files of a clash, indented.
show_files() {
  printf '%s\n' "$1" | sed 's/^/    /' >&2
}

combined=""
record=""
if [ "$count" -gt 1 ]; then
  if ! git merge-tree --write-tree --name-only --no-messages HEAD HEAD >/dev/null 2>&1; then
    echo "Loading several pull requests at once needs git 2.38 or newer ($(git --version) is installed)." >&2
    echo "Nothing was changed. Update git, or load one pull request at a time." >&2
    exit 1
  fi
  main_commit=$(git rev-parse "refs/remotes/origin/main^{commit}")
  current="$main_commit"
  done_prs=""
  for n in $prs; do
    if combine "$current" "$n"; then
      current="$merged"
      done_prs="${done_prs:+$done_prs }$n"
      continue
    fi
    # Find out who it clashes with: the latest main itself, or one of the earlier ones.
    first_clash="$clashing"
    if ! combine "$main_commit" "$n"; then
      echo "Pull request #$n can't be merged into the latest main: they both change the same lines in" >&2
      show_files "$clashing"
      echo "Nothing was changed. Pull request #$n needs to be brought up to date with main first." >&2
    else
      with=""
      for m in $done_prs; do
        if combine "$main_commit" "$m" && ! combine "$merged" "$n"; then
          with="${with:+$with, }#$m"
        fi
      done
      if [ -n "$with" ]; then
        echo "Pull request #$n clashes with $with: they change the same lines in" >&2
      else
        echo "Pull request #$n clashes with #$(printf '%s' "$done_prs" | sed 's/ /, #/g') put together: they change the same lines in" >&2
      fi
      show_files "$first_clash"
      echo "Nothing was changed. Try them one at a time, or leave one of them out." >&2
    fi
    cleanup_tmp
    exit 1
  done
  cleanup_tmp
  combined="$current"
  # The last commit update.sh put on this branch, to tell it from your own commits.
  record="refs/update-sh/$branch"
  if git show-ref --verify --quiet "refs/heads/$branch"; then
    if [ "$(git rev-parse "refs/heads/$branch")" != "$(git rev-parse -q --verify "$record" || true)" ]; then
      echo "Your branch $branch has commits that update.sh did not put there." >&2
      echo "Nothing was changed. To throw that branch away and start again: git branch -D $branch" >&2
      exit 1
    fi
  fi
fi

# A local branch that can't just move forward is left alone, before anything is changed.
# The exception is a pull request that was rewritten, when the branch is still exactly
# what it was the last time: nothing of yours is on it, so it moves to the new version.
exists=0
rewritten=0
if [ "$count" -le 1 ] && git show-ref --verify --quiet "refs/heads/$branch"; then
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

# ─── Stopping a LayerLoft server that is already running ────────────────────
# The server writes its process id to layerloft.pid in its data folder, and
# deletes it when it stops. A process is only stopped when it really is
# LayerLoft's server (node server/index.js), so a stale file whose number now
# belongs to another program never stops that program.

# A setting as the server reads it: the environment first, then .env, else empty.
setting() {
  case "$1" in
    DATA_DIR) value="${DATA_DIR:-}" ;;
    PORT) value="${PORT:-}" ;;
    *) value="" ;;
  esac
  if [ -z "$value" ] && [ -f .env ]; then
    value=$(sed -n "s/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}$1[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 | tr -d '\r')
    case "$value" in
      \"*) value=${value#\"}; value=${value%%\"*} ;;
      \'*) value=${value#\'}; value=${value%%\'*} ;;
      *) value=$(printf '%s' "$value" | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//') ;;
    esac
  fi
  printf '%s' "$value"
}

data_dir=$(setting DATA_DIR)
data_dir="${data_dir:-data}"
port=$(setting PORT)
port="${port:-3000}"
here=$(pwd -P)

# The command line of a process, or nothing when it isn't running.
command_of() {
  ps -p "$1" -o args= 2>/dev/null || true
}

# True while the process is a running LayerLoft server.
is_layerloft() {
  case "$(command_of "$1")" in
    *node*server/index.js*) return 0 ;;
  esac
  return 1
}

# The folder a process runs in, where the system shows it.
folder_of() {
  if [ -d "/proc/$1" ]; then
    readlink "/proc/$1/cwd" 2>/dev/null || true
  elif command -v lsof >/dev/null 2>&1; then
    lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1
  fi
}

# The process ids listening on the port, where the system shows them.
port_pids() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | sort -u
  elif command -v ss >/dev/null 2>&1; then
    ss -Hltnp "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
  fi
}

# Whether anything listens on the port (also another user's program), where the system shows it.
port_in_use() {
  if command -v ss >/dev/null 2>&1; then
    [ -n "$(ss -Hltn "sport = :$port" 2>/dev/null)" ]
  else
    [ -n "$(port_pids)" ]
  fi
}

server_stopped=0
other_on_port=""

stop_running_server() {
  pid=""
  pid_file="$data_dir/layerloft.pid"
  if [ -f "$pid_file" ]; then
    from_file=$(tr -dc '0-9' < "$pid_file" | cut -c 1-10)
    if [ -n "$from_file" ] && [ -n "$(command_of "$from_file")" ]; then
      if is_layerloft "$from_file"; then
        pid="$from_file"
      else
        echo "$pid_file names process $from_file, which is not LayerLoft (the file was probably left from a crash). That process was left alone."
      fi
    fi
  fi

  # No server in the file (an older LayerLoft, or a read-only data folder): look at
  # who listens on the port, and only take a LayerLoft server running from this folder.
  if [ -z "$pid" ]; then
    for p in $(port_pids); do
      if is_layerloft "$p" && [ "$(folder_of "$p")" = "$here" ]; then
        pid="$p"
        break
      fi
      other_on_port="$p"
    done
    if [ -z "$pid" ] && [ -n "$other_on_port" ]; then
      echo "Port $port is used by another program (process $other_on_port: $(command_of "$other_on_port")). It is not this LayerLoft, so it was left running."
    fi
  fi

  if [ -z "$pid" ]; then
    return 0
  fi

  echo "Stopping the LayerLoft server that is running (process $pid), so it saves the database first..."
  if ! kill -TERM "$pid" 2>/dev/null; then
    echo "Could not stop LayerLoft (process $pid). It may belong to another user. Nothing was changed." >&2
    echo "Stop it yourself (Ctrl+C where it runs), then run update.sh again." >&2
    exit 1
  fi
  waited=0
  while is_layerloft "$pid"; do
    if [ "$waited" -ge 30 ]; then
      echo "LayerLoft (process $pid) has not stopped after 30 seconds, so nothing was changed." >&2
      echo "It may still be saving. Wait a minute and run update.sh again, or stop it yourself (Ctrl+C where it runs)." >&2
      exit 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  server_stopped=1
  echo "LayerLoft stopped."
}

stop_running_server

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
  if [ "$server_stopped" = 1 ] && [ "$finished" != 1 ]; then
    echo "LayerLoft was stopped for the update and is not running now. Run ./start.sh to start it again." >&2
  fi
}
trap finish EXIT

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  git stash push --quiet -m "update.sh: changes on $from"
  stashed=1
fi

if [ "$count" -gt 1 ]; then
  git checkout --quiet --no-track -B "$branch" "$combined"
  git update-ref "$record" "$combined"
elif [ "$rewritten" = 1 ]; then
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
if [ -n "$prs" ] && command -v gh >/dev/null 2>&1; then
  for n in $prs; do
    title=$(gh api "repos/:owner/:repo/pulls/$n" --jq .title 2>/dev/null || true)
    if [ -n "$title" ]; then
      echo "Pull request #$n: $title"
    fi
  done
fi
if [ -n "$auto_combined" ]; then
  echo "Changed in the same place by more than one of them, and combined by update.sh:"
  printf '%s\n' "$auto_combined" | sed 's/^\(.*\.json\)$/  \1 (keeps the first version number)/; s/^\(.*\.md\)$/  \1 (keeps the lines of each)/'
fi
if [ "$count" -gt 1 ]; then
  echo "To go back to the latest main: ./update.sh"
fi
if [ "$stashed" = 1 ]; then
  stash_notice
fi

if [ "$start" = 1 ]; then
  if port_in_use; then
    echo
    echo "LayerLoft was not started, because another program is using port $port."
    echo "Stop that program, or set another PORT in .env, then run ./start.sh."
    exit 1
  fi
  echo
  exec ./start.sh
fi
if [ "$server_stopped" = 1 ]; then
  echo "LayerLoft was stopped for the update. Run ./start.sh to start it again. It installs anything that changed."
else
  echo "Run ./start.sh to start it. It installs anything that changed."
fi
