set -euo pipefail
wiki=$1
wiki_branch=$(git -C "$wiki" symbolic-ref --short HEAD)
require_head() {
  local remote
  remote=$(git -C "$1" ls-remote --exit-code origin "refs/heads/$2" | cut -f1)
  if [[ "$remote" != "$3" ]]; then
    echo "$2 changed since preview. Run a fresh preview and review its diff." >&2
    exit 1
  fi
}
require_head . main "$GITHUB_SHA"
require_head "$wiki" "$wiki_branch" "$REVIEWED_WIKI"
[[ $(git rev-parse HEAD) == "$GITHUB_SHA" && $(git -C "$wiki" rev-parse HEAD) == "$REVIEWED_WIKI" ]]
bash scripts/launcher-docs-diff.sh "$wiki" "$RUNNER_TEMP/rebuilt.diff"
if [[ $(sha256sum "$RUNNER_TEMP/rebuilt.diff" | cut -d' ' -f1) != "$REVIEWED_DIGEST" ]]; then
  echo 'Rebuilt diff differs from the reviewed diff. Run a fresh preview.' >&2
  exit 1
fi

commit_docs() {
  local checkout=$1 message=$2
  shift 2
  git -C "$checkout" -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit -m "$message" -- "$@"
}

main_head=$GITHUB_SHA
if ! git diff --quiet -- README.md; then
  commit_docs . "Update launcher count for ${GITHUB_SHA:0:8}" README.md
  require_head "$wiki" "$wiki_branch" "$REVIEWED_WIKI"
  if git push origin HEAD:refs/heads/main > "$RUNNER_TEMP/readme-push.log" 2>&1; then
    main_head=$(git rev-parse HEAD)
  else
    cat "$RUNNER_TEMP/readme-push.log" >&2
    # Only a branch-policy rejection should lead to a README pull request.
    grep -Eqi 'GH006|GH013|protected branch|changes must be made through a pull request' "$RUNNER_TEMP/readme-push.log" || exit 1
    require_head . main "$GITHUB_SHA"
    branch="docs/launcher-readme-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
    git push origin "HEAD:refs/heads/$branch"
    url=$(gh pr create --repo "$GITHUB_REPOSITORY" --base main --head "$branch" \
      --title 'Update documented launcher count' --body "README update from approved documentation run $GITHUB_RUN_ID.")
    echo "README review required: $url. After merge, approve the new wiki preview on main." | tee -a "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
fi
if ! git -C "$wiki" diff --quiet -- Firemote-App-Launchers.md Home.md; then
  require_head . main "$main_head"
  require_head "$wiki" "$wiki_branch" "$REVIEWED_WIKI"
  commit_docs "$wiki" "Sync launcher documentation for ${GITHUB_SHA:0:8}" Firemote-App-Launchers.md Home.md
  git -C "$wiki" push origin "HEAD:refs/heads/$wiki_branch"
fi
echo "Published the reviewed documentation for ${GITHUB_SHA:0:8}." >> "$GITHUB_STEP_SUMMARY"
