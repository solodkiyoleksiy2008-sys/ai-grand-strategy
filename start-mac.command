#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js не знайдено. Встановіть версію LTS з https://nodejs.org і запустіть цей файл ще раз."
  open "https://nodejs.org"
  read -n 1 -s -r -p "Натисніть будь-яку клавішу..."
  exit 1
fi
node scripts/launch.js
