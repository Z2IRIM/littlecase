"""Isolated administrative entry point, independent of user site packages and working directory."""
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
import host

host.main()
