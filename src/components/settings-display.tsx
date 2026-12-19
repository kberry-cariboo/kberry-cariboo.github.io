// Settings pages under "Alerts & display": appearance, threshold, notifications.
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { MONEY_INPUT_MAX, clampCents } from "../lib/validate.js";
import { downloadBlob, fmt, moneySymbol } from "../lib/format.js";
import { billEventsFromFlows, buildIcs } from "../lib/ics.js";
import { feedUrl, googleCalendarUrl, outlookCalendarUrl, webcalUrl, webcalWorksHere } from "../lib/calendar-feed.js";
import { Card, ConfirmDialog, SectionTitle, Toggle } from "./primitives.js";
import { Icon } from "./icon.js";
import { toast } from "../lib/toast.js";
import { HOUR_OPTIONS, pushStatusLine } from "./settings-model.js";
import type { SettingsModel } from "./settings-model.js";
  export function renderAppearancePage(m: SettingsModel) {
    const { darkMode, setDarkMode } = m;
    return <Card
        id="sec-appearance"
        className="mb-20"
      >
        <SectionTitle>Appearance</SectionTitle>
        <div className="cf-row cf-gap-16">
          <Toggle value={darkMode} onChange={setDarkMode} label="Dark Mode" />
          <span className="txl">{darkMode ? "Dark theme active" : "Light theme active"}</span>
        </div>
      </Card>;
  }
  export function renderThresholdPage(m: SettingsModel) {
    const { alertThreshold, setAlertThreshold } = m;
    return <Card
        id="sec-alert"
        className="mb-20"
      >
        <SectionTitle>Alert Threshold</SectionTitle>
        <div className="cf-row cf-gap-12">
          <label className="settings-label" htmlFor="alert-threshold">Warn when balance drops below</label>
          <div className="cf-row cf-gap-8">
            <span className="dollar-md">{moneySymbol()}</span>
            <input
              id="alert-threshold"
              type="number"
              inputMode="decimal"
              step="100"
              min="0"
              max={MONEY_INPUT_MAX}
              className="settings-input w-120"
              value={centsToDollars(alertThreshold)}
              onChange={(e) => setAlertThreshold(clampCents(dollarsToCents(e.target.value), false))}
            />
          </div>
        </div>
      </Card>;
  }
  export function renderNotificationsPage(m: SettingsModel) {
    const { notifyEnabled, enableNotifications, disableNotifications, notifPerm, notifyHour, setNotifyHour, pushState, completed, calendarFlows, calendarFeed, calIncludeIncome, setCalIncludeIncome, feedBusy, feedErr, confirmFeedRotate, setConfirmFeedRotate, feedAction, canWrite, notifSupported } = m;
    // Read once here: the copy button's handler runs later, where the guard
    // around it no longer narrows calendarFeed.
    const feedToken = calendarFeed && calendarFeed.feed ? calendarFeed.feed.token : "";
    return <><Card
        id="sec-notifications"
        className="mb-20"
      >
        <SectionTitle>Notifications</SectionTitle>
        {!notifSupported ? <div className="txl">Your browser doesn't support notifications.</div> : <
        >
          <div className="cf-row cf-gap-16">
            <Toggle
              value={notifyEnabled}
              onChange={(v) => {
      if (v) enableNotifications();
      else disableNotifications();
    }}
              label="Enable notifications"
            />
            <span className="txl">
              {notifPerm === "denied" ? "Blocked by your browser" : notifyEnabled ? "On" : "Off"}
            </span>
          </div>
          {notifPerm === "denied" && <div role="alert" className="error-text-mt6">
            Notifications are blocked for this site. Enable them in your browser's site settings, then toggle this back on.
          </div>}
          {notifyEnabled && notifPerm === "granted" && <>
            <div className="cf-row cf-gap-12 cf-wrap mt-14">
              <label htmlFor="notify-hour-select" className="tx">Daily alert time</label>
              <select
                id="notify-hour-select"
                value={notifyHour}
                onChange={(e) => setNotifyHour(parseInt(e.target.value, 10))}
                className="autolock-select"
              >
                {HOUR_OPTIONS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
              </select>
            </div>
            <div className="txl mt-8">{pushStatusLine(pushState)}</div>
            {pushState.status === "unavailable" && pushState.detail && <div className="txl mt-4">
              {pushState.detail}
            </div>}
          </>}
        </>}
      </Card><Card id="sec-calendar" className="mb-20">
        <SectionTitle
          help="A calendar file (.ics) with one all-day event for every bill in the next twelve months, including any year you haven't added yet (projected from your repeating entries). Bills you've marked paid or skipped are left out. Each bill keeps the same id, so importing a newer file updates the events instead of adding them twice."
        >
          Bills in your calendar
        </SectionTitle>
        <p className="txl">
          Add your bills to Google Calendar, Apple Calendar or Outlook, so they show up on every device you use. The file is a snapshot: download it again after you change your budget.
        </p>
        <div className="cf-row cf-gap-16 cf-wrap mt-8">
          <Toggle value={calIncludeIncome} onChange={setCalIncludeIncome} label="Include income" />
          <button
            className="cf-btn cf-btn--primary cf-btn--md"
            onClick={() => {
      const flows = calendarFlows ? calendarFlows(366) : {};
      const events = billEventsFromFlows(flows, { from: new Date(), completed, includeIncome: calIncludeIncome, format: (c) => fmt(c) });
      if (!events.length) {
        toast("No bills in the next twelve months to add.", "info");
        return;
      }
      downloadBlob("cashflow-bills.ics", new Blob([buildIcs(events, { calName: "CashFlow bills" })], { type: "text/calendar;charset=utf-8" }));
      toast(`Downloaded ${events.length} ${events.length === 1 ? "event" : "events"} — open the file to add them to your calendar.`, "success");
    }}
          >
            <Icon name="calendar" size={14} />
            {" Download calendar (.ics)"}
          </button>
        </div>
        {calendarFeed && calendarFeed.available && <div className="cal-feed">
          <div className="cal-feed-title">Live calendar link</div>
          {!calendarFeed.feed ? <>
            <p className="txl">
              Subscribe once and your calendar keeps itself up to date: the link is refreshed whenever someone who can edit opens CashFlow, and calendar apps check it every few hours.
            </p>
            {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--md mt-8" disabled={feedBusy || !calendarFeed.loaded}
              onClick={() => feedAction(() => calendarFeed.turnOn(calIncludeIncome), "Calendar link is on.")}>
              {feedBusy ? "Turning on\u2026" : "Turn on live link"}
            </button>}
            {!canWrite && <p className="hint mt-4">Someone who can edit the budget can turn this on.</p>}
          </> : <>
            <p className="txl">
              Anyone with this link can see your bills, so share it only with your calendar.{calendarFeed.feed.includeIncome ? " It includes income." : ""}
            </p>
            <div className="cal-feed-url">
              <input className="field-input" readOnly aria-label="Calendar link" value={feedUrl(calendarFeed.feed.token)} onFocus={(e) => e.target.select()} />
              <button className="cf-btn cf-btn--secondary cf-btn--md" onClick={() => {
                const url = feedUrl(feedToken);
                (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
                  () => toast("Link copied. In Google Calendar on the web: Other calendars \u2192 From URL.", "success"),
                  () => toast("Couldn't copy \u2014 select the link and copy it.", "error"));
              }}>Copy</button>
            </div>
            <div className="cal-feed-subscribe mt-8">
              <div className="cal-feed-sub-label">Subscribe in</div>
              <div className="cf-row cf-gap-8 cf-wrap">
                <a className="cf-btn cf-btn--primary cf-btn--md" href={googleCalendarUrl(calendarFeed.feed.token)} target="_blank" rel="noopener noreferrer">
                  <Icon name="calendar" size={14} />{" Google Calendar"}
                </a>
                <a className="cf-btn cf-btn--secondary cf-btn--md" href={outlookCalendarUrl(calendarFeed.feed.token)} target="_blank" rel="noopener noreferrer">
                  {"Outlook.com"}
                </a>
                {webcalWorksHere() && <a className="cf-btn cf-btn--secondary cf-btn--md" href={webcalUrl(calendarFeed.feed.token)}>
                  {"Apple Calendar or desktop app"}
                </a>}
              </div>
              <p className="hint mt-4">
                {webcalWorksHere()
                  ? "Google and Outlook.com open in the browser and ask you to confirm. Any other calendar app: copy the link and add it as a subscription by URL."
                  : "Google and Outlook.com open in the browser and ask you to confirm \u2014 Android's calendar app can't subscribe to a link by itself. The calendar then shows in the Google Calendar app on its own; if it doesn't, turn it on in the app under Settings, then the calendar's name. New bills can take up to a day to appear: Google decides how often it checks."}
              </p>
            </div>
            <div className="cf-row cf-gap-8 cf-wrap mt-8">
              {canWrite && calendarFeed.feed.includeIncome !== calIncludeIncome && <button className="cf-btn cf-btn--secondary cf-btn--md" disabled={feedBusy}
                onClick={() => feedAction(() => calendarFeed.turnOn(calIncludeIncome), calIncludeIncome ? "The link now includes income." : "The link now leaves income out.")}>
                {calIncludeIncome ? "Add income to the link" : "Take income off the link"}
              </button>}
              {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--md" disabled={feedBusy} onClick={() => setConfirmFeedRotate(true)}>New link</button>}
              {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--md" disabled={feedBusy}
                onClick={() => feedAction(() => calendarFeed.turnOff(), "Calendar link turned off. Calendars subscribed to it stop updating.")}>Turn off</button>}
            </div>
          </>}
          {feedErr && <div className="form-err-text mt-8" role="alert">{feedErr}</div>}
        </div>}
        {confirmFeedRotate && <ConfirmDialog
          title="Make a new link?"
          message="The current link stops working straight away, and every calendar subscribed to it stops updating. Subscribe again with the new one."
          confirmLabel="New link"
          onConfirm={() => { setConfirmFeedRotate(false); feedAction(() => calendarFeed ? calendarFeed.turnOn(calIncludeIncome, true) : Promise.resolve(false), "New link made. Subscribe your calendar to it."); }}
          onCancel={() => setConfirmFeedRotate(false)}
        />}
      </Card></>;
  }
