"""Data models for Tracking Watchdog."""
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class Severity(str, Enum):
    HIGH = "HIGH"
    MEDIUM = "MEDIUM"
    LOW = "LOW"
    OK = "OK"


@dataclass(frozen=True)
class Config:
    recent_days: int = 3
    baseline_days: int = 28
    min_baseline_daily_conv: float = 0.5
    drop_threshold: float = 0.6
    spike_multiplier: float = 3.0
    click_drop_threshold: float = 0.6
    min_baseline_daily_clicks: float = 10.0


@dataclass
class Finding:
    severity: Severity
    check: str
    detail: str
    account: str = ""
    subject: str = ""

    def to_dict(self) -> dict:
        return {
            "severity": self.severity.value,
            "check": self.check,
            "account": self.account,
            "subject": self.subject,
            "detail": self.detail,
        }


@dataclass
class AccountData:
    """Daily metrics for one ad account.

    clicks:       {date: clicks}
    conversions:  {action_name: {date: conversions}}
    primary:      set of action names that are primary goals
    """

    account: str
    clicks: dict[str, float] = field(default_factory=dict)
    conversions: dict[str, dict[str, float]] = field(default_factory=dict)
    primary: set[str] = field(default_factory=set)
