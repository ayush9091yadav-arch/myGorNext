#!/bin/bash
. /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/env.sh
export PORT=3399 BRAND_VIEW_PRICES=false
cd /home/sa/Desktop/GroNext/mygronext-brandfable/apps/api && nohup fnm exec --using=26.13.1 node dist/main.js > /tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/api2.log 2>&1 &
