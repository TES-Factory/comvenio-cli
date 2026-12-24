"""The simulation of the tournament hub, given only by commands of the comvenio CLI: the real CLI, the real connector and
four real services; sign-in, gateway, roles and the providers for mail and push are played. The way of a run is the one of
../clubs/driver.py.

    python driver.py <commit of the CLI> <empty run folder> [--scenes lines,venue,...] [--code <folder>] [--keep]

SIM_CLUBS names the environment file (README.md)."""
import sys

import setting

if __name__ == "__main__":
    sys.exit(setting.driver.main())
