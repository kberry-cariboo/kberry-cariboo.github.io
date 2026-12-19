// Settings pages under "Your money": years, accounts, categories, format,
// holidays and envelope targets.
import { genId } from "../lib/runtime.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { MONEY_INPUT_MAX, MONEY_INPUT_MIN, NAME_MAX, clampCents } from "../lib/validate.js";
import { accountIdOf } from "../lib/dates.js";
import { applyYearRollforward, planYearRollforward, yearRollforwardParts } from "../lib/year-copy.js";
import { CURRENCIES, NUMBER_LOCALES, fmt, moneySymbol, roundMoney } from "../lib/format.js";
import { ACCOUNT_KINDS, accountName } from "../lib/app-data.js";
import { Card, ConfirmDialog, SectionTitle, getCatColor } from "./primitives.js";
import { HolidaySettings } from "./holiday-settings.js";
import type { SettingsModel } from "./settings-model.js";
  export function renderYearsPage(m: SettingsModel) {
    const { yearConfigs, activeYear, setActiveYear, overridesByYr, setOverridesByYr, entries, setEntries, deletedCopyIds, budgetTargets, setBudgetTargets, yearMsg, setYearMsg, confirmDelYear, setConfirmDelYear, confirmCopyYear, setConfirmCopyYear, sortedYears, nextYear, addYear, delYear, updateOpenBal } = m;
    return <Card
        id="sec-years"
        className="mb-20"
      >
        <SectionTitle>Budget Years</SectionTitle>
        {sortedYears.map((yc) => {
      return <div
        key={yc.year}
        className="year-row"
        style={{
        background: activeYear === yc.year ? "var(--stripe)" : "var(--bg)",
        border: `1px solid ${activeYear === yc.year ? "var(--primary)" : "var(--border)"}`
      }}
      >
        <span className="year-number">{yc.year}</span>
        {sortedYears[0].year === yc.year && <div className="year-openbal">
          <span className="openbal-label">Opening balance</span>
          <span className="txm">{moneySymbol()}</span>
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min={MONEY_INPUT_MIN}
            max={MONEY_INPUT_MAX}
            className="cf-text-mono-13 openbal-input"
            // "Opening balance" next to it is a span, not a label — name the
            // field per-year so it's unambiguous when several years are listed.
            aria-label={`Opening balance for ${yc.year}`}
            value={centsToDollars(yc.openingBalance)}
            onChange={(e) => updateOpenBal(yc.year, clampCents(dollarsToCents(e.target.value)))}
          />
        </div>}
        {sortedYears[0].year !== yc.year && <span className="txl flex-1">
          {"Carries forward from "}
          {sortedYears[sortedYears.indexOf(yc) - 1]?.year}
        </span>}
        <button
          onClick={() => setActiveYear(yc.year)}
          className="cf-checkbtn year-active-btn"
          style={{
        background: activeYear === yc.year ? "var(--primary)" : "transparent",
        color: activeYear === yc.year ? "#fff" : "var(--textMid)"
      }}
        >
          {activeYear === yc.year ? "Active" : "Switch"}
        </button>
        {(() => {
        const nextY = yc.year + 1;
        const hasNext = yearConfigs.some((y) => y.year === nextY);
        const hasTargets = Object.keys(budgetTargets || {}).some((k) => k.startsWith(yc.year + ":"));
        const hasSingles = entries.some((e) => !e.repeats && (e.startDate || "").startsWith(yc.year + "-"));
        const hasOvs = Object.keys(overridesByYr[yc.year] || {}).length > 0;
        const runCopy = () => {
          // Compare-and-sync rather than blind copy: anything added to this
          // year after the next year was created gets carried forward, but
          // values already set on the next year are never overwritten.
          const plan = planYearRollforward({ entries, overridesByYr, budgetTargets, fromYear: yc.year, toYear: nextY, deletedCopyIds });
          applyYearRollforward(plan, nextY, { setEntries, setOverridesByYr, setBudgetTargets });
          const parts = yearRollforwardParts(plan.counts, yc.year);
          setYearMsg(parts.length ? `\u2705 ${yc.year} \u2192 ${nextY}: ${parts.join(", ")}. Anything you edited in ${nextY} was left alone.` : `\u2705 ${nextY} already matches ${yc.year} \u2014 nothing to change.`);
        };
        return hasNext && (hasTargets || hasSingles || hasOvs) && <button
          onClick={() => setConfirmCopyYear({ year: yc.year, nextY, run: runCopy })}
          title={`Sync ${yc.year} into ${nextY} \u2014 adds missing budget targets and one-time entries, updates unedited copies, never touches anything edited in ${nextY}`}
          className="copy-year-btn"
        >
          Copy →
          {nextY}
        </button>;
      })()}
        <button
          onClick={() => {
        if (yearConfigs.length <= 1) {
          setYearMsg("Cannot delete the only year.");
          return;
        }
        setConfirmDelYear(yc.year);
      }}
          className="cf-btn cf-btn--danger cf-btn--yearremove"
        >
          Remove
        </button>
      </div>;
    })}
        <div className="cf-row cf-gap-8 mt-12">
          <button onClick={addYear} className="cf-btn cf-btn--primary cf-btn--md">
            {`+ Add ${nextYear}`}
          </button>
        </div>
        <div role="status" aria-live="polite">
          {yearMsg && <div className="txm mt-8">{yearMsg}</div>}
        </div>
        {confirmDelYear !== null && <ConfirmDialog
          title={`Remove budget year ${confirmDelYear}?`}
          message={`Budget year ${confirmDelYear} will be removed from the app, along with any per-occurrence edits made in ${confirmDelYear}. Entries and budget targets are not deleted.`}
          confirmLabel="Remove Year"
          onConfirm={() => {
          delYear(confirmDelYear);
          setConfirmDelYear(null);
        }}
          onCancel={() => setConfirmDelYear(null)}
        />}
        {confirmCopyYear !== null && <ConfirmDialog
          title={`Copy ${confirmCopyYear.year} into ${confirmCopyYear.nextY}?`}
          message={`Missing budget targets and one-time entries from ${confirmCopyYear.year} will be added to ${confirmCopyYear.nextY}, and unedited copies will be updated to match. Anything you've already edited in ${confirmCopyYear.nextY} is left alone.`}
          confirmLabel="Copy"
          confirmVariant="primary"
          onConfirm={() => {
          confirmCopyYear.run();
          setConfirmCopyYear(null);
        }}
          onCancel={() => setConfirmCopyYear(null)}
        />}
      </Card>;
  }
  export function renderAccountsPage(m: SettingsModel) {
    const { entries, setEntries, accounts, setAccounts, removingAccount, setRemovingAccount, renamedFrom, logActivity, openingShares } = m;
    return <Card
        id="sec-accounts"
        className="mb-20"
      >
        <SectionTitle
          help="Where the household’s money lives. A credit card is an ordinary account here — its balance simply runs below zero. Every view shows all of them added together unless you narrow it with the Account picker above the budget."
        >
          Accounts
        </SectionTitle>
        <div className="mb-14">
          {accounts.map((a, i) => <div key={a.id} className="account-row">
            {// Each field carries a visible label: on a phone the name and type
            // stack, and two bare boxes said nothing about which was which.
            }
            <label className="account-field account-field--name">
            <span className="account-field-label">Name</span>
            <input maxLength={NAME_MAX}
              aria-label={`Name of account ${i + 1}`}
              className="field-input account-name"
              value={a.name}
              onChange={(e) => setAccounts((prev) => prev.map((x) => x.id === a.id ? { ...x, name: e.target.value } : x))}
              // Recorded on blur, not on every keystroke: a rename would otherwise
              // write one log line per character typed.
              onFocus={(e) => {
        renamedFrom.current[a.id] = e.target.value;
      }}
              onBlur={(e) => {
        const was = renamedFrom.current[a.id];
        delete renamedFrom.current[a.id];
        if (was !== void 0 && was !== e.target.value) logActivity("account", `Renamed the account ${was} to ${e.target.value}`);
      }}
            />
            </label>
            <label className="account-field account-field--kind">
            <span className="account-field-label">Type</span>
            <select
              aria-label={`Kind of ${a.name}`}
              className="field-input account-kind"
              value={a.kind || "chequing"}
              onChange={(e) => setAccounts((prev) => prev.map((x) => x.id === a.id ? { ...x, kind: e.target.value } : x))}
            >
              {ACCOUNT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
            </label>
            {i === 0 ? <span className="account-field account-field--opening">
              <span className="account-field-label">Opening balance</span>
              <span className="txl account-opening-note">
              {"The rest \u2014 "}
              <strong className="cf-text-mono-13">{fmt(openingShares[a.id] || 0)}</strong>
              </span>
            </span> : <label
              className="account-field account-field--opening"
            >
              <span className="account-field-label">Opening balance</span>
              <span className="cf-row cf-gap-6">
              <span className="dollar-sm">{moneySymbol()}</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={MONEY_INPUT_MIN}
                max={MONEY_INPUT_MAX}
                aria-label={`Opening balance of ${a.name}`}
                className="field-input field-input--mono account-opening"
                value={centsToDollars(Number.isFinite(a.opening) ? a.opening : 0)}
                onChange={(e) => setAccounts((prev) => prev.map((x) => x.id === a.id ? { ...x, opening: clampCents(dollarsToCents(e.target.value)) } : x))}
              />
              </span>
            </label>}
            {accounts.length > 1 && i > 0 && <button
              className="cf-btn cf-btn--secondary cf-btn--micro"
              onClick={() => setRemovingAccount(a)}
              aria-label={`Remove ${a.name}`}
            >
              Remove
            </button>}
          </div>)}
        </div>
        <div className="cf-row cf-gap-10 cf-wrap">
          <button
            className="cf-btn cf-btn--secondary cf-btn--md"
            onClick={() => {
        setAccounts((prev) => [...prev, { id: genId(), name: "New account", kind: "savings", opening: 0 }]);
        logActivity("account", "Added an account");
      }}
          >
            + Add account
          </button>
        </div>
        <div className="hint mt-10">
          The first account holds whatever is left of the budget year’s opening balance once the others are accounted for, so the shares always add up to the one figure you set under Budget Years.
        </div>
        {removingAccount && <ConfirmDialog
          title={`Remove ${removingAccount.name}?`}
          message={(() => {
        const n = entries.filter((e) => accountIdOf(e) === removingAccount.id).length;
        const t = entries.filter((e) => e.toAccountId === removingAccount.id).length;
        return n + t === 0 ? "Nothing is filed under this account, so removing it changes no figures." : `${n + t} ${n + t === 1 ? "entry moves" : "entries move"} back to ${accountName(accounts, (accounts[0] || {}).id)}. No entry is deleted and no amount changes \u2014 they simply stop being separated out.`;
      })()}
          confirmLabel="Remove"
          onCancel={() => setRemovingAccount(null)}
          onConfirm={() => {
        // Entries are re-homed rather than deleted: an account is a label on
        // money, and removing the label must not remove the money.
        setEntries((prev) => prev.map((e) => {
          if (accountIdOf(e) !== removingAccount.id && e.toAccountId !== removingAccount.id) return e;
          const next = { ...e };
          if (accountIdOf(e) === removingAccount.id) delete next.accountId;
          if (e.toAccountId === removingAccount.id) delete next.toAccountId;
          return next;
        }));
        setAccounts((prev) => prev.filter((x) => x.id !== removingAccount.id));
        logActivity("account", `Removed the account ${removingAccount.name}`);
        setRemovingAccount(null);
      }}
        />}
      </Card>;
  }
  export function renderCategoriesPage(m: SettingsModel) {
    const { categories, categoryColors, setCategoryColors, newCat, setNewCat, newCatColor, setNewCatColor, editIdx, setEditIdx, editVal, setEditVal, editColor, setEditColor, dragOverIdx, isCoarse, catMsg, setCatMsg, addCat, delCat, saveEdit, onDragStart, onDragOver, onDrop, moveCat } = m;
    return <Card
        id="sec-categories"
        className="mb-20"
      >
        <SectionTitle
          help={(isCoarse ? "Use the arrows to reorder." : "Drag to reorder.") + " Renaming applies to new entries; entries you already have keep the category name they were saved with."}
        >
          Manage Categories
        </SectionTitle>
        <div className="mb-16">
          {categories.map((cat, i) => <div
            key={cat}
            draggable={true}
            onDragStart={() => onDragStart(i)}
            onDragOver={(e) => onDragOver(e, i)}
            onDrop={() => onDrop(i)}
            className="cat-row"
            style={{
          background: dragOverIdx === i ? "var(--stripe)" : "var(--bg)"
        }}
          >
            <span className="drag-handle">⠿</span>
            {editIdx === i ? <>
              <label
                title="Category color"
                className="color-swatch"
                style={{
        background: editColor !== null ? editColor : getCatColor(cat, categories, categoryColors)
      }}
              >
                <input
                  type="color"
                  value={editColor !== null ? editColor : getCatColor(cat, categories, categoryColors)}
                  onChange={(e) => setEditColor(e.target.value)}
                  // Eleven of these on the General page, all announced as an unnamed
                  // "color picker" — the visible label is the swatch itself.
                  aria-label={`Colour for ${cat}`}
                  className="color-swatch-input"
                />
              </label>
              <input maxLength={NAME_MAX}
                className="settings-input flex-1"
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                autoFocus={true}
              />
              <button onClick={saveEdit} className="cf-btn cf-btn--compact cf-btn--primary">Save</button>
              <button
                onClick={() => {
        setEditIdx(null);
        setEditColor(null);
      }}
                className="cf-btn cf-btn--compact cf-btn--secondary"
              >
                Cancel
              </button>
              {// Reset and Remove live in here now rather than on every resting row.
      // Five buttons on a row the phone had to wrap made each category 195px
      // tall; these two are the ones you reach for having decided to change
      // this category, which is exactly what opening the editor says.
      categoryColors[cat] && <button
        onClick={() => setCategoryColors((prev) => {
          const next = { ...prev };
          delete next[cat];
          return next;
        })}
        title="Reset to automatic color"
        className="cf-btn cf-btn--compact cf-btn--secondary"
      >
        Reset colour
      </button>
}
              <button onClick={() => delCat(i)} className="cf-btn cf-btn--compact cf-btn--danger">
                Remove
              </button>
            </> : <
      >
        <label
          title="Change color"
          className="color-swatch"
          style={{
        background: getCatColor(cat, categories, categoryColors)
      }}
        >
          <input
            type="color"
            value={getCatColor(cat, categories, categoryColors)}
            onChange={(e) => setCategoryColors((p) => ({ ...p, [cat]: e.target.value }))}
            aria-label={`Colour for ${cat}`}
            className="color-swatch-input"
          />
        </label>
        <button
          className="cat-open"
          onClick={() => {
          setEditIdx(i);
          setEditVal(cat);
          setEditColor(null);
        }}
        >
          {cat}
        </button>
        <div className="cat-actions-row">
          <button
            aria-label={`Move ${cat} up`}
            className="wm-arrow"
            disabled={i === 0}
            style={{ opacity: i === 0 ? 0.3 : 1 }}
            onClick={() => moveCat(i, -1)}
          >
            ↑
          </button>
          <button
            aria-label={`Move ${cat} down`}
            className="wm-arrow"
            disabled={i === categories.length - 1}
            style={{ opacity: i === categories.length - 1 ? 0.3 : 1 }}
            onClick={() => moveCat(i, 1)}
          >
            ↓
          </button>
        </div>
      </>}
          </div>)}
        </div>
        <div className="cf-row cf-gap-8">
          <label
            title="Pick a color (optional — auto-assigned if left default)"
            className="color-swatch"
            style={{
      background: newCatColor || "var(--border)"
    }}
          >
            <input
              type="color"
              value={newCatColor || "#888888"}
              onChange={(e) => setNewCatColor(e.target.value)}
              aria-label="Colour for the new category"
              className="color-swatch-input"
            />
          </label>
          <input maxLength={NAME_MAX}
            className="settings-input flex-1"
            value={newCat}
            aria-label="New category name"
            placeholder="New category name…"
            onChange={(e) => {
          setNewCat(e.target.value);
          if (catMsg) setCatMsg("");
        }}
            onKeyDown={(e) => e.key === "Enter" && addCat()}
          />
          <button onClick={addCat} className="cf-btn cf-btn--primary cf-btn--md">+ Add</button>
        </div>
        {catMsg && <div role="alert" className="error-text-mt8">{catMsg}</div>}
      </Card>;
  }
  export function renderMoneyPage(m: SettingsModel) {
    const { currency, setCurrency, locale, setLocale } = m;
    return <Card
        id="sec-money"
        className="mb-20"
      >
        <SectionTitle
          help="Changes how every amount in the app is written — the symbol, and where the thousands and decimal separators go. It does not convert anything: the numbers you have entered stay the numbers they are."
        >
          {"Currency & Format"}
        </SectionTitle>
        <div className="cf-row cf-gap-16 cf-wrap">
          <div>
            <label className="field-label" htmlFor="set-currency">Currency</label>
            <select
              id="set-currency"
              className="field-input settings-input min-w-220"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => <option key={c.code} value={c.code}>
                {`${c.code} \u2014 ${c.name}`}
              </option>)}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="set-locale">Number format</label>
            <select
              id="set-locale"
              className="field-input settings-input min-w-220"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
            >
              {NUMBER_LOCALES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </div>
        </div>
        <div className="hint mt-10">
          {"One thousand two hundred and change looks like "}
          <strong className="cf-text-mono-13">{fmt(123456)}</strong>
          {" \u00b7 a negative is "}
          <strong className="cf-text-mono-13">{fmt(-123456)}</strong>
        </div>
        <div className="hint mt-6">
          Only currencies with two decimal places are listed. Amounts are stored as whole cents throughout the app, so a currency with none (yen) or three (dinar) would need more than a formatting change.
        </div>
      </Card>;
  }
  export function renderHolidaysPage(m: SettingsModel) {
    const { yearConfigs, activeYear, holidays, setHolidays, isOffline, holidayRegionCode, setHolidayRegionCode } = m;
    return <HolidaySettings
        holidayRegionCode={holidayRegionCode}
        setHolidayRegionCode={setHolidayRegionCode}
        holidays={holidays}
        setHolidays={setHolidays}
        isOffline={isOffline}
        activeYear={activeYear}
        years={[...new Set([...(yearConfigs || []).map((yc) => Number(yc.year)), (new Date()).getFullYear()])].sort()}
      />;
  }
  export function renderResetPage(m: SettingsModel) {
    const { activeYear, activeFlow, pushUndo, budgetTargets, setBudgetTargets, confirmTgtReset, setConfirmTgtReset, tgtResetMsg, setTgtResetMsg } = m;
    return <Card
        id="sec-reset"
        className="mb-20"
      >
        <SectionTitle>{"Envelope targets from your plan \u2014 "}{activeYear}</SectionTitle>
        <p className="hint mb-12">
          {`Sets every envelope's target, month by month, to what your entries plan to spend in that category in ${activeYear}. A quick starting point when you're new to envelopes; you can undo it straight after.`}
        </p>
        <button onClick={() => setConfirmTgtReset(true)} className="reset-targets-btn">
          ↺ Set targets to what's planned
        </button>
        <div role="status" aria-live="polite">
          {tgtResetMsg && <div className="success-text-mt10">{tgtResetMsg}</div>}
        </div>
        {confirmTgtReset && <ConfirmDialog
          title={`Reset all ${activeYear} targets?`}
          message={`This replaces every monthly budget target for ${activeYear} with the actual expense totals per category for each month. Existing targets for ${activeYear} will be overwritten. Other years are unaffected.`}
          confirmLabel="Set targets"
          onConfirm={() => {
          const prevTargets = budgetTargets;
          const byMonthCat = {};
          (activeFlow || []).filter((ev) => ev.type === "expense").forEach((ev) => {
            const key = `${activeYear}:${ev.month}`;
            if (!byMonthCat[key]) byMonthCat[key] = {};
            byMonthCat[key][ev.category] = (byMonthCat[key][ev.category] || 0) + ev.amount;
          });
          setBudgetTargets((prev) => {
            const next = { ...prev };
            Object.keys(next).forEach((k) => {
              if (k.startsWith(activeYear + ":")) delete next[k];
            });
            Object.keys(byMonthCat).forEach((key) => {
              const cats = {};
              Object.keys(byMonthCat[key]).forEach((c) => {
                cats[c] = roundMoney(byMonthCat[key][c]);
              });
              next[key] = cats;
            });
            return next;
          });
          const monthsSet = Object.keys(byMonthCat).length;
          setTgtResetMsg(`Targets for ${activeYear} reset from actuals across ${monthsSet} month${monthsSet !== 1 ? "s" : ""}.`);
          setConfirmTgtReset(false);
          // A year of hand-set targets is overwritten in one press, and the
          // confirm dialog is the only thing between the button and the loss.
          pushUndo(`${activeYear} targets reset from actuals`, () => {
            setBudgetTargets(prevTargets);
            setTgtResetMsg("");
          });
        }}
          onCancel={() => setConfirmTgtReset(false)}
        />}
      </Card>;
  }
