// Generates the demo set for quote Q-000004 (Atlas Food Services, C52031).
// Made-up data only. Run from the quoteflow folder:
//   node sample-data/generate-demo.js
// Writes sample-data/demo/: the competitor invoice (HTML; print it to PDF, see README below),
// the three pricing files and item-matches.json.
//
// Every price state appears once:
//   PPL (yellow, can override) · CTLGPKE (locked) · Deviation · Pack Ship · house only (no account price)
//   · a line we can't beat (Blind) · two Large opportunity lines · a recycled cup for a suggested alternative.
const XLSX = require("xlsx");
const fs = require("node:fs");
const path = require("node:path");

const OUT = path.join(__dirname, "demo");
fs.mkdirSync(OUT, { recursive: true });

// their: competitor invoice line · our: our item · acct/house: rows in each price file (null = not on that file)
const lines = [
  { their: "HP-55120", desc: "Nitrile gloves, large, powder free", qty: 40, uom: "BX", theirPrice: 11.49,
    our: "JS5101", ourUom: "BX", ourDesc: "Nitrile exam gloves, large, powder free, 100 ct", category: "Safety",
    acct: { price: 10.25, cost: 7.4, method: "Contract" }, house: { cost: 7.8 }, direct: 7.55, list: 13.5 },
  { their: "HP-30815", desc: "Copy paper, 20 lb, letter size", qty: 25, uom: "CT", theirPrice: 45.99,
    our: "NS1001", ourUom: "CT", ourDesc: "Copy paper, 20 lb, letter size, 10 reams", category: "Paper",
    acct: { price: 42.5, cost: 32.5, method: "PPL - Atlas Food Services" }, house: { cost: 34.1 }, direct: 33.0, list: 48.0 },
  { their: "HP-71402", desc: "Paper towels, multifold, white", qty: 30, uom: "CS", theirPrice: 38.75,
    our: "JS5102", ourUom: "CS", ourDesc: "Multifold paper towels, white, 4000 ct", category: "Janitorial",
    acct: { price: 36.1, cost: 25.8, method: "CTLGPKE" }, house: { cost: 27.0 }, direct: 26.2, list: 41.0 },
  { their: "HP-88210", desc: "Trash liners 40-45 gal, black", qty: 12, uom: "CS", theirPrice: 36.2,
    our: "JS5103", ourUom: "CS", ourDesc: "Can liners, 40-45 gal, black, 100 ct", category: "Janitorial",
    acct: { price: 33.4, cost: 24.0, method: "Contract" }, house: { cost: 19.5 }, direct: 21.0, list: 39.0 }, // Deviation
  { their: "HP-12011", desc: "Paper cups 12 oz hot", qty: 20, uom: "CS", theirPrice: 64.9,
    our: "FS6101", ourUom: "CS", ourDesc: "Hot cups, 12 oz, white, 1000 ct", category: "Food Service",
    acct: { price: 58.75, cost: 43.1, method: "List less discount" }, house: { cost: 45.0 }, direct: 43.9, list: 69.0 },
  { their: "HP-44102", desc: "Disinfecting wipes, 75 ct", qty: 18, uom: "EA", theirPrice: 5.79,
    our: "JS5104", ourUom: "EA", ourDesc: "Disinfecting wipes, lemon, 75 ct", category: "Janitorial",
    acct: null, house: { cost: 3.62, price: 6.1, method: "List less discount" }, direct: 3.7, list: 6.5 }, // house only
  { their: "HP-93007", desc: "Hand soap refill 1 gal", qty: 12, uom: "EA", theirPrice: 14.25,
    our: "JS5105", ourUom: "EA", ourDesc: "Foaming hand soap refill, 1 gal", category: "Janitorial",
    acct: { price: 15.4, cost: 12.1, method: "List less discount" }, house: { cost: 12.6 }, direct: 12.3, list: 17.0 }, // can't beat: Blind
  { their: "HP-60318", desc: "Corrugated carton 18 in double wall", qty: 10, uom: "PK", theirPrice: 29.5,
    our: "PR3005", ourUom: "PK", ourDesc: "Corrugated carton, 18 x 18 x 18 in, double wall, pack of 10", category: "Packaging",
    acct: { price: 27.9, cost: 20.4, method: "Contract" }, house: { cost: 21.5 }, direct: 20.9, list: 33.0 }, // Pack Ship
  { their: "HP-21540", desc: "Whiteboard markers chisel black", qty: 6, uom: "DZ", theirPrice: 14.99,
    our: "MR4001", ourUom: "DZ", ourDesc: "Whiteboard marker, chisel tip, black", category: "Office",
    acct: { price: 13.6, cost: 10.2, method: "Contract" }, house: { cost: 10.7 }, direct: 10.4, list: 18.0 },
  { their: "HP-77030", desc: "Foam food container 9x9 hinged", qty: 15, uom: "CS", theirPrice: 41.8,
    our: "FS6102", ourUom: "CS", ourDesc: "Hinged food container, 9 x 9 in, 200 ct", category: "Food Service",
    acct: { price: 38.95, cost: 28.3, method: "List less discount" }, house: { cost: 29.9 }, direct: 28.9, list: 44.0 },
];

// Not on the invoice: our recycled cup, used when the quoter adds a suggested alternative under line 5.
const extras = [
  { our: "FS6103", ourUom: "CS", ourDesc: "Hot cups, 12 oz, recycled, 1000 ct", category: "Food Service",
    acct: { price: 54.2, cost: 39.4, method: "List less discount" }, house: { cost: 41.0 }, direct: 40.1, list: 63.0 },
];

const all = [...lines, ...extras];
const priceRow = (l, account, house) => {
  const src = house ? l.house : l.acct;
  return {
    "Account Number": account[0], "Account Name": account[1], "Item Number": l.our, "Item Status": "Active", "New ItemID": "",
    "Item Description": l.ourDesc, "Item UOM": l.ourUom, "Default UOM": l.ourUom,
    "Current Price": house ? (src.price ?? l.list) : src.price, "Current List": l.list, "Current Cost": src.cost,
    "Pricing Method": house ? (src.method || "List") : src.method,
  };
};
const costingRow = (l, i) => ({
  StockNumber: l.our, "Product Reference": l.our, "Target Item": l.our, Status: "Active", Description: l.ourDesc,
  UOM: l.ourUom, DefaultUOM: l.ourUom, Group_Description: l.category, "Product Category": l.category,
  LoadedCost: Math.round(l.direct * 102) / 100, DirectCost: l.direct, "Direct UOM": l.ourUom,
  Green: l.our === "FS6103" ? "Y" : "N", Recycled: l.our === "FS6103" ? "Y" : "N", HasContent: "Y", Stocked: "Y",
  "Current List Price": l.list, "Quantity On Hand": 80 + i * 15, SubstituteItem: "", CTLGE_Price: Math.round(l.list * 95) / 100,
});

function writeBook(rows, file) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), "Report");
  XLSX.writeFile(book, path.join(OUT, file));
  console.log("wrote", path.join("sample-data/demo", file), `(${rows.length} rows)`);
}

writeBook(all.filter((l) => l.acct).map((l) => priceRow(l, ["C52031", "Atlas Food Services"], false)), "1-account-pricing-C52031.xlsx");
writeBook(all.map((l) => priceRow(l, ["HOUSE", "House Account"], true)), "2-house-account-pricing.xlsx");
writeBook(all.map(costingRow), "3-costing-report.xlsx");

fs.writeFileSync(path.join(OUT, "item-matches.json"), JSON.stringify(
  lines.map((l) => ({ their_item: l.their, their_uom: l.uom, our_item: l.our, our_uom: l.ourUom })), null, 2) + "\n");
console.log("wrote sample-data/demo/item-matches.json");

// Competitor invoice as HTML. Each item row reads: item  description  qty  UOM  $price  $extended
const money = (v) => `$${v.toFixed(2)}`;
const rows = lines.map((l) => `<tr><td>${l.their}</td><td>${l.desc}</td><td>${l.qty}</td><td>${l.uom}</td><td>${money(l.theirPrice)}</td><td>${money(l.qty * l.theirPrice)}</td></tr>`).join("\n");
const sum = lines.reduce((t, l) => t + l.qty * l.theirPrice, 0);
fs.writeFileSync(path.join(OUT, "competitor-invoice.html"), `<!doctype html><html><head><meta charset="utf-8"><title>Harbor Point Supply invoice</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;margin:48px;color:#222}h1{font-size:20px;margin:0}table{border-collapse:collapse;width:100%;margin-top:24px}
th,td{padding:7px 10px;border-bottom:1px solid #ddd;text-align:left}th{background:#f2f2f2}td:nth-child(n+3){white-space:nowrap}.meta{margin-top:8px;color:#555}</style></head><body>
<h1>Harbor Point Supply</h1><div class="meta">Bill to: Atlas Food Services · Account 88-4410 · Date 10/28/2026</div>
<table><tr><th>Item</th><th>Description</th><th>Qty</th><th>UOM</th><th>Price</th><th>Amount</th></tr>
${rows}
</table><p style="margin-top:18px;text-align:right"><b>Subtotal ${money(sum)}</b></p></body></html>\n`);
console.log("wrote sample-data/demo/competitor-invoice.html");
