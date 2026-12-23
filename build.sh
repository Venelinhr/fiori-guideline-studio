#!/bin/sh
# Builds the editor for GitHub Pages and stamps the links so browsers load the new version.
# Needs esbuild: set ESBUILD to its path, or have it on PATH.
set -e
cd "$(dirname "$0")"
"${ESBUILD:-esbuild}" docs/main.ts --bundle --format=esm --outfile=docs/dist/main.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v2/main.ts --bundle --format=esm --outfile=docs/v2/dist/main.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v3/main.ts --bundle --format=esm --outfile=docs/v3/dist/main.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v3/help.ts --bundle --format=esm --outfile=docs/v3/dist/help.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v4/main.ts --bundle --format=esm --outfile=docs/v4/dist/main.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v4/help.ts --bundle --format=esm --outfile=docs/v4/dist/help.js --log-level=warning
"${ESBUILD:-esbuild}" studio-v4/approve.ts --bundle --platform=node --format=esm --outfile=scripts/approve.mjs --log-level=warning
"${ESBUILD:-esbuild}" checks/final-check.ts --bundle --platform=node --format=esm --outfile=scripts/final-check.mjs --log-level=warning
v=$(date +%Y%m%d%H%M%S)
sed -i '' -E "s#\./studio\.css(\?v=[0-9]+)?#./studio.css?v=$v#; s#\./dist/main\.js(\?v=[0-9]+)?#./dist/main.js?v=$v#" docs/index.html
sed -i '' -E "s#\./v2\.css(\?v=[0-9]+)?#./v2.css?v=$v#; s#\./dist/main\.js(\?v=[0-9]+)?#./dist/main.js?v=$v#; s#\.\./studio\.css(\?v=[0-9]+)?#../studio.css?v=$v#" docs/v2/index.html
sed -i '' -E "s#\./v3\.css(\?v=[0-9]+)?#./v3.css?v=$v#; s#\./dist/main\.js(\?v=[0-9]+)?#./dist/main.js?v=$v#; s#\.\./studio\.css(\?v=[0-9]+)?#../studio.css?v=$v#" docs/v3/index.html
sed -i '' -E "s#\./v4\.css(\?v=[0-9]+)?#./v4.css?v=$v#; s#\./dist/main\.js(\?v=[0-9]+)?#./dist/main.js?v=$v#; s#\.\./studio\.css(\?v=[0-9]+)?#../studio.css?v=$v#" docs/v4/index.html
echo "built $v"
