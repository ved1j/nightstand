#!/bin/sh
cd "$(dirname "$0")" || exit 1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
if [ -x "$JSC" ]; then exec "$JSC" -m core.test.js; fi
exec node --experimental-default-type=module core.test.js
