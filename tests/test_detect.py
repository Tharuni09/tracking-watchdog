from datetime import date, timedelta

from tracking_watchdog import AccountData, Config, Severity, check_tags_in_html, run_checks

AS_OF = date(2026, 11, 30)
CFG = Config()


def days_back(n_from: int, n_to: int):
    return [(AS_OF - timedelta(days=i)).isoformat() for i in range(n_from, n_to + 1)]


RECENT = days_back(1, 3)
BASELINE = days_back(4, 31)


def make_account(base_conv=10, recent_conv=10, base_clicks=200, recent_clicks=200, primary=True, action="Lead Form"):
    data = AccountData(account="Test Account")
    for d in BASELINE:
        data.clicks[d] = base_clicks
    for d in RECENT:
        data.clicks[d] = recent_clicks
    series = {d: base_conv for d in BASELINE}
    series.update({d: recent_conv for d in RECENT})
    data.conversions[action] = series
    if primary:
        data.primary.add(action)
    return data


def checks(findings):
    return {f.check for f in findings}


def test_healthy_account_is_all_clear():
    f = run_checks(make_account(), AS_OF, CFG)
    assert checks(f) == {"all_clear"}
    assert f[0].severity == Severity.OK


def test_silent_action_with_normal_traffic_is_high():
    f = run_checks(make_account(recent_conv=0), AS_OF, CFG)
    silent = [x for x in f if x.check == "silent_action"]
    assert silent and silent[0].severity == Severity.HIGH
    assert "broken or removed tag" in silent[0].detail


def test_silent_action_with_traffic_outage_is_downgraded():
    f = run_checks(make_account(recent_conv=0, recent_clicks=20), AS_OF, CFG)
    assert "traffic_drop" in checks(f)
    silent = [x for x in f if x.check == "silent_action"][0]
    assert silent.severity == Severity.MEDIUM


def test_sharp_drop_on_primary_is_high():
    f = run_checks(make_account(base_conv=10, recent_conv=2), AS_OF, CFG)
    drop = [x for x in f if x.check == "sharp_drop"][0]
    assert drop.severity == Severity.HIGH


def test_proportional_traffic_drop_is_not_a_tracking_issue():
    # Clicks and conversions both fall 40% -> conversion rate steady -> no sharp_drop
    f = run_checks(make_account(base_conv=10, recent_conv=6, base_clicks=200, recent_clicks=120), AS_OF, CFG)
    assert "sharp_drop" not in checks(f)


def test_spike_flags_duplicate_firing():
    f = run_checks(make_account(base_conv=10, recent_conv=40), AS_OF, CFG)
    assert "spike" in checks(f)


def test_low_volume_actions_are_skipped():
    f = run_checks(make_account(base_conv=0.2, recent_conv=0), AS_OF, CFG)
    assert "silent_action" not in checks(f)


def test_no_primary_goal():
    f = run_checks(make_account(primary=False), AS_OF, CFG)
    assert "no_primary_goal" in checks(f)


def test_tag_check():
    html = '<script>(function(w,d,s,l,i){})(window,document,"script","dataLayer","GTM-ABC1234");</script>'
    assert check_tags_in_html(html, ["GTM-ABC1234"]) == []
    missing = check_tags_in_html(html, ["GTM-ABC1234", "AW-999"], url="https://example.com")
    assert missing and "AW-999" in missing[0].detail
