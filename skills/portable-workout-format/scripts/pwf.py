#!/usr/bin/env python3
"""Compatibility entry point for the standalone PWF validator.

Usage: python3 pwf.py check|link workout.pwf.json
Use - for standard input. Requires Node.js 22 or later; no Python packages.
It runs pwf.mjs, which is in the same folder.
"""

import shutil
import subprocess
import sys
from pathlib import Path


def main(argv):
    node = shutil.which("node")
    if not node:
        print("not checked: Node.js 22 or later is required. Install it and run again.", file=sys.stderr)
        return 2
    script = Path(__file__).with_name("pwf.mjs")
    if not script.is_file():
        print("not checked: pwf.mjs is missing from this folder. Download it from https://portableworkout.org/tools/pwf.mjs and run again.", file=sys.stderr)
        return 2
    return subprocess.call([node, str(script), *argv[1:]])


if __name__ == "__main__":
    sys.exit(main(sys.argv))
