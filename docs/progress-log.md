# Progress log

Short notes on what changed, what I learned, and what's next.

## Oct 2026 — v1: Google Ads Script
- Built the first version as a Google Ads MCC script. It runs daily, checks conversion actions, and logs results to a Google Sheet with email alerts.
- Scoped to a few accounts I manage before rolling it out further.
- Added a GTM tag check on landing pages.
- **Learned:** GTM containers on some client sites can't be read without GTM account access, so I check the live page HTML instead of the container itself.

## Nov 2026 — v2: Python rules engine
- Pulled the detection logic out into a platform-agnostic Python package with unit tests, so the same rules can run on Microsoft Ads, GA4, or warehouse exports.
- Switched drop detection from raw conversions to **conversion rate**, which cut false alarms when budgets or seasonality move clicks and conversions together.
- Downgrade severity when traffic is also down, which separates *tracking* problems from *delivery* problems.

## Next
- [ ] Microsoft Ads and GA4 inputs, plus a cross-check of platform conversions against GA4 key events
- [ ] Seasonality-aware baselines (day-of-week, then a forecasting model)
- [ ] Agent layer: an LLM reads the alert plus change history and writes a diagnosis with a suggested fix
