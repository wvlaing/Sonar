import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[3]  # Repo root is 3 folders up from here
FRONTEND_DIR = ROOT_DIR / "frontend"
FRONTEND_DIST = FRONTEND_DIR / "dist"  # what `npm run build` makes


# The whole database is this one file. Copy the data folder to move your data.
DB_PATH = ROOT_DIR / "data" / "sonar.db"

# Where the website listens. 0.0.0.0 = reachable from other machines on the network;
# use 127.0.0.1 to keep it to this computer.
WEB_HOST = os.environ.get("WEB_HOST", "0.0.0.0")
WEB_PORT = int(os.environ.get("WEB_PORT", "8000"))


# Jobs are kept until they are this many days old (by `posted`): just under a year.
# Cleaning starts by deleting older ones from jobs_raw, and jobs_clean is rebuilt from
# what is left. Known flaw, accepted for simplicity: see README.MD.
MAX_AGE_KEPT_DAYS = 360

# The page's settings (gear icon) are saved in the database. These are what they start
# as, and the most each may be set to. "Days shown" can't go past MAX_AGE_KEPT_DAYS,
# since older jobs are gone anyway.
DEFAULT_SHOWN_DAYS = 30
DEFAULT_PAGE_SIZE = 500
MAX_PAGE_SIZE = 5000

# A refresh of a newest-first site stops after this many jobs in a row that are
# already saved. Lower is faster but riskier: a new job hiding below a run of saved
# ones is missed until a full pull.
KNOWN_JOB_BUFFER = 15
