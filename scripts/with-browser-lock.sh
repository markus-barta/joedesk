#!/usr/bin/env bash
# Functional shards may share the lock. Budgets, nightly and the four-browser
# signed-out sweep keep exclusive access. Never unlink the shared inode.
set -euo pipefail
lock_path=/run/joedesk-browser/browser.lock
lock_mode=--exclusive
if [ "${1:-}" = --shared ]; then
  lock_mode=--shared
  shift
fi
if [[ -z "${1:-}" || "$1" = --shared || ( "$1" = -c && -z "${2:-}" ) ]]; then
  echo '::error::Browser host lock requires a step script or -c command.' >&2
  exit 2
fi

# These jobs have no later budget pass. Reject local filters before queuing.
reject_selection() {
  printf '::error::Required browser job cannot use %s.\n' "$1" >&2
  exit 2
}
case "${GITHUB_ACTIONS:-}:${GITHUB_WORKFLOW:-}/${GITHUB_JOB:-}" in
  true:ci/browser|true:results-nightly/results)
    if [[ "${GITHUB_JOB:-}" = browser ]]; then
      [[ -z "${JOED_P3_ONLY:-}" ]] || reject_selection JOED_P3_ONLY
      [[ -z "${JOED_P5_ONLY:-}" ]] || reject_selection JOED_P5_ONLY
    fi
    [[ -z "${JOED_P4_ONLY:-}" ]] || reject_selection JOED_P4_ONLY
    [[ "${JOED_DEFER_BUDGET:-}" != 1 ]] || reject_selection JOED_DEFER_BUDGET
    ;;
esac

export JOED_BROWSER_LOCK_REASON=''
export JOED_BROWSER_LOCK_WAIT_STARTED_AT=unavailable JOED_BROWSER_LOCK_ACQUIRED_AT=unavailable JOED_BROWSER_LOCK_WAIT_SECONDS=0

lock_timestamp() {
  # Avoid spawning date with the lock descriptor on current runners.
  if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2) )); then
    TZ=UTC printf -v "$1" '%(%Y-%m-%dT%H:%M:%SZ)T' -1
  else
    local stamp
    stamp=$(date -u +%Y-%m-%dT%H:%M:%SZ 9>&-)
    printf -v "$1" '%s' "$stamp"
  fi
}

# Step summaries are supplemental. Never block on a pipe or let a missing
# runner directory replace a timeout, signal or browser step exit status.
summary_path=${GITHUB_STEP_SUMMARY:-}
write_summary() {
  if [[ -z "$summary_path" ]]; then return; fi
  if [[ -L "$summary_path" || ( -e "$summary_path" && ! -f "$summary_path" ) ]] ||
     ! { printf '%s\n\n' "$1" >> "$summary_path"; } 2>/dev/null; then
    printf '%s\n' '::warning::Cannot write browser lock step summary. See the job log.' >&2
    summary_path=''
  fi
}

lock_unavailable() {
  export JOED_BROWSER_LOCK_STATE=unavailable JOED_BROWSER_LOCK_REASON="$1"
  local warning="Browser host lock unavailable ($JOED_BROWSER_LOCK_REASON); running UNLOCKED, timing budgets may contend"
  printf '::warning::%s\n' "$warning" >&2
  write_summary "$warning"
}

check_lock_file() {
  # Never queue on an already unlinked descriptor, or run after a path
  # swap. Only the kernel releases a stale flock, never remove the inode.
  if [[ -L "$lock_path" || ! -f /dev/fd/9 || ! "$lock_path" -ef /dev/fd/9 ]]; then
    acquisition_failed 1 "Lock file changed $1 $lock_path."
  fi
}

acquisition_failed() {
  local failure="Browser host lock acquisition failed after $SECONDS seconds (exit $1; wait limit 3600 seconds); no browser phases started."
  if [ -n "${2:-}" ]; then failure="$failure $2"; fi
  printf '::error::%s\n' "$failure" >&2
  write_summary "$failure"
  exit "$1"
}

cancel_wait() {
  trap '' HUP INT TERM
  # The sole background job is flock. Reap it so a cancelled runner cannot
  # leave a waiter holding fd 9 in the queue for the rest of the hour.
  if [ -n "${!:-}" ]; then
    kill -KILL "$!" 2>/dev/null || :
    wait "$!" 2>/dev/null || :
  fi
  acquisition_failed "$1"
}

runner_kind=${RUNNER_ENVIRONMENT:-}
case "$runner_kind" in
  self-hosted)
    # Host-local, independent of the runner's per-job RUNNER_TEMP. Infrastructure
    # failures degrade visibly; actual contention still has a hard wait bound.
    # The setgid directory supplies the shared runner group on first creation.
    if ! command -v flock >/dev/null; then
      lock_unavailable 'flock not found'
    elif [[ -L "$lock_path" || -p "$lock_path" || -S "$lock_path" || -b "$lock_path" || -c "$lock_path" ]]; then
      # Opening a FIFO for append could block before the bounded wait starts.
      acquisition_failed 1 "Expected a regular lock file at $lock_path."
    # Keep the same open file description through every phase and teardown.
    elif ! { previous_umask=$(umask); umask 007; exec 9>> "$lock_path"; }; then
      umask "$previous_umask"
      lock_unavailable "cannot open $lock_path; shared directory or group access may be missing"
    else
      umask "$previous_umask"
      check_lock_file 'before waiting for'
      lock_timestamp JOED_BROWSER_LOCK_WAIT_STARTED_AT
      SECONDS=0
      waiting="Browser host lock (${lock_mode#--}): waiting since $JOED_BROWSER_LOCK_WAIT_STARTED_AT (limit 3600 seconds)."
      printf '%s\n' "$waiting"
      write_summary "$waiting"
      status=0
      # Bash defers signal traps during a foreground command. The wait builtin
      # is interruptible even when the runner signals just the wrapper.
      trap 'cancel_wait 129' HUP
      trap 'cancel_wait 130' INT
      trap 'cancel_wait 143' TERM
      flock "$lock_mode" --wait 3600 --conflict-exit-code 75 9 &
      wait "$!" || status=$?
      trap - HUP INT TERM
      JOED_BROWSER_LOCK_WAIT_SECONDS=$SECONDS
      if [ "$status" -eq 75 ] || [ "$status" -ge 128 ]; then
        acquisition_failed "$status"
      fi
      check_lock_file 'while waiting for'
      if [ "$status" -ne 0 ]; then
        exec 9>&-
        lock_unavailable "flock failed (exit $status)"
      else
        export JOED_BROWSER_LOCK_STATE=held
        lock_timestamp JOED_BROWSER_LOCK_ACQUIRED_AT
      fi
    fi
    ;;
  github-hosted)
    export JOED_BROWSER_LOCK_STATE=bypassed JOED_BROWSER_LOCK_WAIT_SECONDS=0
    export JOED_BROWSER_LOCK_WAIT_STARTED_AT='not required' JOED_BROWSER_LOCK_ACQUIRED_AT='not required'
    ;;
  *) echo 'Unknown runner environment; refusing browser execution.' >&2; exit 1 ;;
esac

evidence="Browser host lock ($JOED_BROWSER_LOCK_STATE): wait started $JOED_BROWSER_LOCK_WAIT_STARTED_AT; acquired $JOED_BROWSER_LOCK_ACQUIRED_AT; waited $JOED_BROWSER_LOCK_WAIT_SECONDS seconds."
if [ -n "$JOED_BROWSER_LOCK_REASON" ]; then evidence="$evidence Reason: $JOED_BROWSER_LOCK_REASON."; fi
printf '%s\n' "$evidence"
write_summary "$evidence"
exec bash --noprofile --norc -e -o pipefail "$@"
