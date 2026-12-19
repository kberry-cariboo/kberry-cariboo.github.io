// The app's icon set.

  export interface IconProps {
    name: string;
    size?: number;
    strokeWidth?: number;
    style?: React.CSSProperties;
    className?: string;
  }
  export function Icon({ name, size = 20, strokeWidth = 2, style, className }: IconProps) {
    const common: React.SVGProps<SVGSVGElement> = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth, strokeLinecap: "round", strokeLinejoin: "round", style, className: className ? "cf-icon " + className : "cf-icon", "aria-hidden": "true", focusable: "false" };
    switch (name) {
      case "plus":
        return <svg {...common}><path d="M12 5v14" /><path d="M5 12h14" /></svg>;
      case "backspace":
        return <svg {...common}><path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z" /><path d="m17 9-6 6" /><path d="m11 9 6 6" /></svg>;
      // Points down. A disclosure that opens upward rotates it rather than
      // swapping in a second glyph, so the two states are the same shape.
      case "chevron-down":
        return <svg {...common}><path d="M6 9.5 12 15.5 18 9.5" /></svg>;
      case "chevron-left":
        return <svg {...common}><path d="M14.5 6 8.5 12l6 6" /></svg>;
      case "chevron-right":
        return <svg {...common}><path d="M9.5 6l6 6-6 6" /></svg>;
      case "home":
        return <svg {...common}>
          <path d="M4 11.5 12 4l8 7.5" />
          <path d="M6 10v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9" />
          <path d="M10 20v-6h4v6" />
        </svg>;
      case "calendar":
        return <svg {...common}>
          <rect x={3} y={5} width={18} height={16} rx={2} />
          <line x1={3} y1={10} x2={21} y2={10} />
          <line x1={8} y1={3} x2={8} y2={7} />
          <line x1={16} y1={3} x2={16} y2={7} />
        </svg>;
      case "target":
        return <svg {...common}>
          <circle cx={12} cy={12} r={8} />
          <circle cx={12} cy={12} r={4} />
          <circle cx={12} cy={12} r={0.6} fill="currentColor" stroke="none" />
        </svg>;
      case "sparkle":
        return <svg {...common} fill="currentColor" stroke="none">
          <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2z" />
        </svg>;
      case "settings":
        return <svg {...common}>
          <circle cx={12} cy={12} r={3} />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => <line
            key={deg}
            x1={12}
            y1={3.3}
            x2={12}
            y2={6}
            transform={`rotate(${deg} 12 12)`}
          />)}
        </svg>;
      case "search":
        return <svg {...common}>
          <circle cx={11} cy={11} r={7} />
          <line x1={21} y1={21} x2={16.65} y2={16.65} />
        </svg>;
      case "bell":
        return <svg {...common}>
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9z" />
          <path d="M10.3 19.5a2 2 0 0 0 3.4 0" />
        </svg>;
      case "grid":
        return <svg {...common}>
          <rect x={3} y={3} width={7} height={7} rx={1} />
          <rect x={14} y={3} width={7} height={7} rx={1} />
          <rect x={3} y={14} width={7} height={7} rx={1} />
          <rect x={14} y={14} width={7} height={7} rx={1} />
        </svg>;
      case "day":
        return <svg {...common}>
          <rect x={4} y={4} width={16} height={16} rx={2} />
          <line x1={4} y1={9.5} x2={20} y2={9.5} />
          <circle cx={12} cy={15} r={1.6} fill="currentColor" stroke="none" />
        </svg>;
      // Envelopes: a sealed envelope, so it no longer shares a bar-chart
      // glyph with Reports.
      case "envelope":
        return <svg {...common}>
          <rect x={3} y={5} width={18} height={14} rx={2} />
          <polyline points="3,7 12,13 21,7" />
        </svg>;
      case "trending-up":
        return <svg {...common}>
          <polyline points="3,17 9,11 13,15 21,7" />
          <polyline points="15,7 21,7 21,13" />
        </svg>;
      case "file-list":
        return <svg {...common}>
          <path d="M6 2h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
          <line x1={8} y1={13} x2={16} y2={13} />
          <line x1={8} y1={17} x2={16} y2={17} />
        </svg>;
      case "chart-bar":
        return <svg {...common}>
          <line x1={6} y1={20} x2={6} y2={12} />
          <line x1={12} y1={20} x2={12} y2={5} />
          <line x1={18} y1={20} x2={18} y2={9} />
        </svg>;
      case "chart-grouped":
        return <svg {...common}>
          <line x1={5} y1={20} x2={5} y2={10} />
          <line x1={9} y1={20} x2={9} y2={14} />
          <line x1={15} y1={20} x2={15} y2={6} />
          <line x1={19} y1={20} x2={19} y2={12} />
        </svg>;
      case "chart-stacked":
        return <svg {...common}>
          <rect x={5} y={11} width={5} height={9} />
          <rect x={5} y={5} width={5} height={6} />
          <rect x={14} y={13} width={5} height={7} />
          <rect x={14} y={8} width={5} height={5} />
        </svg>;
      case "chart-line":
        return <svg {...common}><polyline points="4,17 9,11 14,14 20,6" /></svg>;
      case "chart-area":
        return <svg {...common}>
          <path d="M4 19V13l5-5 5 3 6-6v14z" fill="currentColor" fillOpacity={0.25} />
          <polyline points="4,13 9,8 14,11 20,5" />
        </svg>;
      case "chart-pie":
        return <svg {...common}><circle cx={12} cy={12} r={8} /><path d="M12 4v8l6 5" /></svg>;
      case "chart-down":
        return <svg {...common}>
          <polyline points="3,7 9,13 13,9 21,17" />
          <polyline points="15,17 21,17 21,11" />
        </svg>;
      case "user":
        return <svg {...common}>
          <circle cx={12} cy={8} r={4} />
          <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
        </svg>;
      case "users":
        return <svg {...common}>
          <circle cx={9} cy={8} r={3.2} />
          <path d="M2.5 21c0-3.9 2.9-6 6.5-6s6.5 2.1 6.5 6" />
          <path d="M16 8.5a2.7 2.7 0 1 0 0-5.4" />
          <path d="M17.5 15c2.6.4 4 2 4 6" />
        </svg>;
      case "key":
        return <svg {...common}>
          <circle cx={7} cy={17} r={4} />
          <path d="M9.5 14.5 20 4" />
          <path d="M17 7l3 3" />
          <path d="M14 10l2 2" />
        </svg>;
      case "lock":
        return <svg {...common}>
          <rect x={5} y={11} width={14} height={10} rx={2} />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>;
      case "keyboard":
        return <svg {...common}>
          <rect x={2} y={6} width={20} height={13} rx={2} />
          <line x1={6} y1={10} x2={6.01} y2={10} />
          <line x1={10} y1={10} x2={10.01} y2={10} />
          <line x1={14} y1={10} x2={14.01} y2={10} />
          <line x1={18} y1={10} x2={18.01} y2={10} />
          <line x1={7} y1={15} x2={17} y2={15} />
        </svg>;
      case "download":
        return <svg {...common}>
          <path d="M12 3v12" />
          <polyline points="7,10 12,15 17,10" />
          <line x1={5} y1={21} x2={19} y2={21} />
        </svg>;
      case "upload":
        return <svg {...common}>
          <path d="M12 15V3" />
          <polyline points="7,8 12,3 17,8" />
          <line x1={5} y1={21} x2={19} y2={21} />
        </svg>;
      case "log-out":
        return <svg {...common}>
          <path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" />
          <polyline points="16,17 21,12 16,7" />
          <line x1={21} y1={12} x2={9} y2={12} />
        </svg>;
      case "clipboard":
        return <svg {...common}>
          <rect x={6} y={4} width={12} height={16} rx={2} />
          <rect x={9} y={2} width={6} height={4} rx={1} />
          <line x1={9} y1={11} x2={15} y2={11} />
          <line x1={9} y1={15} x2={15} y2={15} />
        </svg>;
      case "clock":
        return <svg {...common}><circle cx={12} cy={12} r={9} /><polyline points="12,7 12,12 15.5,14" /></svg>;
      case "trash":
        return <svg {...common}>
          <path d="M4 7h16" />
          <path d="M6 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2" />
          <path d="M19 7l-1 13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 7" />
          <line x1={10} y1={11} x2={10} y2={17} />
          <line x1={14} y1={11} x2={14} y2={17} />
        </svg>;
      case "camera":
        return <svg {...common}>
          <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
          <circle cx={12} cy={14} r={3.5} />
        </svg>;
      case "paperclip":
        return <svg {...common}>
          <path
            d="M20.5 12.5 12.9 20a4.2 4.2 0 0 1-6-6l7.6-7.5a2.8 2.8 0 0 1 4 4L11 18a1.4 1.4 0 0 1-2-2l6.5-6.4"
          />
        </svg>;
      case "eye":
        return <svg {...common}>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
          <circle cx={12} cy={12} r={3} />
        </svg>;
      case "eye-off":
        return <svg {...common}>
          <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" />
          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" />
          <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
          <line x1={1} y1={1} x2={23} y2={23} />
        </svg>;
      case "alert-triangle":
        return <svg {...common}>
          <path d="M12 3 22 20H2z" />
          <line x1={12} y1={9} x2={12} y2={13.5} />
          <circle cx={12} cy={16.5} r={0.6} fill="currentColor" stroke="none" />
        </svg>;
      case "check-circle":
        return <svg {...common}>
          <circle cx={12} cy={12} r={9} />
          <polyline points="8,12.5 11,15.5 16,9" />
        </svg>;
      case "help":
        return <svg {...common}>
          <circle cx={12} cy={12} r={9} />
          <path d="M9.4 9.2a2.7 2.7 0 1 1 3.4 3.1c-.6.2-.8.6-.8 1.2v.4" />
          <line x1={12} y1={16.8} x2={12} y2={16.9} />
        </svg>;
      case "printer":
        return <svg {...common}>
          <path d="M6 9V3h12v6" />
          <rect x={4} y={9} width={16} height={8} rx={1} />
          <rect x={8} y={13} width={8} height={6} />
        </svg>;
      case "save":
        return <svg {...common}>
          <path d="M5 3h11l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
          <path d="M8 3v6h8V3" />
          <path d="M8 21v-7h8v7" />
        </svg>;
      case "arrow-right":
        return <svg {...common}>
          <line x1={4} y1={12} x2={20} y2={12} />
          <polyline points="13,5 20,12 13,19" />
        </svg>;
      case "party":
        return <svg {...common}>
          <path d="M4 21 14 9" />
          <path d="M15 3l1.5 2.3L19 4l-.7 2.6L21 8l-2.4.8L18 11l-2.1-1.5L14 11l.3-2.6L12 7l2.5-.8L15 3z" />
          <circle cx={5.5} cy={15} r={1} fill="currentColor" stroke="none" />
          <circle cx={9} cy={19.5} r={1} fill="currentColor" stroke="none" />
        </svg>;
      case "mountain":
        return <svg {...common}><path d="M3 20 9.5 7l4 6.5L16 10l5 10z" /></svg>;
      case "snowflake":
        return <svg {...common}>
          <line x1={12} y1={2} x2={12} y2={22} />
          <line x1={4.5} y1={6.5} x2={19.5} y2={17.5} />
          <line x1={4.5} y1={17.5} x2={19.5} y2={6.5} />
        </svg>;
      case "banknote":
        return <svg {...common}>
          <rect x={2} y={6} width={20} height={12} rx={2} />
          <circle cx={12} cy={12} r={3} />
          <line x1={6} y1={9} x2={6.01} y2={9} />
          <line x1={18} y1={15} x2={18.01} y2={15} />
        </svg>;
      case "credit-card":
        return <svg {...common}>
          <rect x={2} y={5} width={20} height={14} rx={2} />
          <line x1={2} y1={10} x2={22} y2={10} />
          <line x1={6} y1={15} x2={10} y2={15} />
        </svg>;
      default:
        return null;
    }
  }
