// Mock upstreams for FlipHub tests: ClickUp API (881 tasks), Cloudflare Access JWKS, product landing pages and image CDN.
// Every outbound fetch from the Worker goes through installFetch(); unknown hosts are refused.
import { generateKeyPairSync, createSign, createHash } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let sharp = null;
try { sharp = require(require.resolve("sharp", { paths: [process.cwd(), "/opt/npm-tools/node_modules"] })); } catch (e) { sharp = null; } // optional: nicer mock images

export const TEAM_HOST = "billowing-bread-61b2.cloudflareaccess.com";
export const AUD = "34566cfa4eac002328a1bc4f84ec3093d976888141db4689d9e8ac4baa388b9b";
export const LIST_ID = "901815189131";
export const TOKEN = "fake-clickup-token-for-local-tests-HARNESS_SECRET";
export const PW_SECRET = "PW-SECRET-hunter2-never-show";
export const USERNAME_SECRET = "login-user-secret-never-show";

export const MARKETERS = {
  helmi: { id: 294686500, username: "Helmi | Digital Marketer" },
  qisaidi: { id: 101408963, username: "Qi Saidi | Digital Marketer" },
  zulalif: { id: 113557103, username: "Zul Alif" },
  akhmal: { id: 113526868, username: "Akhmal" }
};
export const UNKNOWN_ASSIGNEE = { id: 99999001, username: "Farid | Intern" };
export const HISTORICAL_MARKETER = { id: 99999002, username: "Shahrul | Digital Marketer" };   // appears only on old tasks
export const OTHER_LIST_ID = "901800000777";   // tasks shown in the Products list but living in another list (TIML)
export const WEB_TEAM = [
  { id: 77000001, username: "Aina | Web Production" },
  { id: 77000002, username: "Haziq" },
  { id: 77000003, username: "Hasnul | Website" }          // a known Website Team member (KNOWN_WEBSITE_TEAM)
];
const FIELD = {
  myLink: "62c70ebf-ad13-4033-9565-2b7b9d55ece8", sgLink: "c3503026-d79e-483a-8fcc-7d4b8f0213bb",
  sku: "7915277c-adc5-43c2-a449-538584dbd235", websiteAssignee: "09af1db2-8f93-4e6a-9d1a-475327449ae2",
  productCost: "e3cb61b5-8ae6-4b8d-abd5-e9fb4b7dd45e", stateStatus: "b9ec92ca-c44b-46ed-a7e2-0e091e8837e3",
  niche: "b56febf1-bb14-46b9-9f34-b5ca588f6500", totalVariants: "7bf68410-9c27-4421-b1bd-dd16f658f032",
  tiktokLink: "232bc7ed-fcdd-4e9e-b87f-45421536097f", remarks: "2c139322-08d4-42b5-ac19-d7b9e604d94f",
  pixelOrderForm: "f8eb532c-af93-458d-bbad-9e176d15530b", htmlOrderForm: "aaaa1111-html-order-form-field",
  launchDate: "dddd4444-launch-date-field", unitPrice: "eeee5555-unit-price-field", contactEmail: "ffff6666-contact-email-field",
  contactPhone: "11117777-contact-phone-field", campaignLabels: "22228888-campaign-labels-field", computedScore: "33339999-computed-score-field",
  pw: "bbbb2222-pw-field", username: "cccc3333-username-field"
};
export const STATUSES = [
  { id: "s1", status: "REQUEST", color: "#9333ea", orderindex: 0, type: "open" },
  { id: "s2", status: "IN PLANNING", color: "#64748b", orderindex: 1, type: "custom" },
  { id: "s3", status: "PENDING FORM", color: "#be185d", orderindex: 2, type: "custom" },
  { id: "s4", status: "READY", color: "#2563eb", orderindex: 3, type: "custom" },
  { id: "s5", status: "RUNNING", color: "#16a34a", orderindex: 4, type: "custom" },
  { id: "s6", status: "PAUSE", color: "#d97706", orderindex: 5, type: "custom" },
  { id: "s7", status: "QA REVIEW", color: "#0891b2", orderindex: 6, type: "custom" },
  { id: "s8", status: "KILL", color: "#dc2626", orderindex: 7, type: "closed" },
  { id: "s9", status: "COMPLETE", color: "#0d9488", orderindex: 8, type: "closed" }
];
const NICHES = ["Beauty", "Health", "Food", "Home", "Pet", "Agriculture"];
const STATE_OPTS = ["Selangor", "Johor", "Singapore", "All states"];
const DOMAINS = ["kedaisini.com", "grabsini.com", "ordersini.co"];
const PRODUCTS = ["Pure Hair Tonic", "Radiance Sunscreen", "Basil Toothpaste", "Sulphur Body Wash", "Lemon S", "Serbuk Tomyam", "Kicap Mee", "Gula Kelapa", "Baja Siam", "Chopper Master", "Sacha Inchi Oil", "Pet Vitamin", "Kenaf Cat Litter", "Night Cream", "Foot Care Cream", "Sheet Mask", "Lutein Gummies", "ACV Gummies", "Sambal Paste", "Glass Coating"];

function statusFor(i) {
  const r = i % 20;
  if (r < 7) return STATUSES[4];        // RUNNING 35%
  if (r < 9) return STATUSES[3];        // READY
  if (r < 11) return STATUSES[5];       // PAUSE
  if (r < 15) return STATUSES[7];       // KILL
  if (r === 15) return STATUSES[0];     // REQUEST
  if (r === 16) return STATUSES[1];
  if (r === 17) return STATUSES[2];
  if (r === 18) return STATUSES[6];     // custom future status
  return STATUSES[8];
}
function user(u) { return { id: u.id, username: u.username, email: `${u.id}@example.test`, color: "#123456", initials: "XX", profilePicture: null }; }
function siteKind(host) {
  const h = createHash("md5").update(host).digest()[0] % 20;
  if (h === 0) return "redirect-bad";      // HTTPS redirects outside approved domains
  if (h === 1) return "https-down";        // HTTPS unreachable
  if (h === 2) return "ambiguous";         // Luxana page without a hero slot: two equal product photos
  if (h === 3) return "redirect-www";      // allowed redirect to www.
  if (h === 4) return "no-image";          // Luxana page data with no images at all
  if (h === 5) return "static-wp";         // not a Luxana form: server-rendered WordPress-style page
  if (h === 6) return "alert-first";       // Luxana page whose first slots are sales-alert images (alert-set-*.jpg)
  return "ok";                             // Luxana page: popup package images first, then the hero.* slot
}
export class MockClickUp {
  constructor(options) {
    options = options || {};
    this.latencyMs = options.latencyMs || 0;
    this.pageSize = 100;
    this.calls = [];          // { method, path, at }
    this.failPages = new Set();
    this.failAll = false;
    this.rateLimitPerMinute = options.rateLimitPerMinute || 100;
    this.failFieldWrites = new Set();
    this.writeForbidden = false;
    this.commentsForbidden = false;
    this.comments = new Map();
    this.nextWriteId = 1;
    this.tasks = [];
    const base = Date.UTC(2025, 0, 1);
    const total = options.count || 881;
    for (let i = 0; i < total; i += 1) this.tasks.push(this.makeTask(i, base + i * 3600 * 1000 * 10));
  }
  makeTask(i, createdMs) {
    const status = statusFor(i);
    const name = `${PRODUCTS[i % PRODUCTS.length]} ${Math.floor(i / PRODUCTS.length) + 1}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const domain = DOMAINS[i % DOMAINS.length];
    const keys = Object.keys(MARKETERS);
    let assignees = [user(MARKETERS[keys[i % 4]])];
    if (i % 37 === 0) assignees.push(user(MARKETERS[keys[(i + 1) % 4]]));      // two real marketers
    if (i % 53 === 0) assignees = [user(UNKNOWN_ASSIGNEE)];                       // unmapped assignee only
    if (i % 97 === 0) assignees = [];                                             // genuinely unassigned
    if (i % 71 === 5 && i < 400) assignees.push(user(HISTORICAL_MARKETER));       // a former / unconfirmed assignee
    const hasMy = status.status !== "REQUEST" || i % 2 === 0;
    const hasSg = i % 3 !== 0 && hasMy;
    const scheme = i % 4 === 0 ? "https" : "http";
    const web = i % 11 === 0 ? [] : [user(WEB_TEAM[i % 13 === 1 ? 2 : i % 2])];
    // Links on domains outside the three built-in ones, a bare host without scheme, and an invalid value.
    let myValue = hasMy ? `${scheme}://${slug}.${domain}` : undefined;
    if (hasMy && i % 29 === 7) myValue = `https://${slug}.shopnow.com.my`;
    else if (hasMy && i % 43 === 9) myValue = `${slug}.vercel.app`;
    else if (hasMy && i % 67 === 11) myValue = "rujuk group whatsapp";
    const fields = [
      { id: FIELD.myLink, name: "MY Link", type: "url", value: myValue },
      { id: FIELD.sgLink, name: "SG Link", type: "url", value: hasSg ? `${scheme}://sg${slug}.${domain}` : undefined },
      { id: FIELD.sku, name: "SKU", type: "short_text", value: `PLNT-${String(1000 + i)}` },
      { id: FIELD.websiteAssignee, name: "Website Assignee", type: "users", value: web.length ? web : undefined },
      { id: FIELD.productCost, name: "Product Cost", type: "text", value: i % 5 === 0 ? "Botol 100ml: RM12.50\nBotol 250ml: RM21.00\nCombo 3: RM55" : String(8 + (i % 30)) },
      { id: FIELD.stateStatus, name: "State Status", type: "drop_down", value: i % 4, type_config: { options: STATE_OPTS.map((n, k) => ({ id: `st${k}`, name: n, orderindex: k })) } },
      { id: FIELD.niche, name: "Niche", type: "drop_down", value: i % NICHES.length, type_config: { options: NICHES.map((n, k) => ({ id: `n${k}`, name: n, orderindex: k })) } },
      { id: FIELD.totalVariants, name: "Total Variants", type: "number", value: (i % 4) + 1 },
      { id: FIELD.tiktokLink, name: "TikTok Link", type: "url", value: i % 6 === 0 ? `https://www.tiktok.com/@plnt/video/${7000 + i}` : undefined },
      { id: FIELD.remarks, name: "Total Variant / Remarks", type: "text", value: i % 3 === 0 ? "Pakej A: 1 botol RM39\nPakej B: 2 botol RM69\n\nFree postage SM" : undefined },
      { id: FIELD.pixelOrderForm, name: "Pixel Order Form", type: "checkbox", value: i % 2 === 0 ? true : undefined },
      { id: FIELD.htmlOrderForm, name: "HTML Order Form", type: "checkbox", value: i % 3 === 0 ? "true" : undefined },
      { id: FIELD.launchDate, name: "Launch Date", type: "date", value: i % 5 === 0 ? String(createdMs) : undefined },
      { id: FIELD.unitPrice, name: "Unit Price", type: "currency", value: i % 4 === 0 ? 49.9 : undefined },
      { id: FIELD.contactEmail, name: "Contact Email", type: "email", value: i % 6 === 0 ? "team@plnt.test" : undefined },
      { id: FIELD.contactPhone, name: "Contact Phone", type: "phone", value: i % 7 === 0 ? "+60123456789" : undefined },
      { id: FIELD.campaignLabels, name: "Campaign Labels", type: "labels", value: i % 5 === 0 ? ["l0"] : undefined, type_config: { options: [{ id: "l0", label: "Hero Priority" }, { id: "l1", label: "Seasonal" }, { id: "l2", label: "Bundle" }] } },
      { id: FIELD.computedScore, name: "Computed Score", type: "formula", value: "92" },
      { id: FIELD.pw, name: "PW", type: "short_text", value: PW_SECRET },
      { id: FIELD.username, name: "Username", type: "short_text", value: USERNAME_SECRET }
    ];
    return {
      id: `86c${(100000 + i).toString(36)}`, custom_id: null, name, text_content: "private description " + PW_SECRET,
      description: "private", status: { status: status.status, color: status.color, type: status.type, orderindex: status.orderindex },
      date_created: String(createdMs), date_updated: String(createdMs + 1000), date_closed: null, archived: false,
      creator: user(UNKNOWN_ASSIGNEE), assignees, watchers: [], checklists: [], tags: [], parent: null, priority: null, start_date: null, tags: i % 8 === 0 ? [{ name: "launch" }] : [],
      custom_fields: fields, list: i % 9 === 0 ? { id: LIST_ID, name: "Products" } : { id: OTHER_LIST_ID, name: "Products archive" }, url: `https://app.clickup.com/t/86c${(100000 + i).toString(36)}`
    };
  }
  fieldsPayload() {
    const t = this.tasks[0];
    return { fields: t.custom_fields.map((f) => ({ id: f.id, name: f.name, type: f.type, type_config: f.type_config || {} })) };
  }
  touch(task, patch) { Object.assign(task, patch || {}); task.date_updated = String(Date.now()); return task; }
  setField(task, fieldKey, value) { const f = task.custom_fields.find((x) => x.id === FIELD[fieldKey]); f.value = value; return this.touch(task); }
  addTask(name, opts) {
    const t = this.makeTask(this.tasks.length + 5000, Date.now());
    t.name = name; Object.assign(t, opts || {}); t.date_updated = String(Date.now());
    this.tasks.push(t); return t;
  }
  archive(task) { this.tasks = this.tasks.filter((x) => x !== task); }
  writeCalls() { return this.calls.filter((c) => c.method !== "GET"); }
  async handle(request) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    this.calls.push({ method, path: url.pathname + url.search, at: Date.now() });
    if (request.headers.get("Authorization") !== TOKEN) return Response.json({ err: "Token invalid" }, { status: 401 });
    if (method !== "GET" && this.writeForbidden) return Response.json({ err: "Token is read-only" }, { status: 403 });
    const recent = this.calls.filter((c) => Date.now() - c.at < 60000).length;
    if (recent > this.rateLimitPerMinute) return new Response("rate", { status: 429, headers: { "Retry-After": "1" } });
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    if (this.failAll) return new Response("down", { status: 503 });
    const p = url.pathname.replace(/^\/api\/v2/, "");
    let m;
    if ((m = p.match(/^\/list\/(\d+)\/field$/))) return Response.json(this.fieldsPayload());
    if ((m = p.match(/^\/list\/(\d+)$/))) return Response.json({ id: LIST_ID, name: "Products", statuses: STATUSES });
    if (method === "GET" && (m = p.match(/^\/list\/(\d+)\/task$/))) {
      const page = Number(url.searchParams.get("page") || 0);
      if (this.failPages.has(page)) return new Response("boom", { status: 500 });
      let list = this.tasks.slice();
      // Real ClickUp behaviour: without include_timl only tasks whose home list is this list are returned (~1 in 9 here);
      // without include_closed, closed tasks are left out.
      if (url.searchParams.get("include_timl") !== "true") list = list.filter((t) => !t.list || t.list.id === LIST_ID);
      if (url.searchParams.get("include_closed") !== "true") list = list.filter((t) => t.status.type !== "closed");
      const born = url.searchParams.get("date_created_gt");
      if (born) list = list.filter((t) => Number(t.date_created) > Number(born));
      const gt = url.searchParams.get("date_updated_gt");
      if (gt) list = list.filter((t) => Number(t.date_updated) > Number(gt));
      const reverse = url.searchParams.get("reverse") === "true";
      list.sort((a, b) => (reverse ? 1 : -1) * (Number(a.date_created) - Number(b.date_created)));
      const slice = list.slice(page * this.pageSize, (page + 1) * this.pageSize);
      return Response.json({ tasks: JSON.parse(JSON.stringify(slice)), last_page: (page + 1) * this.pageSize >= list.length });
    }
    if (method === "GET" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)$/))) {
      const task = this.tasks.find((t) => t.id === m[1]);
      return task ? Response.json(JSON.parse(JSON.stringify(task))) : Response.json({ err: "not found" }, { status: 404 });
    }
    const findUser = (id) => {
      const want = String(id);
      for (const t of this.tasks) for (const a of t.assignees || []) if (String(a.id) === want) return JSON.parse(JSON.stringify(a));
      for (const t of this.tasks) for (const f of t.custom_fields || []) if (Array.isArray(f.value)) { const u = f.value.find((x) => x && typeof x === "object" && String(x.id) === want); if (u) return JSON.parse(JSON.stringify(u)); }
      return { id: want, username: "user" + want, name: "User " + want };
    };
    const statusOf = (val) => {
      if (!val) return null;
      const name = typeof val === "object" ? val.status || val.name : val;
      const hit = STATUSES.find((s) => String(s.status).toLowerCase() === String(name).toLowerCase());
      if (hit) return { status: hit.status, color: hit.color, type: hit.type, orderindex: hit.orderindex };
      return { status: String(name || "TO DO"), color: "#64748b", type: "custom", orderindex: 99 };
    };
    if (method === "POST" && (m = p.match(/^\/list\/(\d+)\/task$/))) {
      const body = await request.json().catch(() => ({}));
      const t = this.makeTask(this.tasks.length + 5000, Date.now());
      t.id = "w" + Date.now().toString(36) + (this.nextWriteId++);
      t.name = String(body.name || "Untitled task");
      t.description = typeof body.description === "string" ? body.description : "";
      t.text_content = t.description;
      t.status = statusOf(body.status) || statusOf("NEW") || statusOf(STATUSES[0]) || { status: "NEW", color: "#0d9488", type: "custom", orderindex: 0 };
      t.assignees = (Array.isArray(body.assignees) ? body.assignees : []).map(findUser);
      t.custom_fields = (t.custom_fields || []).map((f) => Object.assign({}, f, { value: undefined }));
      t.priority = body.priority || null;
      t.start_date = body.start_date ? String(body.start_date) : null; t.due_date = body.due_date ? String(body.due_date) : null; t.tags = Array.isArray(body.tags) ? body.tags.map((x) => ({ name: String(x) })) : [];
      t.list = { id: LIST_ID, name: "Products" };
      t.custom_item_id = body.custom_item_id === undefined ? 0 : body.custom_item_id;
      t.date_created = String(Date.now()); t.date_updated = String(Date.now());
      this.tasks.push(t);
      return Response.json(JSON.parse(JSON.stringify(t)));
    }
    if (method === "PUT" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)$/))) {
      const body = await request.json().catch(() => ({}));
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      ["name", "description", "priority"].forEach((k) => { if (body[k] !== undefined) task[k] = body[k]; }); ["start_date", "due_date"].forEach((k) => { if (body[k] !== undefined) task[k] = body[k] === null ? null : String(body[k]); });
      if (body.description !== undefined) task.text_content = body.description;
      if (body.status !== undefined) task.status = statusOf(body.status) || task.status;
      if (body.assignees && typeof body.assignees === "object") {
        let next = (task.assignees || []).slice();
        (body.assignees.rem || []).forEach((id) => { next = next.filter((a) => String(a.id) !== String(id)); });
        (body.assignees.add || []).forEach((id) => { if (!next.some((a) => String(a.id) === String(id))) next.push(findUser(id)); });
        task.assignees = next;
      }
      return Response.json(JSON.parse(JSON.stringify(this.touch(task))));
    }
    if (method === "POST" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/tag\/([^/]+)$/))) {
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      const tag = decodeURIComponent(m[2]);
      task.tags = Array.isArray(task.tags) ? task.tags : [];
      if (!task.tags.some((x) => String(x.name || x).toLowerCase() === tag.toLowerCase())) task.tags.push({ name: tag });
      return Response.json(JSON.parse(JSON.stringify(this.touch(task))));
    }
    if (method === "DELETE" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/tag\/([^/]+)$/))) {
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      const tag = decodeURIComponent(m[2]).toLowerCase();
      task.tags = (task.tags || []).filter((x) => String(x.name || x).toLowerCase() !== tag);
      return Response.json(JSON.parse(JSON.stringify(this.touch(task))));
    }
    if (method === "POST" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/field\/([A-Za-z0-9_-]+)$/))) {
      const body = await request.json().catch(() => ({}));
      if (this.failFieldWrites.has(m[2])) return Response.json({ err: "field write failed" }, { status: 500 });
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      const field = (task.custom_fields || []).find((f) => f.id === m[2]);
      if (!field) return Response.json({ err: "field not found" }, { status: 404 });
      if (field.type === "formula") return Response.json({ err: "computed field is read-only" }, { status: 400 });
      let value = body.value;
      if (field.type === "users") {
        // As the real API: People fields take { add: [userId], rem: [userId] }; a plain list is refused.
        if (!value || typeof value !== "object" || Array.isArray(value) || (!Array.isArray(value.add) && !Array.isArray(value.rem))) return Response.json({ err: "Value is not valid for a People field", ECODE: "FIELD_011" }, { status: 400 });
        const keep = (Array.isArray(field.value) ? field.value : []).filter((u) => !(value.rem || []).map(String).includes(String(u && u.id)));
        (value.add || []).forEach((id) => { if (!keep.some((u) => String(u.id) === String(id))) keep.push(findUser(id)); });
        value = keep;
      }
      field.value = value;
      this.touch(task);
      return Response.json({ field: { id: field.id, value: field.value } });
    }
    if (method === "GET" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/comment$/))) {
      if (this.commentsForbidden) return Response.json({ err: "Comment scope forbidden" }, { status: 403 });
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      return Response.json({ comments: (this.comments.get(m[1]) || []).slice() });
    }
    if (method === "POST" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/comment$/))) {
      if (this.commentsForbidden) return Response.json({ err: "Comment scope forbidden" }, { status: 403 });
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      const body = await request.json().catch(() => ({}));
      const text = String(body.comment_text || "").trim();
      if (!text) return Response.json({ err: "empty comment" }, { status: 400 });
      const cm = { id: "cm-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6), comment_text: text, user: { id: 1, username: "Amir Admin", initials: "AA" }, date: String(Date.now()) };
      const list = this.comments.get(m[1]) || [];
      list.unshift(cm);
      this.comments.set(m[1], list);
      return Response.json(cm);
    }
    if (method === "DELETE" && (m = p.match(/^\/task\/([A-Za-z0-9_-]+)\/field\/([A-Za-z0-9_-]+)$/))) {
      const task = this.tasks.find((x) => x.id === m[1]);
      if (!task) return Response.json({ err: "not found" }, { status: 404 });
      const field = (task.custom_fields || []).find((f) => f.id === m[2]);
      if (!field) return Response.json({ err: "field not found" }, { status: 404 });
      if (field.type === "formula") return Response.json({ err: "computed field is read-only" }, { status: 400 });
      field.value = undefined;
      this.touch(task);
      return Response.json({});
    }
    return Response.json({ err: "unknown" }, { status: 404 });
  }
}

/* ---------------- Access ---------------- */
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "harness-kid-1";
const jwk = Object.assign(publicKey.export({ format: "jwk" }), { kid: KID, alg: "RS256", use: "sig" });
function b64url(buf) { return Buffer.from(buf).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
export function signAccessJwt(email, opts) {
  opts = opts || {};
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid: opts.kid || KID, typ: "JWT" };
  const payload = { aud: [opts.aud || AUD], email, exp: now + (opts.expIn === undefined ? 3600 : opts.expIn), iat: now, nbf: now, iss: `https://${opts.iss || TEAM_HOST}`, sub: "sub-" + email, type: "app" };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = createSign("RSA-SHA256").update(data).sign(privateKey);
  return `${data}.${b64url(sig)}`;
}

/* ---------------- product websites + image CDN ---------------- */
const imageCache = new Map();
async function productImage(label, format) {
  const key = label + format;
  if (imageCache.has(key)) return imageCache.get(key);
  const hue = parseInt(createHash("md5").update(label).digest("hex").slice(0, 2), 16) * 1.4;
  let bytes;
  if (sharp) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,88%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},50%,70%)"/></linearGradient></defs><rect width="900" height="900" fill="url(#g)"/><rect x="300" y="190" width="300" height="520" rx="60" fill="hsl(${hue},45%,35%)"/><rect x="340" y="320" width="220" height="170" rx="18" fill="#fff" opacity=".92"/><text x="450" y="420" font-family="Arial" font-size="40" font-weight="700" text-anchor="middle" fill="hsl(${hue},45%,25%)">PLNT</text><text x="450" y="800" font-family="Arial" font-size="38" text-anchor="middle" fill="hsl(${hue},40%,20%)">${label.replace(/[<&>]/g, "").slice(0, 28)}</text></svg>`;
    bytes = await sharp(Buffer.from(svg)).toFormat(format === "png" ? "png" : "webp", { quality: 80 }).toBuffer();
  } else {
    bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000, 7)]);
  }
  imageCache.set(key, bytes);
  return bytes;
}
/* ---- Real-world shape of PLNT landing pages (observed on toothachespray / kerepekngaku / purehairtonic /
   kunyitgummies .kedaisini.com, Dec 2026): the server sends an empty Luxana application shell; the landing HTML is
   loaded by the browser from form.luxana.app/api/order-forms/slug/<host> (data.html_preset_content); builder images
   carry a URL-encoded data-lmnraw slot name, the hero slot is hero.png / hero.jpg, and popup slots come first. ---- */
const BIG_STYLE = "<style>" + ".tsm-x{color:#123;background:#fff;padding:4px}".repeat(700) + "</style>";
function builderImg(url, file) {
  const raw = encodeURIComponent(`<lmnimg file="${file}" ratio="1:1" alt="">`);
  return `<img data-lmnslot="img" data-lmnraw="${raw}" src="${url}" alt="" style="width:100%;display:block" loading="lazy" decoding="async">`;
}
export function builderImageUrl(host, n) {
  const slug = host.replace(/^www\./, "").split(".")[0];
  const hash = createHash("md5").update(host + n).digest("hex").slice(0, 16);
  return `https://cdn.luxana.app/builder/42cea876-form/6e5b64c8-page/${hash}-plnt-${slug}-${n}.webp`;
}
export function expectedHeroUrl(host) { return builderImageUrl(host, 8); }
export function presetHtml(host) {
  const kind = siteKind(host.replace(/^www\./, ""));
  const u = (n) => builderImageUrl(host, n);
  if (kind === "no-image") return `${BIG_STYLE}<section class="tsm-hero"><h1>Produk</h1><p>Gambar akan datang.</p></section><div id="order"></div>`;
  const popup = kind === "alert-first"
    ? `<div class="tsm-alert" style="display:none">${builderImg(u(15), "alert-set-combo.jpg")}${builderImg(u(14), "alert-set-jimat.jpg")}${builderImg(u(13), "alert-set-trial.jpg")}</div>`
    : `<div class="tsm-pop" role="status"><div class="tsm-pop-card">${builderImg(u(15), "pakej-jimat.png")}</div><div class="tsm-pop-card">${builderImg(u(14), "pakej-trial.png")}</div></div>`;
  // 2.6.2: two pictures at the top are not ambiguous any more (the first one is the hero). Pictures that only follow the order form are.
  if (kind === "ambiguous") return `${BIG_STYLE}${popup}<section class="tsm-top"><h1>Produk</h1></section><div id="order"></div><section class="tsm-a">${builderImg(u(1), "gambar-a.png")}</section><section class="tsm-b">${builderImg(u(2), "gambar-b.png")}</section>`;
  const heroFile = kind === "alert-first" ? "hero.jpg" : "hero.png";
  return `${BIG_STYLE}${popup}<div class="tsm-marquee">SPRAY SAKIT GIGI</div><section class="tsm-hero"><h1>Gigi Berdenyut?</h1><div class="tsm-hero-img">${builderImg(u(8), heroFile)}</div></section>` +
    `<section class="tsm-masalah">${builderImg(u(1), "masalah-1.png")}${builderImg(u(2), "masalah-2.png")}${builderImg(u(3), "masalah-3.png")}</section><section>${builderImg(u(4), "produk.png")}</section><div id="order"></div>`;
}
export function luxanaShellHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>Luxana</title><meta name="theme-color" content="#0f172a"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"><script type="module" crossorigin src="/assets/index-DevvwjiR.js"></script></head><body><div id="root"></div></body></html>`;
}
export function staticWordpressHtml(host) {
  const slug = host.split(".")[0];
  const up = `https://${host.replace(/^www\./, "")}/wp-content/uploads/2026/12`;
  return `<!doctype html><html><head><title>${slug}</title><meta property="og:image" content="${up}/${slug}-og.jpg"></head><body>` +
    `<header><img src="${up}/logo-plnt.png" class="custom-logo" width="160" height="60" alt="PLNT"></header>` +
    `<img src="https://www.facebook.com/tr?id=1&ev=PageView" width="1" height="1" alt="">` +
    `<div class="elementor-section" style="background-image:url('${up}/pattern-bg.jpg')"><picture><source type="image/webp" srcset="${up}/${slug}-poster-768.webp 768w, ${up}/${slug}-poster-1254.webp 1254w"><img class="wp-image-77 lazyload" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-lazy-src="${up}/${slug}-poster-1254.webp" data-lazy-srcset="${up}/${slug}-poster-768.webp 768w, ${up}/${slug}-poster-1254.webp 1254w" alt="${slug} banner utama" width="1254" height="1254"></picture></div>` +
    `<img src="${up}/testimoni-1.jpg" class="testimonial" width="400" alt="testimoni"><form id="order">Order</form></body></html>`;
}
/* What a visitor's browser shows inside a live preview (used by the browser tests to fulfil iframe loads). */
export function landingHtml(host) {
  const slug = host.split(".")[0];
  return `<!doctype html><html><head><title>${slug}</title></head><body>${presetHtml(host).replace(BIG_STYLE, "")}<form id="order">Order form</form></body></html>`;
}
const SITE_RE = /(kedaisini\.com|grabsini\.com|ordersini\.co|shopnow\.com\.my|vercel\.app)$/;
export class MockWeb {
  constructor() { this.calls = []; this.overrides = new Map(); this.formOverrides = new Map(); }   // host → (request) => Response | throws
  async handle(request) {
    const url = new URL(request.url);
    this.calls.push({ method: request.method, url: url.toString() });
    const host = url.hostname;
    const ov = this.overrides.get(host.replace(/^www\./, ""));
    if (ov && url.protocol === "https:") return ov(request);
    if (host === "form.luxana.app") {
      if (url.pathname === "/api/order-forms/resolve-domain") {
        const asked = url.searchParams.get("host") || "", moved = (this.movedPages && this.movedPages[asked]) || asked;
        return siteKind(asked.replace(/^www\./, "")) === "wordpress" ? Response.json({ success: false, message: "Domain not found" }, { status: 404 }) : Response.json({ success: true, data: { mode: "single", slug: moved } });
      }
      const m = url.pathname.match(/^\/api\/order-forms\/slug\/([^/]+)$/);
      if (!m) return Response.json({ success: false }, { status: 404 });
      const site = decodeURIComponent(m[1]).replace(/^www\./, "");
      const fOv = this.formOverrides && this.formOverrides.get(site);
      if (fOv) return fOv(request, site);
      const kind = siteKind(site);
      if (kind === "static-wp" || !SITE_RE.test(site)) return Response.json({ success: false, error: "Order form not found" }, { status: 404 });
      return Response.json({ success: true, data: { id: "42cea876-form", slug: site, status: "active", html_preset_content: presetHtml(site), currency: "MYR" } });
    }
    if (host === "cdn.luxana.app" || host === "db.luxana.my" || /\/wp-content\/uploads\//.test(url.pathname)) {
      const label = url.pathname.split("/").slice(-2).join(" ");
      const fmt = /\.png$/.test(url.pathname) ? "png" : "webp";
      const bytes = await productImage(label, fmt);
      return new Response(bytes, { status: 200, headers: { "Content-Type": fmt === "png" ? "image/png" : "image/webp" } });
    }
    const bare = host.replace(/^www\./, "");
    if (!SITE_RE.test(bare)) throw new TypeError("network refused: " + host);
    const kind = siteKind(bare);
    if (url.protocol === "http:") return new Response(null, { status: 301, headers: { Location: url.toString().replace(/^http:/, "https:") } });
    if (kind === "https-down") throw new TypeError("TLS handshake failed");
    if (kind === "redirect-bad") return new Response(null, { status: 301, headers: { Location: "https://evil-tracker.example.com/landing" } });
    if (kind === "redirect-www" && !host.startsWith("www.")) return new Response(null, { status: 301, headers: { Location: `https://www.${host}${url.pathname}` } });
    if (request.method === "HEAD") return new Response(null, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    return new Response(kind === "static-wp" ? staticWordpressHtml(host) : luxanaShellHtml(), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

/* ---------------- outbound fetch router ---------------- */
export function installFetch({ clickup, web }) {
  const counters = { clickup: 0, access: 0, web: 0, refused: 0 };
  const realFetch = globalThis.__realFetch || (globalThis.__realFetch = globalThis.fetch);
  globalThis.fetch = async function (input, init) {
    if (typeof input === "string" && input.startsWith("http://127.0.0.1")) return realFetch(input, init);
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
    const host = new URL(request.url).hostname;
    if (host === "api.clickup.com") { counters.clickup += 1; return clickup.handle(request); }
    if (host === TEAM_HOST) { counters.access += 1; return Response.json({ keys: [jwk], public_cert: {}, public_certs: [] }); }
    try { const res = await web.handle(request); counters.web += 1; return res; }
    catch (err) { counters.refused += 1; throw err; }
  };
  return counters;
}

export function employeeRoles() {
  return JSON.stringify({
    "admin@plnt.test": { role: "admin", name: "Amir Admin" },
    "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" },
    "qi@plnt.test": { role: "marketer", name: "Qi Saidi", marketerKey: "qisaidi" },
    "zul@plnt.test": { role: "marketer", name: "Zul Alif", marketerKey: "zulalif" },
    "akhmal@plnt.test": { role: "marketer", name: "Akhmal", marketerKey: "akhmal" },
    "aina@plnt.test": { role: "website_team", name: "Aina", teamMemberKey: "77000001" }
  });
}
