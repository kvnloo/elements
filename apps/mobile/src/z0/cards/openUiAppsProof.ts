/** One Board holding the four app cards, in the same openui-lang an agent emits. */
export const OPENUI_APPS_PROOF_CODE = [
  'root = Board("App cards proof", "RideOptions, MailList, Route and PullRequest.", [rides, mail, route, pr])',
  'rides = RideOptions("uber", "Ferry Building", "SFO Terminal 2", [{name: "UberX", minutes: 4, price: "$31.20", seats: 4}, {name: "Comfort", minutes: 6, price: "$38.90", seats: 4}])',
  'mail = MailList("invoices from Acme", [{from: "Acme Billing", subject: "Invoice #4512", snippet: "Your October invoice is ready.", time: "9:41 AM", unread: true}])',
  'route = Route("Home", "Ferry Building", "drive", 18, "6.2 mi", ["Head north on Valencia St", "Turn right on Embarcadero", "Arrive at Ferry Building"], null, null, null, 1)',
  'pr = PullRequest(160, "Lazy-load the PDF module", "ready", "poteto/w32-r7b-pdf-lazy", "staging", [{name: "Tests", status: "pass", detail: "vitest"}], 0)',
].join("\n");

export const OPENUI_APP_CARD_NAMES = ["RideOptions", "MailList", "Route", "PullRequest"] as const;
