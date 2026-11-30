# Tracking Watchdog

[![tests](https://github.com/Tharuni09/tracking-watchdog/actions/workflows/tests.yml/badge.svg)](https://github.com/Tharuni09/tracking-watchdog/actions/workflows/tests.yml)

**An automated monitor that catches broken conversion tracking in paid search accounts before it quietly wrecks bidding.**

Smart Bidding is only as good as the conversion signal it learns from. When a tag gets dropped in a site redesign, a GTM container gets unpublished, or a form starts double-firing, the ad platform doesn't throw an error. It just keeps bidding on bad data. By the time someone notices in a monthly report, the algorithm has spent weeks optimizing toward the wrong thing.

Tracking Watchdog checks every account on a schedule, compares recent conversion behavior against each account's own baseline, verifies that tags are still present on live landing pages, and sends an alert with a likely cause when something looks wrong.

---

## What it catches

| Check | What it looks for | Typical real-world cause |
|---|---|---|
| **Silent action** | A conversion action that normally fires has recorded zero conversions for several days while clicks are normal | Tag removed in a site update, form swapped, thank-you page URL changed |
| **Sharp drop** | Conversion rate falls well below the action's 28-day baseline | Partial tag breakage, consent banner blocking tags, broken form on one template |
| **Spike** | Conversions jump far above baseline while clicks don't | Duplicate firing, tag on every page instead of the confirmation page, page reloads |
| **No primary goal** | No enabled conversion action is set as primary | Goal settings changed, actions accidentally demoted — bidding has nothing to optimize to |
| **Missing tag on landing page** | Expected GTM container / Google tag not found in the HTML of top landing pages | Container removed, new page template launched without the snippet |
| **Traffic outage** | Clicks themselves collapsed | Rules out tracking — the problem is delivery, billing or a paused campaign |

Each alert separates *tracking* problems from *traffic* problems, because a conversion drop with a click drop is a different conversation from a conversion drop with steady clicks.

## How it works

```
 ┌───────────────────────┐     daily     ┌─────────────────────────────┐
 │ Google Ads MCC Script │ ────────────▶ │  For each monitored account │
 └───────────────────────┘               └──────────────┬──────────────┘
                                                        │
        ┌───────────────────────────┬───────────────────┼─────────────────────────┐
        ▼                           ▼                   ▼                         ▼
 Conversion actions          Daily conversions     Daily clicks           Top landing pages
 (status, primary)           per action (35 days)  (35 days)              (fetch HTML, look
                                                                           for GTM / gtag IDs)
        └───────────────────────────┴──────────┬────────┴─────────────────────────┘
                                               ▼
                               Baseline vs. recent window rules
                                               ▼
                         ┌─────────────────────┴─────────────────────┐
                         ▼                                           ▼
                Google Sheet log (every run)                Email alert (issues only)
```

- **Recent window:** last 3 complete days (configurable)
- **Baseline:** the 28 days before that
- Thresholds are configurable per run, and low-volume actions are skipped so the alerts aren't noisy

## Repo layout

```
tracking-watchdog/
├── src/
│   ├── ads-script/
│   │   └── tracking_watchdog.js   # v1 — runs inside Google Ads (MCC script)
│   └── tracking_watchdog/         # v2 — Python detection engine (testable, platform-agnostic)
│       ├── __init__.py
│       ├── __main__.py
│       ├── detect.py
│       └── models.py
├── tests/
│   └── test_detect.py
├── examples/
│   └── sample_daily_metrics.csv
├── .github/workflows/tests.yml
├── docs/
│   ├── setup.md
│   ├── detection-rules.md
│   └── progress-log.md
└── README.md
```

## Quick start

### v1 — Google Ads Script (no infrastructure needed)

1. In your Google Ads **manager account**, go to *Tools → Bulk actions → Scripts* and create a new script.
2. Paste in `src/ads-script/tracking_watchdog.js`.
3. Edit the `CONFIG` block at the top: account IDs, alert email, the Google Sheet URL, and the GTM/Google tag IDs you expect to see on each site.
4. Preview once, then schedule it **daily**.

Full walkthrough: [`docs/setup.md`](docs/setup.md)

### v2 — Python detection engine

```bash
pip install -e ".[dev]"
python -m tracking_watchdog examples/sample_daily_metrics.csv
pytest
```

The Python engine runs the same rules on any daily export (Google Ads, Microsoft Ads, GA4, a warehouse table), so the logic isn't tied to one ad platform.

## Roadmap

- [x] **v1** — Google Ads Script: daily checks, Sheet log, email alerts
- [x] **v1.1** — Landing page tag verification (GTM container / Google tag present)
- [x] **v2** — Python rules engine with unit tests, CSV input
- [ ] **v2.1** — Microsoft Ads + GA4 inputs (cross-checking platform conversions against GA4 key events)
- [ ] **v3** — Statistical anomaly detection (seasonality-aware baselines instead of fixed thresholds)
- [ ] **v4** — Agent layer: an LLM that reads the alert, checks change history and the GTM container version, and writes a plain-English diagnosis with a suggested fix
- [ ] Slack alerts

## Why I built this

I'm a Senior PPC Specialist, and most of my work comes down to measurement and conversion tracking diagnostics. The most expensive problems I've seen weren't bad bids. They were bad signals that nobody caught for weeks. I'm also finishing an M.S. in Artificial Intelligence, and this project sits where the two meet: automated bidding is a machine learning system, and signal quality is its training data.

## License

MIT
