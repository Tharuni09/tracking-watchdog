"""Tracking Watchdog — detect conversion tracking breaks in paid media accounts."""
from .detect import run_checks, check_tags_in_html, load_csv
from .models import AccountData, Config, Finding, Severity

__all__ = ["run_checks", "check_tags_in_html", "load_csv", "AccountData", "Config", "Finding", "Severity"]
__version__ = "0.2.0"
