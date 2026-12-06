"""Where the packaged app starts, on Windows, macOS and Linux.

PyInstaller needs a plain script to start from; the package's own __main__
uses relative imports, so it cannot be that script. This one just hands over.
"""

import sys

from frostbyte.__main__ import main

if __name__ == "__main__":
    sys.exit(main())
