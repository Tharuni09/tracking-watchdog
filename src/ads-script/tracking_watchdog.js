/**
 * Tracking Watchdog — Google Ads MCC Script (v1)
 *
 * Runs daily from a manager account. For each monitored account it:
 *   1. Lists enabled conversion actions and checks at least one is primary
 *   2. Compares recent conversions per action against that action's baseline
 *      (silent action, sharp drop, spike)
 *   3. Checks clicks so traffic outages aren't mistaken for tracking breaks
 *   4. Fetches the top landing pages and confirms expected tag IDs are present
 * Every finding is logged to a Google Sheet; issues are emailed.
 *
 * Setup: see docs/setup.md
 */

var CONFIG = {
  // Customer IDs to monitor (format: '123-456-7890'). Max 50 per run.
  ACCOUNT_IDS: [
    // '123-456-7890',
  ],

  // Alternatively, monitor every account that has this account-level label.
  // Leave '' to use ACCOUNT_IDS only.
  ACCOUNT_LABEL: 'Watchdog',

  // Where to send alerts (comma-separated).
  ALERT_EMAILS: 'you@example.com',

  // Google Sheet for the run log. Create a blank sheet and paste its URL.
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/YOUR_SHEET_ID/edit',

  // Tag IDs you expect to find in landing page HTML, keyed by customer ID.
  // Accepts GTM container IDs (GTM-XXXX), Google tag IDs (G-XXXX / AW-XXXX).
  EXPECTED_TAGS: {
    // '123-456-7890': ['GTM-ABC1234', 'AW-111111111'],
  },

  // Detection windows (days). Recent window ends yesterday.
  RECENT_DAYS: 3,
  BASELINE_DAYS: 28,

  // Rule thresholds
  MIN_BASELINE_DAILY_CONV: 0.5, // skip actions too small to judge
  DROP_THRESHOLD: 0.6,          // flag if conv rate falls 60%+ below baseline
  SPIKE_MULTIPLIER: 3.0,        // flag if conversions are 3x+ baseline
  CLICK_DROP_THRESHOLD: 0.6,    // clicks down 60%+ = traffic problem, not tracking
  MIN_BASELINE_DAILY_CLICKS: 10,

  // Landing page check
  LANDING_PAGES_TO_CHECK: 3
};

var SEVERITY = { HIGH: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW', OK: 'OK' };

function main() {
  var selector = AdsManagerApp.accounts();
  if (CONFIG.ACCOUNT_IDS.length > 0) {
    selector = selector.withIds(CONFIG.ACCOUNT_IDS);
  } else if (CONFIG.ACCOUNT_LABEL) {
    selector = selector.withCondition("LabelNames CONTAINS '" + CONFIG.ACCOUNT_LABEL + "'");
  } else {
    throw new Error('Set ACCOUNT_IDS or ACCOUNT_LABEL in CONFIG.');
  }
  selector.executeInParallel('checkAccount', 'reportResults');
}

/** Runs inside each child account. Returns a JSON string of findings. */
function checkAccount() {
  var account = AdsApp.currentAccount();
  var cid = account.getCustomerId();
  var tz = account.getTimeZone();
  var windows = buildWindows_(tz);
  var findings = [];

  try {
    var actions = getConversionActions_();
    var dailyConv = getDailyConversionsByAction_(windows);
    var dailyClicks = getDailyClicks_(windows);

    findings = findings.concat(checkPrimaryGoal_(actions));

    var traffic = summarizeClicks_(dailyClicks, windows);
    var trafficIssue = checkTraffic_(traffic);
    if (trafficIssue) findings.push(trafficIssue);

    findings = findings.concat(checkActions_(actions, dailyConv, traffic, windows));
    findings = findings.concat(checkLandingPageTags_(cid));
  } catch (e) {
    findings.push(finding_(SEVERITY.HIGH, 'script_error', '', 'Watchdog could not finish: ' + e.message));
  }

  if (findings.length === 0) {
    findings.push(finding_(SEVERITY.OK, 'all_clear', '', 'No tracking issues detected.'));
  }

  return JSON.stringify({ cid: cid, name: account.getName(), findings: findings });
}

/** Runs once in the manager account after all children finish. */
function reportResults(results) {
  var runTime = new Date();
  var rows = [];
  var issues = [];

  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (r.getStatus() !== 'OK') {
      var err = finding_(SEVERITY.HIGH, 'script_error', '', r.getError());
      rows.push(logRow_(runTime, r.getCustomerId(), '', err));
      issues.push({ cid: r.getCustomerId(), name: '', f: err });
      continue;
    }
    var data = JSON.parse(r.getReturnValue());
    data.findings.forEach(function (f) {
      rows.push(logRow_(runTime, data.cid, data.name, f));
      if (f.severity === SEVERITY.HIGH || f.severity === SEVERITY.MEDIUM) {
        issues.push({ cid: data.cid, name: data.name, f: f });
      }
    });
  }

  writeToSheet_(rows);
  if (issues.length > 0) sendAlert_(issues);
  Logger.log('Run complete: ' + rows.length + ' log rows, ' + issues.length + ' issues.');
}

// ---------------------------------------------------------------------------
// Data pulls
// ---------------------------------------------------------------------------

function getConversionActions_() {
  var q = 'SELECT conversion_action.id, conversion_action.name, conversion_action.status, ' +
          'conversion_action.primary_for_goal, conversion_action.category ' +
          'FROM conversion_action WHERE conversion_action.status = ENABLED';
  var rows = AdsApp.search(q);
  var actions = [];
  while (rows.hasNext()) {
    var ca = rows.next().conversionAction;
    actions.push({
      id: String(ca.id),
      name: ca.name,
      primary: ca.primaryForGoal === true,
      category: ca.category
    });
  }
  return actions;
}

/** Returns { actionName: { 'yyyy-MM-dd': conversions } } */
function getDailyConversionsByAction_(w) {
  var q = 'SELECT segments.conversion_action_name, segments.date, metrics.all_conversions ' +
          'FROM campaign WHERE segments.date BETWEEN "' + w.baselineStart + '" AND "' + w.recentEnd + '"';
  var rows = AdsApp.search(q);
  var out = {};
  while (rows.hasNext()) {
    var row = rows.next();
    var name = row.segments.conversionActionName;
    var date = row.segments.date;
    out[name] = out[name] || {};
    out[name][date] = (out[name][date] || 0) + Number(row.metrics.allConversions || 0);
  }
  return out;
}

/** Returns { 'yyyy-MM-dd': clicks } */
function getDailyClicks_(w) {
  var q = 'SELECT segments.date, metrics.clicks FROM customer ' +
          'WHERE segments.date BETWEEN "' + w.baselineStart + '" AND "' + w.recentEnd + '"';
  var rows = AdsApp.search(q);
  var out = {};
  while (rows.hasNext()) {
    var row = rows.next();
    out[row.segments.date] = Number(row.metrics.clicks || 0);
  }
  return out;
}

function getTopLandingPages_(limit) {
  var q = 'SELECT landing_page_view.unexpanded_final_url, metrics.clicks FROM landing_page_view ' +
          'WHERE segments.date DURING LAST_7_DAYS AND metrics.clicks > 0 ' +
          'ORDER BY metrics.clicks DESC LIMIT ' + limit;
  var rows = AdsApp.search(q);
  var urls = [];
  while (rows.hasNext()) {
    urls.push(rows.next().landingPageView.unexpandedFinalUrl);
  }
  return urls;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function checkPrimaryGoal_(actions) {
  if (actions.length === 0) {
    return [finding_(SEVERITY.HIGH, 'no_conversion_actions', '',
      'No enabled conversion actions. Bidding has no conversion signal.')];
  }
  var primaries = actions.filter(function (a) { return a.primary; });
  if (primaries.length === 0) {
    return [finding_(SEVERITY.HIGH, 'no_primary_goal', '',
      'No enabled conversion action is set as primary. Conversion-based bidding has nothing to optimize to.')];
  }
  return [];
}

function summarizeClicks_(dailyClicks, w) {
  return {
    recentAvg: avgOverDates_(dailyClicks, w.recentDates),
    baselineAvg: avgOverDates_(dailyClicks, w.baselineDates)
  };
}

function checkTraffic_(t) {
  if (t.baselineAvg < CONFIG.MIN_BASELINE_DAILY_CLICKS) return null;
  var change = (t.recentAvg - t.baselineAvg) / t.baselineAvg;
  if (change <= -CONFIG.CLICK_DROP_THRESHOLD) {
    return finding_(SEVERITY.MEDIUM, 'traffic_drop', '',
      'Clicks down ' + pct_(change) + ' vs baseline (' + round_(t.recentAvg) + '/day vs ' +
      round_(t.baselineAvg) + '/day). Check delivery, budgets and billing before suspecting tracking.');
  }
  return null;
}

function checkActions_(actions, dailyConv, traffic, w) {
  var out = [];
  var trafficDown = traffic.baselineAvg >= CONFIG.MIN_BASELINE_DAILY_CLICKS &&
    (traffic.recentAvg - traffic.baselineAvg) / traffic.baselineAvg <= -CONFIG.CLICK_DROP_THRESHOLD;

  actions.forEach(function (a) {
    var series = dailyConv[a.name] || {};
    var base = avgOverDates_(series, w.baselineDates);
    var recent = avgOverDates_(series, w.recentDates);
    var tag = a.primary ? ' [primary]' : '';

    if (base < CONFIG.MIN_BASELINE_DAILY_CONV) return; // too low-volume to judge

    // Silent action
    if (recent === 0) {
      out.push(finding_(trafficDown ? SEVERITY.MEDIUM : SEVERITY.HIGH, 'silent_action', a.name + tag,
        'Zero conversions in the last ' + CONFIG.RECENT_DAYS + ' days (baseline ' + round_(base) + '/day).' +
        (trafficDown ? ' Traffic is also down, so this may be delivery, not tracking.'
                     : ' Clicks are normal — likely a broken or removed tag.')));
      return;
    }

    // Compare conversion RATE where we have click data, so traffic swings don't cause false alarms
    var baseRate = traffic.baselineAvg > 0 ? base / traffic.baselineAvg : null;
    var recentRate = traffic.recentAvg > 0 ? recent / traffic.recentAvg : null;
    var useRate = baseRate !== null && recentRate !== null;
    var change = useRate ? (recentRate - baseRate) / baseRate : (recent - base) / base;
    var label = useRate ? 'Conversion rate' : 'Conversions';

    if (change <= -CONFIG.DROP_THRESHOLD) {
      out.push(finding_(a.primary ? SEVERITY.HIGH : SEVERITY.MEDIUM, 'sharp_drop', a.name + tag,
        label + ' down ' + pct_(change) + ' vs baseline (' + round_(recent) + '/day vs ' + round_(base) +
        '/day). Check for partial tag breakage, consent mode changes, or a broken form.'));
    } else if (change >= CONFIG.SPIKE_MULTIPLIER - 1) {
      out.push(finding_(SEVERITY.MEDIUM, 'spike', a.name + tag,
        label + ' ' + round_(1 + change) + 'x baseline (' + round_(recent) + '/day vs ' + round_(base) +
        '/day) without matching traffic growth. Check for duplicate firing or a tag on the wrong page.'));
    }
  });
  return out;
}

function checkLandingPageTags_(cid) {
  var expected = CONFIG.EXPECTED_TAGS[cid];
  if (!expected || expected.length === 0) return [];

  var out = [];
  var urls = getTopLandingPages_(CONFIG.LANDING_PAGES_TO_CHECK);
  urls.forEach(function (url) {
    var html;
    try {
      var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
      var code = resp.getResponseCode();
      if (code >= 400) {
        out.push(finding_(SEVERITY.HIGH, 'landing_page_error', url, 'Landing page returned HTTP ' + code + '.'));
        return;
      }
      html = resp.getContentText();
    } catch (e) {
      out.push(finding_(SEVERITY.LOW, 'landing_page_unreachable', url, 'Could not fetch page: ' + e.message));
      return;
    }
    var missing = expected.filter(function (id) { return html.indexOf(id) === -1; });
    if (missing.length > 0) {
      out.push(finding_(SEVERITY.HIGH, 'tag_missing', url,
        'Expected tag(s) not found in page HTML: ' + missing.join(', ') +
        '. (Tags injected only after consent or by client-side JS may not show here — confirm in Tag Assistant.)'));
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

var LOG_HEADERS = ['Run time', 'Customer ID', 'Account', 'Severity', 'Check', 'Subject', 'Detail'];

function logRow_(runTime, cid, name, f) {
  return [runTime, cid, name, f.severity, f.check, f.subject, f.detail];
}

function writeToSheet_(rows) {
  if (!CONFIG.SPREADSHEET_URL || CONFIG.SPREADSHEET_URL.indexOf('YOUR_SHEET_ID') !== -1) {
    Logger.log('No SPREADSHEET_URL set — skipping sheet log.');
    return;
  }
  var ss = SpreadsheetApp.openByUrl(CONFIG.SPREADSHEET_URL);
  var sheet = ss.getSheetByName('Watchdog Log') || ss.insertSheet('Watchdog Log');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(LOG_HEADERS);
    sheet.setFrozenRows(1);
  }
  if (rows.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, LOG_HEADERS.length).setValues(rows);
  }
}

function sendAlert_(issues) {
  var high = issues.filter(function (i) { return i.f.severity === SEVERITY.HIGH; }).length;
  var subject = 'Tracking Watchdog: ' + issues.length + ' issue(s)' + (high ? ' (' + high + ' high)' : '');
  var lines = issues.map(function (i) {
    return '[' + i.f.severity + '] ' + (i.name || i.cid) + ' — ' + i.f.check +
      (i.f.subject ? ' — ' + i.f.subject : '') + '\n    ' + i.f.detail;
  });
  var body = 'Tracking Watchdog found the following:\n\n' + lines.join('\n\n') +
    (CONFIG.SPREADSHEET_URL ? '\n\nFull log: ' + CONFIG.SPREADSHEET_URL : '');
  MailApp.sendEmail(CONFIG.ALERT_EMAILS, subject, body);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildWindows_(tz) {
  var DAY = 24 * 60 * 60 * 1000;
  var now = new Date();
  var recentDates = [];
  var baselineDates = [];
  for (var i = 1; i <= CONFIG.RECENT_DAYS; i++) {
    recentDates.push(Utilities.formatDate(new Date(now.getTime() - i * DAY), tz, 'yyyy-MM-dd'));
  }
  for (var j = CONFIG.RECENT_DAYS + 1; j <= CONFIG.RECENT_DAYS + CONFIG.BASELINE_DAYS; j++) {
    baselineDates.push(Utilities.formatDate(new Date(now.getTime() - j * DAY), tz, 'yyyy-MM-dd'));
  }
  return {
    recentDates: recentDates,
    baselineDates: baselineDates,
    recentEnd: recentDates[0],
    baselineStart: baselineDates[baselineDates.length - 1]
  };
}

function avgOverDates_(byDate, dates) {
  var sum = 0;
  dates.forEach(function (d) { sum += Number(byDate[d] || 0); });
  return dates.length ? sum / dates.length : 0;
}

function finding_(severity, check, subject, detail) {
  return { severity: severity, check: check, subject: subject || '', detail: detail };
}

function round_(n) { return Math.round(n * 10) / 10; }
function pct_(change) { return Math.round(Math.abs(change) * 100) + '%'; }
