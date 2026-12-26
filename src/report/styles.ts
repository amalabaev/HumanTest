export const styles = `
:root {
  color-scheme:light;
  --paper:#f5f6f3;--ink:#132d2c;--muted:#536867;--line:#d5dfdb;
  --green:#10664e;--brand:#15433b;--mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  font:16px/1.48 "Segoe UI",system-ui,-apple-system,BlinkMacSystemFont,sans-serif;
  color:var(--ink);background:var(--paper);
  -webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums;
}
* {box-sizing:border-box}
body,p,h1,h2,h3,h4,ul,dd,dl,dt {margin:0}
ul {list-style:none;padding:0}
a {color:inherit;text-decoration:none}
button,select {font:inherit;color:inherit;background:transparent;border:0;padding:0}
.interactive button,.interactive [data-row],summary,select {cursor:pointer}
button:focus-visible,select:focus-visible,summary:focus-visible,a:focus-visible {
  outline:3px solid #1579be;outline-offset:3px;border-radius:4px
}
button:hover,select:hover {outline-offset:2px}
main:focus,article:focus {outline:none}
summary {list-style:none}
summary::-webkit-details-marker {display:none}
summary::marker {display:none}
button svg,.ic {display:block;flex:none;pointer-events:none}
.symbols {position:absolute;width:0;height:0;overflow:hidden}
.ic {fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.sr,.skip-link:not(:focus) {
  width:1px;height:1px;padding:0;overflow:hidden;position:absolute!important;
  clip-path:inset(50%);white-space:nowrap;border:0
}
.skip-link:focus {position:fixed;top:10px;left:10px;background:#fff;color:var(--ink);padding:12px;z-index:5}
.skip {--accent:#526376;--tint:#eaf0f4}
.pass {--accent:#0b6a4c;--tint:#e3f6eb}
.fail {--accent:#ad3026;--tint:#ffebe6}
.warning {--accent:#875000;--tint:#fff1ca}
.unknown {--accent:#4d539a;--tint:#eeedff}
.between,header,.legend,footer,.detail-head,.tools,.brand,.stats,.case-name,
.nav-status,.action-icon,.pick-gesture,.mark,.state,.details h3,.technical summary,
.tools button,.source h4,.stats span,.duration,.fields li,.legend summary {
  display:flex;align-items:center;gap:8px
}
header,.between,.legend,footer,.detail-head {justify-content:space-between}
.frame {width:min(1012px,calc(100% - 80px));margin:0 auto}
.frame.multi {width:min(1270px,calc(100% - 72px))}
header {border-bottom:1px solid var(--line);padding:20px 0}
.brand {font-size:22px;font-weight:700;letter-spacing:-.9px;gap:11px}
.brand span {font:12px/1.6 var(--mono);letter-spacing:.1px;color:#566968;align-self:flex-end;margin-bottom:4px}
.tools {gap:19px;color:var(--muted);font-size:13px}
.tools button {
  min-height:36px;color:var(--ink);background:#fff;border-radius:8px;
  border:1px solid var(--line);padding:7px 13px;font-weight:600
}
.tools button:hover {border-color:#95b5aa;background:#fafffc}
.tools button[hidden] {display:none}
#export-initial {color:#fff;background:var(--brand);border-color:var(--brand)}
#export-initial:hover {background:var(--green);border-color:var(--green)}
.workbench {margin-top:28px;display:grid;align-items:start;grid-template-columns:minmax(0,1fr)}
.multi .workbench {grid-template-columns:254px minmax(0,1fr);gap:clamp(25px,3.5vw,55px)}
aside {min-width:0}
nav {display:grid;gap:4px}
nav .between {padding:4px 11px 10px 12px}
nav h2,.case-name {font-size:13px;font-weight:650;color:var(--muted)}
nav h2 {font-size:15px;color:var(--ink)}
.total {border:1px solid var(--line);padding:1px 7px;border-radius:6px;color:var(--muted);font:13px/1.3 var(--mono)}
nav a {
  border-radius:9px;display:grid;grid-template-columns:17px 1fr 17px;align-items:center;gap:10px;
  min-height:46px;border:1px solid transparent;padding:10px 11px;font-size:14px;font-weight:550
}
nav a:hover {background:#e9efeb}
.number {font:13px/1.2 var(--mono);color:#586d69}
.nav-status {color:var(--accent)}
nav a[aria-current="page"] {
  background:#fff;border-color:#b9cec6;font-weight:650;color:#123e34;
  box-shadow:0 2px 3px #1d553406,0 4px 10px #23473a06
}
nav a[aria-current="page"] .number {color:#176947}
article {min-width:0;margin-bottom:22px}
.eyebrow {align-items:center}
.case-name {letter-spacing:.7px;text-transform:uppercase;font:600 12px/1.5 var(--mono);color:var(--green)}
.mark,.state {display:inline-flex;font-weight:620;line-height:1.32;color:var(--accent);gap:6px;font-size:13px}
.mark {border-radius:18px;background:var(--tint);padding:6px 11px 6px 9px}
article h2 {margin:8px 0 8px;letter-spacing:-1.25px;font-size:clamp(28px,2.8vw,38px);font-weight:665;line-height:1.16;text-wrap:balance}
.intro {max-width:84ch;color:#415957;font-size:16px;line-height:1.5;text-wrap:pretty}
.stats {font-size:13px;color:var(--muted);gap:5px 18px;flex-wrap:wrap;margin:13px 0 19px}
.stats span {gap:6px}
.coverage {font-size:13px;color:#4d5374;margin:-6px 0 16px;display:flex;align-items:flex-start;gap:7px}
.coverage svg {margin-top:2px}
.retry-summary {display:flex;align-items:flex-start;gap:9px;padding:11px 14px;margin:0 0 16px;background:var(--tint);color:#613e0c;border-radius:10px;font-size:14px;break-inside:avoid}
.retry-summary .ic {margin-top:2px}
.retry-summary b {display:block;font-weight:650}
.retry-warning {display:flex;align-items:flex-start;gap:7px;margin-top:8px;color:var(--accent);font-size:15px;font-weight:650;break-before:avoid}
.retry-warning .ic {margin-top:3px}
.follow-up {
  background:#fff;border:1px solid var(--line);border-radius:12px;
  box-shadow:inset 3px 0 var(--accent);margin:0 0 17px;color:var(--ink)
}
.follow-up.pass {background:#ecf6f0;border-color:#c9dfd5;box-shadow:none}
.follow-up summary {display:flex;align-items:center;padding:13px 17px 13px 19px;gap:10px}
.follow-up summary:hover .session-title {text-decoration:underline;text-underline-offset:3px}
.follow-up summary:focus-visible {border-radius:10px}
.follow-up summary>.ic {color:var(--muted);transform:rotate(-90deg)}
.follow-up[open] summary>.ic {transform:none}
.session-title {display:flex;align-items:center;gap:8px;font-size:15px;font-weight:630}
.session-title .ic,.session-count {color:var(--accent)}
.session-count {margin-left:auto;font-size:14px;font-weight:600;text-wrap:balance}
.session-body {padding:0 19px 13px;font-size:13px}
.session-body ul {border-bottom:1px solid var(--line);margin:0 0 11px}
.session-body li {
  display:grid;grid-template-columns:minmax(175px,1.1fr) minmax(90px,.55fr) minmax(220px,1.4fr);
  gap:12px;align-items:baseline;padding:9px 0;border-top:1px solid var(--line)
}
.session-gesture,.session-source,.session-method {color:var(--muted)}
.session-gesture b {font-weight:600;color:var(--ink)}
.session-result {overflow-wrap:anywhere;text-wrap:pretty}
.session-result .state {vertical-align:middle;margin-right:1px}
.session-result>span+span {color:#425957}
.session-body p+p {margin-top:5px}
.session-method {font-size:12px}
.initial-check {font-size:15px;line-height:1.4;font-weight:630;margin:18px 0 10px}
.comparison {
  border-radius:14px;border:1px solid var(--line);overflow:hidden;background:#fff;
  box-shadow:0 2px 3px #28463804;
}
table {border-collapse:collapse;width:100%;font-size:14px;table-layout:fixed}
table td,table th {padding:0 5px;border-bottom:1px solid #e4eae7;text-align:center}
thead {background:#fbfcfb;color:var(--muted)}
thead th {font-size:12px;font-weight:600;height:40px}
thead th:first-child {width:26%;text-align:left;padding-left:19px}
thead th:nth-child(2) {width:13%}
thead th:nth-child(3),thead th:nth-child(4),thead th:nth-child(5) {width:12%}
thead th:last-child {width:25%;text-align:left;padding-left:20px}
tbody th {padding-left:12px;text-align:left}
tbody tr {height:56px}
.interactive tbody tr:hover {background:#f6faf8}
.interactive tbody tr[data-active=true] {background:#ecf6f0}
.interactive tbody tr[data-active=true] th {box-shadow:inset 3px 0 #12785a}
.interactive tbody tr:has(:focus-visible) {outline:2px solid #0d70ab;outline-offset:-3px}
.pick-gesture {text-align:left;line-height:1.35;font-weight:600;min-height:44px;padding-left:4px;gap:10px;width:100%}
.pick-gesture:focus-visible {outline:none}
.action-icon {color:#405c58;display:inline-flex;background:#f1f5f2;padding:6px;border-radius:7px}
.interactive tr[data-active=true] .action-icon {color:#145a44;background:#fff}
.value b {font:600 15px/1.5 var(--mono)}
.value.alert b {color:#ae3529}
.value.hidden-field b {color:#82510e}
td.verdict {text-align:left;padding:0 20px;position:relative}
td.verdict .state {vertical-align:middle}
td.verdict>.ic {position:absolute;right:14px;top:calc(50% - 7px);color:#81918d}
.interactive tr[data-active=true] .verdict>.ic {color:var(--green);transform:rotate(90deg)}
.legend {align-items:flex-start;color:var(--muted);font-size:12px;padding:0 18px;gap:12px}
.legend>span {margin:12px 0;flex:none}
.legend summary {width:fit-content;gap:6px;padding:12px 0;font-weight:600}
.legend summary:hover {color:var(--green);text-decoration:underline;text-underline-offset:3px}
.legend dl {padding:0 0 16px}
.legend dl div {display:grid;grid-template-columns:94px minmax(0,1fr);gap:10px;font-size:13px;padding:4px 0}
.legend dt {font-weight:600;color:#2a4544}
.varies {font-size:13px;color:var(--muted);padding:0 18px 12px}
.details {
  --muted-teal:#b4d3cb;--faint:#3b5c56;
  color:#fff;background:#143c38;border-radius:14px;margin-top:16px;padding:0 22px;
  border:1px solid #123933
}
.detail-head {padding:14px 0;border-bottom:1px solid var(--faint);gap:12px;flex-wrap:wrap;min-height:60px}
.detail-head h3 {font-weight:620;font-size:18px;letter-spacing:-.3px;gap:10px}
.detail-head h3 svg {color:#bdedce}
.switch {display:flex;align-items:center;flex-wrap:wrap;background:#0e2d2a;border-radius:9px;padding:3px;gap:1px}
.switch button {display:flex;align-items:center;gap:6px;padding:6px 13px;color:#c0d7d1;font-size:13px;min-height:31px;font-weight:600;border:1px solid transparent;border-radius:6px}
.switch button:hover {background:#214f49;color:white}
.switch button[aria-pressed=true] {background:#f2fbf5;color:#143e38}
.details :focus-visible {outline-color:#b6eebc}
.proof {display:grid;grid-template-columns:minmax(0,1.3fr) minmax(265px,1fr);gap:28px;padding:19px 0}
.source h4 {font-size:15px;font-weight:620}
.source h4 .ic {color:#a0dcc1}
.source h4 small {padding-left:10px;border-left:1px solid #56736a;color:#c4d9d4;font-weight:500;font-size:13px}
.source p,.reasons {font-size:14px;line-height:1.45;color:#e0efea}
.source p {margin-top:5px}
.reading {border-left:1px solid var(--faint);padding-left:24px;display:flex;flex-direction:column;justify-content:flex-start;gap:11px}
.duration {color:#c7ded8;font:13px/1.4 var(--mono);gap:6px;white-space:nowrap}
.details .pass {--accent:#adf1c7}
.details .fail {--accent:#ffb3a4}
.details .warning {--accent:#ffe099}
.details .unknown {--accent:#d4d8ff}
.details .skip {--accent:#d2ddd9}
.fields {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:12px}
.fields li {color:var(--accent);gap:5px;padding:4px 8px;background:#234f48;border-radius:6px;font-size:13px;font-weight:580}
.fields .fail {color:#ffcdc0;background:#583d37}
.fields .skip {background:#334d4c}
.fields .unreadable {font-size:12px;font-weight:400}
.field-matrix {font-size:13px;margin-top:12px;max-width:520px}
.also-read {border-top:1px solid var(--faint);padding-top:13px;margin-top:4px}
.also-read h4 {flex-wrap:wrap;gap:5px 8px}
.also-read p {font-size:13px;color:var(--muted-teal)}
.field-matrix [role=row] {
  display:grid;grid-template-columns:minmax(0,1fr) repeat(2,minmax(85px,1fr));gap:7px;
  align-items:center;padding:4px 0;line-height:1.35;border-top:1px solid var(--faint)
}
.field-matrix [role=row]:first-child {border-top:0;padding-top:0}
.field-matrix [role=columnheader] {font-size:12px;color:var(--muted-teal)}
.field-matrix [role=rowheader] {font-weight:600;overflow-wrap:anywhere}
.field-matrix [role=cell] {display:flex;align-items:center;gap:5px;color:var(--accent)}
.reasons {display:grid;gap:6px;padding:14px 0;border-top:1px solid var(--faint)}
.reasons li {display:flex;gap:9px;align-items:baseline}
.reasons svg {align-self:flex-start;margin-top:2px;color:#afdecc}
.timeline {font-size:12px;color:var(--muted-teal)}
.timeline .between {align-items:baseline}
.timeline b {font:600 13px/1.4 var(--mono);color:#fff;white-space:nowrap}
.timeline svg {display:block;overflow:visible;margin:3px 0}
.technical {border-top:1px solid var(--faint)}
.technical summary {font-size:13px;color:#d8ebe6;font-weight:570;min-height:40px;width:fit-content}
.technical summary .ic {transform:rotate(-90deg)}
.technical[open] summary .ic {transform:none}
.technical summary:hover {color:white}
.technical dl {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px;margin:4px 0 12px}
.technical dt {font-size:12px;color:var(--muted-teal)}
.technical dd {font-size:14px;color:#fff;font-weight:590;overflow-wrap:anywhere}
.technical p {color:#c1dad4;font-size:13px;margin:0 0 17px}
footer {font-size:12px;gap:6px 18px;flex-wrap:wrap;color:var(--muted);padding:0 1px 24px}
.limits {display:flex;align-items:flex-start;gap:7px;color:#405855;font-size:13px;width:100%;margin-bottom:5px}
.limits .ic {margin-top:2px}
.mini,.compact-menu,.switch,#print,footer time {display:none}
.interactive .plain-label,.interactive [data-case][data-active=false],
.interactive [data-gesture][data-active=false],.interactive [data-trial][data-active=false] {display:none}
.interactive .switch,.interactive #print {display:flex}
.plain-label {margin-top:12px}
@media screen and (max-width:1199px) {
  .frame.multi {width:calc(100% - 52px)}
  .multi .workbench {grid-template-columns:228px minmax(0,1fr);gap:21px}
  nav a {gap:8px;padding:9px 8px;font-size:13px}
  .pick-gesture {font-size:13px;gap:7px;padding-left:1px}
  td.verdict {padding-left:12px}
  thead th:last-child {padding-left:12px}
  table .state {font-size:12px;gap:4px}
}
@media screen and (max-width:1039px) {
  .frame,.frame.multi {width:calc(100% - 60px)}
  .workbench,.multi .workbench {grid-template-columns:minmax(0,1fr);gap:20px;margin-top:20px}
  .interactive aside nav {display:none}
  .interactive .compact-menu {display:block;position:relative}
  .compact-menu select {
    width:100%;font-size:14px;font-weight:600;line-height:1.4;appearance:none;border:1px solid #bdcec5;
    text-overflow:ellipsis;
    background:#fff;border-radius:9px;padding:12px 36px 12px 14px
  }
  .compact-menu .ic {position:absolute;right:14px;top:50%;transform:translateY(-50%)}
}
@media screen and (max-width:820px) {
  .frame,.frame.multi {width:calc(100% - 36px)}
  .tools {gap:10px}
  .tools:has(#export-initial:not([hidden])) time {display:none}
  .frame:has(#export-initial:not([hidden])) footer time {display:inline}
  td.verdict>.ic {display:none}
  td.verdict {padding-right:5px}
  thead th {font-size:11px}
  .details {padding:0 18px}
  .proof {gap:18px}
  .reading {padding-left:16px}
}
@media screen and (max-width:700px) {
  .frame,.frame.multi {width:calc(100% - 28px)}
  header {padding:14px 0}
  .brand {font-size:20px;gap:8px}
  .brand svg {width:32px;height:32px}
  .brand span {margin-bottom:2px}
  .tools time {display:none}
  footer time {display:inline}
  .tools button {min-height:34px;border-radius:7px;padding:7px 10px;font-size:12px;gap:6px}
  .compact-menu select {font-size:14px}
  .workbench,.multi .workbench {gap:18px;margin-top:15px}
  .eyebrow {gap:8px;flex-wrap:wrap}
  .case-name {font-size:11px;letter-spacing:.18px}
  .mark {font-size:12px;padding:5px 9px 5px 7px}
  article h2 {font-size:28px;letter-spacing:-.8px}
  .intro {font-size:15px}
  .stats {margin:10px 0 14px}
  .comparison,.details {border-radius:11px}
  .follow-up {border-radius:10px;margin-bottom:13px}
  .follow-up summary {
    display:grid;grid-template-columns:minmax(0,1fr) 16px;gap:4px 8px;
    padding:12px 13px 12px 14px
  }
  .session-title {font-size:14px;gap:7px}
  .session-count {grid-column:1/2;grid-row:2;margin-left:24px;font-size:13px}
  .follow-up summary>.ic {grid-column:2;grid-row:1/3}
  .session-body {padding:0 14px 13px}
  .session-body li {grid-template-columns:minmax(0,1fr) auto;gap:4px 8px}
  .session-source {font-size:12px;text-align:right}
  .session-result {grid-column:1/-1}
  .initial-check {margin:14px 0 8px}
  table,tbody {display:block}
  thead {position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
  tbody tr {
    display:grid;height:auto;grid-template-columns:1.2fr 1fr 1fr 1fr;
    border-bottom:1px solid var(--line);padding:10px 12px 9px;gap:6px 4px;
    position:relative;
  }
  table tbody th,table td {border:0;padding:0}
  .interactive tbody tr[data-active=true] {box-shadow:inset 3px 0 #12785a}
  .interactive tbody tr[data-active=true] th {box-shadow:none}
  tbody th {grid-column:1/3;grid-row:1}
  .pick-gesture {font-size:13px;min-height:29px;font-weight:620;padding-left:0;gap:6px}
  .action-icon {padding:4px;border-radius:5px}
  .action-icon .ic {width:16px;height:16px}
  td.verdict {grid-column:3/5;grid-row:1;display:flex;align-items:center;justify-content:flex-end;padding:0}
  td.verdict .state {gap:4px;font-size:12px}
  td.verdict>.ic {display:none}
  td.value {text-align:left;line-height:1.3}
  .mini {display:block;font-size:11px;color:var(--muted);margin-bottom:1px}
  .value b {font-size:14px}
  .legend {padding:0 12px;gap:8px}
  .legend:has(details[open])>span {display:none}
  .legend dl div {grid-template-columns:82px minmax(0,1fr)}
  .varies {padding:0 12px 10px}
  .details {padding:0 15px;margin-top:14px}
  .detail-head {padding:13px 0;gap:10px}
  .detail-head h3 {font-size:16px;gap:8px}
  .source h4 {flex-wrap:wrap}
  .proof {display:block;padding:14px 0}
  .field-matrix {font-size:12px}
  .field-matrix [role=row] {gap:4px;grid-template-columns:minmax(0,1fr) repeat(2,minmax(82px,1fr))}
  .field-matrix [role=cell] {gap:3px}
  .reading {border-left:0;margin-top:14px;padding:14px 0 0;border-top:1px solid var(--faint)}
  .technical dl {grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .technical summary {min-height:44px}
  footer {line-height:1.55}
}
@media screen and (max-width:600px) {
  header:has(#export-initial:not([hidden])) {display:grid;grid-template-columns:minmax(0,1fr) auto;row-gap:12px}
  .tools:has(#export-initial:not([hidden])) {display:contents}
  #export-initial {grid-column:1/-1;min-height:44px;justify-content:center;font-size:13px}
  #export-initial span {display:inline}
}
@media screen and (max-width:374px) {
  .frame,.frame.multi {width:calc(100% - 22px)}
  .brand span, .tools button span {display:none}
  .case-name {font-size:10px}
  .mark {font-size:11px}
  .mini {font-size:10px}
  tbody tr {padding:10px}
  td.verdict .state,.pick-gesture {font-size:12px}
  .legend {font-size:11px}
}
@media(forced-colors:active) {
  .interactive tbody tr[data-active=true], nav a[aria-current=page], .switch button[aria-pressed=true] {outline:2px solid Highlight;outline-offset:-3px}
  .details,.mark,.fields li,.follow-up {border:1px solid CanvasText}
}
@page {margin:12mm}
@media print {
  :root {font-size:13px;color:#132d2c;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .frame,.frame.multi {width:100%}
  header {padding:0 0 8px}
  .tools time {display:inline}
  .workbench,.multi .workbench {display:block;margin-top:16px}
  aside,.interactive #print,#export-initial,.interactive .switch,.legend,.technical summary {display:none}
  .interactive [data-gesture][data-active=false],.interactive [data-trial][data-active=false],
  .interactive .plain-label {display:block}
  .details {background:#fff;color:var(--ink);border-color:#a9c0b8;margin-top:10px}
  .trial {break-inside:avoid}
  .detail-head {min-height:0;padding:8px 0;border-color:var(--line);break-after:avoid}
  .details h3,.details h4 {font-size:14px}
  .details .ic,.details p,.details span,.details b,.details dd,.details dt,.details small,.details ul,.details li {color:var(--ink)!important}
  .proof {padding:8px 0}
  .reading,.technical,.reasons {border-color:var(--line)}
  .fields {margin-top:7px}
  .fields li,.fields .fail,.fields .skip {background:#fff;border:1px solid #c5d3ca;padding:2px 6px}
  .field-matrix [role=row] {border-color:var(--line)}
  .timeline svg {display:none}
  .technical {border:none}
  .reasons {padding:7px 0}
  .comparison {break-inside:avoid}
  .initial-check,.follow-up summary {break-after:avoid}
  .follow-up::details-content {content-visibility:visible}
  .follow-up summary>.ic {display:none}
  .follow-up {margin-bottom:9px}
  .follow-up summary {padding:8px 14px}
  .session-body {padding:0 14px 9px}
  .session-body li {break-inside:avoid;padding:6px 0}
  .state {font-size:12px}
  td.verdict>.ic {display:none}
  td.verdict {padding:0 8px}
  thead th {font-size:11px}
  thead th:last-child {padding-left:8px}
  .intro {font-size:14px}
  article h2 {font-size:22px;margin:5px 0 6px}
  .stats {margin:5px 0 10px}
  tbody tr {height:46px}
  .pick-gesture {font-size:13px}
}

/* The initial and later checks use the same stylesheet and CSP. */
.dates {display:flex;align-items:center;gap:18px;background:#e8efeb;border-radius:11px;padding:14px 20px;margin-bottom:16px}
.dates span {color:#4a605e;font-size:13px}
.dates time {display:block;color:var(--ink);font-size:15px;font-weight:600}
.dates .ic {margin:0 10px;color:var(--green)}
.check-row {border-top:1px solid var(--line)}
.readback-total {font-size:15px;font-weight:650;color:var(--ink);text-wrap:balance}
.check-labels,.check-row summary {
  display:grid;grid-template-columns:25% 13% 12% 13% 12% 25%;align-items:center;
  padding:10px 16px;text-align:center
}
.database-lookup .check-labels,.database-lookup .check-row summary {grid-template-columns:25% 25% 13% 12% 25%}
.database-lookup .check-labels span:nth-child(2),.check-value.prior {text-align:left}
.check-value.prior b {font:500 13px/1.4 "Segoe UI",system-ui,sans-serif;color:#334a48}
.check-labels {background:#fbfcfb;color:var(--muted);font-size:12px;font-weight:600}
.check-labels span:first-child,.check-labels span:last-child,.check-row .state {text-align:left;padding-left:4px}
.check-row summary:hover {background:#f6faf8}
.check-row summary:focus-visible {outline-offset:-3px}
.check-row[open] summary {background:#ecf6f0;box-shadow:inset 3px 0 #12785a}
.check-row[open] .action-icon {background:#fff;color:var(--green)}
.check-name {display:flex;align-items:center;text-align:left;gap:9px;font-weight:600;font-size:14px}
.check-name small {display:block;color:var(--muted);font-size:12px;font-weight:500}
.check-row .state>.ic:last-child {margin-left:auto;color:#526c65}
.check-row[open] .state>.ic:last-child {transform:rotate(90deg)}
.check-value b {font:600 14px/1.4 var(--mono)}
.check-value small {display:block;color:var(--accent);font-size:12px;font-weight:600;line-height:1.25}
.check-value span {position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.check-row .details {margin:0;border-radius:0;padding:16px 20px;break-inside:avoid}
.check-row .details .between {flex-wrap:wrap;gap:4px 18px}
.check-row .details .between span {font-size:12px;color:var(--muted-teal)}
.check-row .details h3 {font-size:15px}
.check-row .details p {margin-top:6px;color:#e0efea;font-size:14px}
.check-legend {padding:13px 18px;font-size:13px;color:var(--muted);border-top:1px solid var(--line)}
@media screen and (max-width:860px) {
  .check-name,.check-value b {font-size:13px}
  .check-row .state,.check-labels {font-size:12px}
}
@media screen and (max-width:700px) {
  .dates {display:grid;grid-template-columns:minmax(0,1fr);gap:9px;padding:12px 15px}
  .dates .ic,.check-labels {display:none}
  .dates span {font-size:12px}
  .dates time {font-size:14px}
  .check-row summary {grid-template-columns:1fr 1fr 1.13fr .97fr;gap:9px 2px;padding:12px;text-align:left}
  .database-lookup .check-row summary {grid-template-columns:1fr 1fr 1.13fr .97fr}
  .check-value.prior {grid-column:1/3}
  .check-value.prior b {font-size:12px}
  .check-name {grid-column:1/3;grid-row:1;gap:5px}
  .check-row .state {grid-column:3/5;grid-row:1;font-size:12px;padding-left:2px;gap:3px;justify-content:flex-end}
  .check-row .state>.ic:last-child {margin-left:3px}
  .check-value {align-self:start}
  .check-value span {position:static;display:block;clip-path:none;width:auto;height:auto;color:var(--muted);font-size:11px}
  .check-value b {font-size:12px}
  .check-value small {font-size:11px;overflow-wrap:anywhere}
  .readback-total {font-size:14px}
  .check-legend,.check-row .details {padding:12px 14px}
}
@media print {
  .recheck .comparison {break-inside:auto}
  .check-row {break-inside:avoid}
  .check-row .details {padding:8px 14px}
  .check-row .state>.ic:last-child {display:none}
  .check-name,.check-row .state,.check-value b {font-size:12px}
  .check-row::details-content {content-visibility:visible}
}
`;
