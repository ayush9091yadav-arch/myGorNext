#!/bin/bash
# restart the Expo web build (CI mode does not watch files)
pkill -f "[e]xpo start --web --port 839[7]"; sleep 2
cd /home/sa/Desktop/GroNext/mygronext-brandfable/apps/mobile && EXPO_OVERRIDE_METRO_CONFIG=/tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/metro/metro.config.js API_BASE_URL=http://localhost:3398 EXPO_NO_TELEMETRY=1 CI=1 nohup fnm exec --using=26.13.1 pnpm exec expo start --web --port 8397 --clear > /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/expo.log 2>&1 &
for i in $(seq 1 60); do sleep 2; curl -s -o /dev/null http://localhost:8397/ && break; done
# warm the bundle
curl -s -o /dev/null "http://localhost:8397/$(curl -s http://localhost:8397/ | grep -o 'src="[^"]*bundle[^"]*"' | head -1 | sed 's/src="\///; s/"//')"
echo up
