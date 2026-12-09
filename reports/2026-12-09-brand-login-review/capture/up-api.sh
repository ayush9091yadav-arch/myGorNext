#!/bin/bash
. /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/env.sh
cd /home/sa/Desktop/GroNext/mygronext-brandfable/apps/sync-worker && nohup fnm exec --using=26.13.1 node dist/main.js > /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/worker.log 2>&1 &
cd /home/sa/Desktop/GroNext/mygronext-brandfable/apps/api && nohup fnm exec --using=26.13.1 node dist/main.js > /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/api.log 2>&1 &
