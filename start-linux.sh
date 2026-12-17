#!/usr/bin/env bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js не знайдено. Встановіть Node.js 20.12+ (https://nodejs.org або менеджер пакетів) і запустіть ще раз."
  exit 1
fi
exec node scripts/launch.js
