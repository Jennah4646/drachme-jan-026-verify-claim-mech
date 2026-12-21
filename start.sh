#!/bin/bash
# Start/restart the JAN-026 verify-claim mech listener.
cd /home/hatch/workspace/drachme || exit 1
if [ -f jan-026/handler.pid ] && kill -0 "$(cat jan-026/handler.pid)" 2>/dev/null; then
  echo "already running pid $(cat jan-026/handler.pid)"; exit 0
fi
BASE_RPC=https://base-rpc.publicnode.com nohup node jan-026/handler.mjs >> jan-026/handler.out 2>&1 &
echo $! > jan-026/handler.pid
echo "started pid $!"
