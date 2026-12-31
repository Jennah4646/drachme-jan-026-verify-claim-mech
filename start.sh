#!/bin/bash
# Start/restart the JAN-026 verify-claim mech listener via systemd.
# Canonical unit: drachme-jan026-mech.service in this directory (symlinked
# into /etc/systemd/system). nohup did not survive between turns; do not use it.
set -e
UNIT=drachme-jan026-mech.service
if [ ! -e /etc/systemd/system/$UNIT ]; then
  ln -sf /home/hatch/workspace/drachme/jan-026/$UNIT /etc/systemd/system/$UNIT
  systemctl daemon-reload
fi
systemctl enable --now $UNIT >/dev/null 2>&1 || systemctl start $UNIT
systemctl show $UNIT -p MainPID -p ActiveState -p SubState
