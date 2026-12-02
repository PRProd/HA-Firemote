# Run in the project checkout with a disposable wiki checkout.
set -euo pipefail
wiki=$1
node scripts/preview-launcher-docs.mjs . "$wiki"
{
  git diff --no-ext-diff -- README.md
  git -C "$wiki" diff --no-ext-diff --src-prefix=a/wiki/ --dst-prefix=b/wiki/ -- Firemote-App-Launchers.md Home.md
} > "$2"
