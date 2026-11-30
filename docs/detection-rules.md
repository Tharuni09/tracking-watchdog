# Detection rules

All rules compare a **recent window** (default: last 3 complete days) against a **baseline** (default: the 28 days before it). Values are daily averages.

## Order of evaluation
1. **Account-level goal checks.** Are there enabled conversion actions? Is at least one set as primary?
2. **Traffic check.** Did clicks fall 60% or more? If so, the account gets a `traffic_drop` finding, and any conversion alerts are read with that in mind.
3. **Per-action checks.** These run only on actions averaging at least 0.5 conversions/day in the baseline.

## Per-action rules

### `silent_action`
`recent_avg == 0` while the baseline is above the minimum.
- **HIGH** when traffic is normal (most likely a removed tag)
- **MEDIUM** when traffic also dropped (could be delivery)

### `sharp_drop`
Conversion **rate** (conversions ÷ clicks) is down 60% or more from baseline. Raw conversions are used only when there's no click data.
- **HIGH** for primary actions (bidding is directly affected)
- **MEDIUM** for secondary actions

Using rate instead of raw counts means a budget cut or seasonal dip, where clicks and conversions fall together, doesn't set off a false alarm.

### `spike`
Conversion rate is 3x baseline or more. That usually means duplicate firing, a tag firing on every page view, or a thank-you page that can be reloaded or bookmarked.

## Landing page rules

### `tag_missing`
An expected GTM / Google tag ID is missing from the raw HTML of a top landing page. **HIGH.**

### `landing_page_error`
A top landing page returns HTTP 4xx/5xx. **HIGH.** Ads are paying for clicks to a broken page.

## Known blind spots (and what's next)
- **Fixed thresholds ignore seasonality.** A planned promo can trip `spike`. v3 will move to seasonality-aware baselines (day-of-week profiles, then a forecasting model with prediction intervals).
- **Raw HTML can't see JS-injected or consent-gated tags.** A headless browser check is on the roadmap.
- **Conversion lag.** Actions with long lag (offline imports, long sales cycles) need a longer `RECENT_DAYS` or should be excluded.
