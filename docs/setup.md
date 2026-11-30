# Setup — Google Ads Script (v1)

## 1. Create the log sheet
Create a blank Google Sheet and copy its URL. The script adds a `Watchdog Log` tab on the first run.

## 2. Pick the accounts to monitor
Choose either:
- **By ID:** list customer IDs in `CONFIG.ACCOUNT_IDS` (up to 50 per run), or
- **By label:** in the MCC, apply an account label (default `Watchdog`) to each account and leave `ACCOUNT_IDS` empty.

Start small. Roll it out to 2–3 accounts you know well, check the alerts for a week, then expand.

## 3. Add expected tags (optional, recommended)
For each account, list the tag IDs that should be on its landing pages:

```js
EXPECTED_TAGS: {
  '123-456-7890': ['GTM-ABC1234'],
  '234-567-8901': ['GTM-XYZ9876', 'AW-111111111'],
}
```

The script fetches the top landing pages by clicks over the last 7 days and checks that the raw HTML contains these IDs.

> **Limitation:** If a site loads its tags only after consent, or injects the GTM snippet with client-side JavaScript, the ID won't be in the raw HTML. Leave those sites out of `EXPECTED_TAGS` and check them with Tag Assistant instead.

## 4. Install the script
1. Open the MCC → *Tools → Bulk actions → Scripts* → **+**
2. Paste `src/ads-script/tracking_watchdog.js`
3. Fill in `CONFIG`
4. **Authorize**, then **Preview**. Check the logs for errors.
5. Set the frequency to **Daily**. Early morning works best, so yesterday's data is mostly complete.

## 5. Tune thresholds
| Setting | Default | Raise it if… | Lower it if… |
|---|---|---|---|
| `RECENT_DAYS` | 3 | low-volume accounts throw false alarms | you want faster detection on high-volume accounts |
| `DROP_THRESHOLD` | 0.6 | you get noisy drop alerts | real breaks slip through |
| `SPIKE_MULTIPLIER` | 3.0 | promos/seasonality trigger alerts | double-firing slips through |
| `MIN_BASELINE_DAILY_CONV` | 0.5 | tiny actions are noisy | you need coverage on small actions |

## Running the Python engine on an export
Export daily data with columns `account, date, conversion_action, conversions, clicks, is_primary`, then:

```bash
pip install -e ".[dev]"
python -m tracking_watchdog my_export.csv
python -m tracking_watchdog my_export.csv --json > findings.json
```

The command exits with code `1` when any HIGH-severity issue is found, so it can gate a scheduled job or CI step.
