// The You tab: the settings index and the page it opens, plus the app's
// error boundary.
import { holidayRegion } from "../lib/holidays.js";
import { fmt } from "../lib/format.js";
import { haptic } from "../lib/app-data.js";
import { Icon } from "./icon.js";
import { renderAiPage, renderSecurityPage, renderDangerPage } from "./settings-advanced.js";
import { renderAppearancePage, renderThresholdPage, renderNotificationsPage } from "./settings-display.js";
import { HOUR_OPTIONS, useSettingsModel } from "./settings-model.js";
import { renderYearsPage, renderAccountsPage, renderCategoriesPage, renderMoneyPage, renderHolidaysPage, renderResetPage } from "./settings-money.js";
import { renderHouseholdPage, renderBackupPage, renderSyncPage, renderTemplatesPage, renderActivityPage } from "./settings-sharing.js";
import type { SettingsViewProps } from "./settings-model.js";
  export function SettingsView(props: SettingsViewProps) {
    const m = useSettingsModel(props);
    const { youSub, setYouSub, categories, alertThreshold, darkMode, notifyEnabled, notifyHour, activeYear, lockTimeout, templates, activity, accounts, aiApiKey, sbConfigured, houseUnsaved, household, members, currency, locale, holidayRegionCode, sortedYears } = m;
    const SETTINGS_PAGES: Record<string, { title: string; value: () => string; tone?: string; when?: () => boolean; render: () => React.ReactNode }> = {
      years: { title: "Budget years", value: () => sortedYears.map((y) => y.year).join(", "), render: () => renderYearsPage(m) },
      accounts: { title: "Accounts", value: () => accounts.length + (accounts.length === 1 ? " account" : " accounts"), render: () => renderAccountsPage(m) },
      categories: { title: "Categories", value: () => String(categories.length), render: () => renderCategoriesPage(m) },
      money: { title: "Currency & format", value: () => currency + " \xB7 " + locale, render: () => renderMoneyPage(m) },
      holidays: { title: "Statutory holidays", value: () => holidayRegion(holidayRegionCode).code, render: () => renderHolidaysPage(m) },
      reset: { title: "Envelope targets from your plan", value: () => String(activeYear), render: () => renderResetPage(m) },
      appearance: { title: "Appearance", value: () => darkMode ? "Dark" : "Light", render: () => renderAppearancePage(m) },
      threshold: { title: "Alert threshold", value: () => fmt(alertThreshold), render: () => renderThresholdPage(m) },
      notifications: { title: "Notifications", value: () => notifyEnabled ? "On \xB7 " + ((HOUR_OPTIONS.find((h) => h.value === notifyHour) || {}).label || "") : "Off", render: () => renderNotificationsPage(m) },
      household: { title: "Household", value: () => members.length + (members.length === 1 ? " member" : " members"), render: () => renderHouseholdPage(m) },
      backup: { title: "Backup & restore", value: () => "", render: () => renderBackupPage(m) },
      sync: { title: "Cloud sync", value: () => houseUnsaved ? "Changes pending" : "On", render: () => renderSyncPage(m), when: () => !!(sbConfigured && household) },
      templates: { title: "Entry templates", value: () => String((templates || []).length), render: () => renderTemplatesPage(m) },
      activity: { title: "Activity", value: () => String((activity || []).length), render: () => renderActivityPage(m) },
      ai: { title: "AI key", value: () => aiApiKey ? "Set" : "Not set", render: () => renderAiPage(m) },
      security: { title: "Security", value: () => lockTimeout ? "Lock after " + lockTimeout + "m" : "No auto-lock", render: () => renderSecurityPage(m) },
      danger: { title: "Danger zone", value: () => "", tone: "danger", render: () => renderDangerPage(m) }
    };
    // Grouped by what you came here to do, not alphabetically. The old index
    // strip was alphabetical because it was an index; a directory you read
    // top to bottom wants the related things together.
    const SETTINGS_GROUPS: [string, string[]][] = [
      ["Your money", ["years", "accounts", "categories", "money", "holidays", "reset"]],
      ["Alerts & display", ["appearance", "threshold", "notifications"]],
      ["Sharing & data", ["household", "sync", "backup", "templates", "activity"]],
      ["Advanced", ["ai", "security", "danger"]]
    ];
    const openPage = youSub && SETTINGS_PAGES[youSub] ? SETTINGS_PAGES[youSub] : null;
    return <div className="cf-page settings-page">
      {openPage ? <div className="set-detail-head">
        <button className="set-back" onClick={() => { haptic(); setYouSub(null); }}>
          <span aria-hidden="true">‹</span>
          Settings
        </button>
        {/* No page title here: every one of these pages already opens with its
            own heading, and that heading is the better of the two — it carries
            the help tip and the live year ("Target Budget Reset — 2026"). A
            second copy above it was just the same words twice. */}
      </div> : <div className="set-dir-head">
        <a href="#/help" className="settings-help-link"><Icon name="help" size={14} />Help</a>
      </div>}
      {openPage ? <div className="settings-cards set-detail">{openPage.render()}</div>
        : <div className="set-dir">
          {SETTINGS_GROUPS.map(([groupTitle, ids]) => {
            const rows = ids.filter((id) => SETTINGS_PAGES[id] && (!SETTINGS_PAGES[id].when || SETTINGS_PAGES[id].when()));
            if (!rows.length) return null;
            return <div key={groupTitle} className="set-group">
              <h2 className="set-group-title">{groupTitle}</h2>
              <div className="set-list">
                {rows.map((id) => {
                const d = SETTINGS_PAGES[id];
                let val = "";
                try { val = d.value() || ""; } catch (e) { val = ""; }
                return <button
                  key={id}
                  className={"set-row" + (d.tone === "danger" ? " set-row--danger" : "")}
                  onClick={() => { haptic(); setYouSub(id); }}
                >
                  <span className="set-row-label">{d.title}</span>
                  <span className="set-row-value">{val}</span>
                  <span className="set-row-chev" aria-hidden="true">›</span>
                </button>;
              })}
              </div>
            </div>;
          })}
        </div>}
    </div>;
  }
  export class ErrorBoundary extends React.Component<{ children?: React.ReactNode }, { err: Error | null }> {
    constructor(props: { children?: React.ReactNode }) {
      super(props);
      this.state = { err: null };
    }
    static getDerivedStateFromError(e: Error) {
      return { err: e };
    }
    componentDidCatch(e: Error, info: React.ErrorInfo) {
      console.error("CashFlow render error:", e, info);
    }
    render() {
      if (this.state.err) {
        return <div className="errorboundary-wrap">
          <div className="errorboundary-title">⚠ Something went wrong</div>
          <pre className="errorboundary-pre">{this.state.err.message}{"\n\n"}{this.state.err.stack}</pre>
          <button onClick={() => this.setState({ err: null })} className="errorboundary-retry-btn">
            Try Again
          </button>
        </div>;
      }
      return this.props.children;
    }
  }
