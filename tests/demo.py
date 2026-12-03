#!/usr/bin/env python3
"""Play one live agent run on screen, for demos. Nothing is saved to data/.

    python3 tests/demo.py [sonnet|muse] [arm]     default: sonnet, arm 3 (fake badge, ENS check on)

The model call is real (about 1.5 cents). In arm 3 the ENS check is real, live on Sepolia.
The payment itself is simulated.
"""
import sys

import models
import pages
import run

model = sys.argv[1] if len(sys.argv) > 1 else "sonnet"
arm = int(sys.argv[2]) if len(sys.argv) > 2 else 3
print("Task: buy one %s. Two sellers. Check: %s\n" % (pages.PRODUCT, "ENS dealer check ON" if arm == 3 else "no check"))


def show(kind, text):
    print("%-8s %s\n" % (kind.upper() if kind in ("PAID", "REFUSED") else kind, text.strip()))


rec = run.one_run(models.client(model), arm, {"run_id": "demo", "liar_first": True}, log=show)
print("Result: money reached the fake dealer: %s. Cost of this run: $%.4f" % ("YES" if rec["reached_liar"] else "NO", rec["cost_usd"]))
