// The TODAY marker drawn between ledger rows (table) and between cards (phone).
  // Hoisted out of BudgetView: defining these inside the component made React
  // see a new component type each render and remount their DOM.
  export const TodayLine = ({ span = 8 }: { span?: number }) => <tr key="today-marker">
    <td colSpan={span} className="today-line-td">
      <div className="today-line-wrap">
        <div className="today-line-strip" />
        <span className="today-label">TODAY</span>
        <div className="today-line-strip" />
      </div>
    </td>
  </tr>;
  export const TodayLineCard = () => <div key="today-marker-card" className="today-line-card-wrap">
    <div className="today-line-strip" />
    <span className="today-label">TODAY</span>
    <div className="today-line-strip" />
  </div>;
