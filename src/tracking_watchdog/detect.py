"""Rules engine for Tracking Watchdog.

Mirrors the checks in src/ads-script/tracking_watchdog.js so the same logic can
run on any daily export (Google Ads, Microsoft Ads, GA4, a warehouse table).

Usage:
    python -m tracking_watchdog path/to/daily_metrics.csv [--as-of YYYY-MM-DD]

CSV columns: account, date, conversion_action, conversions, clicks, is_primary
  - One row per account/date/conversion_action.
  - `clicks` is the account's total clicks for that date (repeated per row is fine).
  - `is_primary` is true/false.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import defaultdict
from datetime import date, timedelta
from typing import Iterable

from .models import AccountData, Config, Finding, Severity


# ---------------------------------------------------------------------------
# Windows
# ---------------------------------------------------------------------------

def build_windows(as_of: date, cfg: Config) -> tuple[list[str], list[str]]:
    """Recent window = the `recent_days` complete days before `as_of`.
    Baseline = the `baseline_days` before that."""
    recent = [(as_of - timedelta(days=i)).isoformat() for i in range(1, cfg.recent_days + 1)]
    baseline = [
        (as_of - timedelta(days=i)).isoformat()
        for i in range(cfg.recent_days + 1, cfg.recent_days + cfg.baseline_days + 1)
    ]
    return recent, baseline


def avg_over(by_date: dict[str, float], dates: list[str]) -> float:
    if not dates:
        return 0.0
    return sum(float(by_date.get(d, 0)) for d in dates) / len(dates)


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------

def check_primary_goal(data: AccountData) -> list[Finding]:
    if not data.conversions:
        return [Finding(Severity.HIGH, "no_conversion_actions",
                        "No conversion actions found. Bidding has no conversion signal.",
                        account=data.account)]
    if not data.primary:
        return [Finding(Severity.HIGH, "no_primary_goal",
                        "No conversion action is set as primary. Conversion-based bidding has nothing to optimize to.",
                        account=data.account)]
    return []


def traffic_is_down(recent_clicks: float, base_clicks: float, cfg: Config) -> bool:
    if base_clicks < cfg.min_baseline_daily_clicks:
        return False
    return (recent_clicks - base_clicks) / base_clicks <= -cfg.click_drop_threshold


def check_traffic(data: AccountData, recent: list[str], baseline: list[str], cfg: Config) -> list[Finding]:
    r, b = avg_over(data.clicks, recent), avg_over(data.clicks, baseline)
    if traffic_is_down(r, b, cfg):
        change = (r - b) / b
        return [Finding(Severity.MEDIUM, "traffic_drop",
                        f"Clicks down {abs(change):.0%} vs baseline ({r:.1f}/day vs {b:.1f}/day). "
                        "Check delivery, budgets and billing before suspecting tracking.",
                        account=data.account)]
    return []


def check_actions(data: AccountData, recent: list[str], baseline: list[str], cfg: Config) -> list[Finding]:
    out: list[Finding] = []
    clicks_r, clicks_b = avg_over(data.clicks, recent), avg_over(data.clicks, baseline)
    down = traffic_is_down(clicks_r, clicks_b, cfg)

    for action, series in sorted(data.conversions.items()):
        base = avg_over(series, baseline)
        rec = avg_over(series, recent)
        is_primary = action in data.primary
        subject = action + (" [primary]" if is_primary else "")

        if base < cfg.min_baseline_daily_conv:
            continue  # too low-volume to judge

        if rec == 0:
            out.append(Finding(
                Severity.MEDIUM if down else Severity.HIGH, "silent_action",
                f"Zero conversions in the last {cfg.recent_days} days (baseline {base:.1f}/day). "
                + ("Traffic is also down, so this may be delivery, not tracking."
                   if down else "Clicks are normal — likely a broken or removed tag."),
                account=data.account, subject=subject))
            continue

        # Use conversion rate when click data exists so traffic swings don't cause false alarms
        use_rate = clicks_b > 0 and clicks_r > 0
        if use_rate:
            change = (rec / clicks_r - base / clicks_b) / (base / clicks_b)
            label = "Conversion rate"
        else:
            change = (rec - base) / base
            label = "Conversions"

        if change <= -cfg.drop_threshold:
            out.append(Finding(
                Severity.HIGH if is_primary else Severity.MEDIUM, "sharp_drop",
                f"{label} down {abs(change):.0%} vs baseline ({rec:.1f}/day vs {base:.1f}/day). "
                "Check for partial tag breakage, consent mode changes, or a broken form.",
                account=data.account, subject=subject))
        elif change >= cfg.spike_multiplier - 1:
            out.append(Finding(
                Severity.MEDIUM, "spike",
                f"{label} {1 + change:.1f}x baseline ({rec:.1f}/day vs {base:.1f}/day) without matching "
                "traffic growth. Check for duplicate firing or a tag on the wrong page.",
                account=data.account, subject=subject))
    return out


def check_tags_in_html(html: str, expected_ids: Iterable[str], url: str = "", account: str = "") -> list[Finding]:
    """Confirm expected GTM / Google tag IDs appear in a page's HTML."""
    missing = [tag for tag in expected_ids if tag not in html]
    if missing:
        return [Finding(Severity.HIGH, "tag_missing",
                        f"Expected tag(s) not found in page HTML: {', '.join(missing)}.",
                        account=account, subject=url)]
    return []


def run_checks(data: AccountData, as_of: date, cfg: Config | None = None) -> list[Finding]:
    cfg = cfg or Config()
    recent, baseline = build_windows(as_of, cfg)
    findings = (
        check_primary_goal(data)
        + check_traffic(data, recent, baseline, cfg)
        + check_actions(data, recent, baseline, cfg)
    )
    return findings or [Finding(Severity.OK, "all_clear", "No tracking issues detected.", account=data.account)]


# ---------------------------------------------------------------------------
# CSV input / CLI
# ---------------------------------------------------------------------------

def load_csv(path: str) -> dict[str, AccountData]:
    accounts: dict[str, AccountData] = {}
    conv: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            acct = row["account"].strip()
            d = row["date"].strip()
            action = row["conversion_action"].strip()
            data = accounts.setdefault(acct, AccountData(account=acct))
            data.clicks[d] = float(row.get("clicks") or 0)
            conv[acct][action][d] = conv[acct][action].get(d, 0) + float(row.get("conversions") or 0)
            if str(row.get("is_primary", "")).strip().lower() in {"true", "1", "yes"}:
                data.primary.add(action)
    for acct, actions in conv.items():
        accounts[acct].conversions = {a: dict(s) for a, s in actions.items()}
    return accounts


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Detect conversion tracking breaks from daily metrics.")
    p.add_argument("csv_path")
    p.add_argument("--as-of", help="Date to evaluate from (YYYY-MM-DD). Defaults to the day after the latest date in the file.")
    p.add_argument("--json", action="store_true", help="Output JSON instead of text.")
    args = p.parse_args(argv)

    accounts = load_csv(args.csv_path)
    if args.as_of:
        as_of = date.fromisoformat(args.as_of)
    else:
        latest = max(d for a in accounts.values() for d in a.clicks)
        as_of = date.fromisoformat(latest) + timedelta(days=1)

    findings = [f for a in accounts.values() for f in run_checks(a, as_of)]

    if args.json:
        json.dump([f.to_dict() for f in findings], sys.stdout, indent=2)
        print()
    else:
        for f in findings:
            subj = f" — {f.subject}" if f.subject else ""
            print(f"[{f.severity.value}] {f.account} — {f.check}{subj}\n    {f.detail}")
    return 1 if any(f.severity == Severity.HIGH for f in findings) else 0


if __name__ == "__main__":
    raise SystemExit(main())
