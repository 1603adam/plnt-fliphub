/* PLNT FlipHub 2.5.0 — controlled ClickUp create/edit workspace and schema-aware field helpers.
   The server enforces the write gate, Cloudflare Access JWT + role + ownership rules, field allowlist,
   origin checks, and ClickUp List membership. Credentials/sensitive fields are never exposed or written. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  function t(k, v) { return FH.i18n ? FH.i18n.t(k, v) : k; }
  function esc(v) { return U.escapeHtml(v); }
  function norm(s) { return String(s === null || s === undefined ? "" : s).replace(/\s+/g, " ").trim().toLowerCase(); }
  function statusName(s) { return String(s || "").trim().toUpperCase(); }

  function canEdit(user) {
    if (!user) return false;
    if (typeof user.canWrite === "boolean") return user.canWrite;
    var health = FH.data && FH.data.getState ? FH.data.getState().health : null;
    return Boolean(user.role === "admin" && health && health.configured && health.configured.clickupWrite);
  }
  function canEditTask(user, task) {
    if (!user || !task) return false;
    if (task.can_edit_task === false) return false;
    return canEdit(user);
  }
  function canCreate(user) {
    if (!user) return false;
    if (typeof user.canCreateTask === "boolean") return user.canCreateTask;
    return canEdit(user) && user.role === "admin";
  }

  function optionValue(options, current) {
    var want = norm(current);
    if (!want) return "";
    for (var i = 0; i < (options || []).length; i += 1) {
      if (norm(options[i].name) === want || String(options[i].id) === String(current)) return String(options[i].id);
    }
    return "";
  }
  function fieldOptionsHtml(options, current, emptyLabel) {
    var sel = optionValue(options, current);
    return '<option value="">' + esc(emptyLabel || "—") + "</option>" + (options || []).map(function (o) {
      return '<option value="' + esc(o.id) + '"' + (String(o.id) === sel ? " selected" : "") + ">" + esc(o.name) + "</option>";
    }).join("");
  }
  function briefText(v) {
    if (!v) return "";
    if (typeof v === "string") return v;
    return v.url || v.text || "";
  }
  function dateInput(v) {
    if (!v) return "";
    var ms = typeof v === "number" ? v : Date.parse(v);
    if (!ms || !isFinite(ms)) return "";
    var d = new Date(ms);
    var mm = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + mm + "-" + dd;
  }
  function dateMs(v) {
    if (!v) return null;
    var m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 4, 0, 0);
  }

  function renderCustomControl(key, def, task) {
    var id = "ed-cf-" + key;
    var type = String((def && def.type) || "short_text").toLowerCase();
    var rawVal = task ? (key === "my_link" ? (task.markets && task.markets.MY && task.markets.MY.url) : key === "sg_link" ? (task.markets && task.markets.SG && task.markets.SG.url) : key === "content_brief" ? briefText(task.content_brief) : task[key]) : "";
    if (type === "checkbox") {
      return '<label class="ed-check"><input type="checkbox" id="' + id + '" data-ed-key="' + esc(key) + '"' + (rawVal === true ? " checked" : "") + '><span>' + esc(def.name) + "</span></label>";
    }
    if (type === "drop_down" || type === "select") {
      return '<label class="ed-field"><span class="ed-label">' + esc(def.name) + '</span><select class="select" id="' + id + '" data-ed-key="' + esc(key) + '">' + fieldOptionsHtml(def.options, rawVal, "—") + "</select></label>";
    }
    if (type === "labels") {
      var curList = Array.isArray(rawVal) ? rawVal.map(norm) : (rawVal ? String(rawVal).split(",").map(norm) : []);
      var pills = (def.options || []).map(function (o) {
        var on = curList.indexOf(norm(o.name)) >= 0 || curList.indexOf(norm(o.id)) >= 0;
        return '<label class="ed-check"><input type="checkbox" data-ed-label="' + esc(key) + '" value="' + esc(o.id) + '"' + (on ? " checked" : "") + '><span>' + esc(o.name) + "</span></label>";
      }).join("");
      return '<div class="ed-field ed-span2"><span class="ed-label">' + esc(def.name) + '</span><div class="ed-checks">' + (pills || '<span class="t-meta">—</span>') + "</div></div>";
    }
    if (type === "date") {
      return '<label class="ed-field"><span class="ed-label">' + esc(def.name) + '</span><input class="input" type="date" id="' + id + '" data-ed-key="' + esc(key) + '" value="' + esc(dateInput(rawVal)) + '"></label>';
    }
    if (type === "currency" || type === "number") {
      return '<label class="ed-field"><span class="ed-label">' + esc(def.name) + '</span><input class="input" type="number" step="' + (type === "currency" ? "0.01" : "any") + '" id="' + id + '" data-ed-key="' + esc(key) + '" value="' + esc(rawVal === 0 || rawVal ? String(rawVal) : "") + '"></label>';
    }
    if (type === "users") {
      return "";
    }
    if (type === "long_text" || type === "textarea" || key === "product_cost" || key === "remarks" || key === "content_brief") {
      return '<div class="ed-field ed-span2"><span class="ed-label">' + esc(def.name) + '</span><textarea class="textarea" id="' + id + '" data-ed-key="' + esc(key) + '" rows="3" maxlength="' + (key === "remarks" ? 4000 : key === "content_brief" ? 1500 : 2000) + '">' + esc(rawVal === 0 || rawVal ? String(rawVal) : "") + "</textarea></div>";
    }
    var inputType = type === "email" ? "email" : type === "phone" ? "tel" : (type === "url" || /_link$/.test(key)) ? "url" : "text";
    return '<label class="ed-field"><span class="ed-label">' + esc(def.name) + '</span><input class="input" type="' + inputType + '" id="' + id + '" data-ed-key="' + esc(key) + '" value="' + esc(rawVal === 0 || rawVal ? String(rawVal) : "") + '"></label>';
  }

  function readCustomControl(root, key, def) {
    var type = String((def && def.type) || "short_text").toLowerCase();
    if (type === "labels") {
      var vals = [];
      root.querySelectorAll('[data-ed-label="' + key + '"]:checked').forEach(function (el) { vals.push(String(el.value)); });
      return vals;
    }
    var el = root.querySelector("#ed-cf-" + key);
    if (!el) return undefined;
    if (type === "checkbox") return Boolean(el.checked);
    if (type === "number" || type === "currency") return el.value === "" ? null : Number(el.value);
    return String(el.value || "");
  }

  function formData(root, options) {
    function val(id) { var el = root.querySelector("#" + id); return el ? String(el.value || "") : ""; }
    function checked(id) { var el = root.querySelector("#" + id); return Boolean(el && el.checked); }
    var marketers = [];
    root.querySelectorAll("[data-ed-marketer]:checked").forEach(function (el) { marketers.push(String(el.value)); });
    var tagsRaw = val("ed-tags");
    var tags = tagsRaw ? tagsRaw.split(",").map(function (x) { return x.trim(); }).filter(Boolean) : [];
    var d = {
      name: val("ed-name"), description: val("ed-description"), status: val("ed-status"), priority: val("ed-priority"),
      start_date: val("ed-start"), due_date: val("ed-due"), tags: tags, marketerIds: marketers, website_assignee: val("ed-webuser"),
      niche: val("ed-niche"), state_status: val("ed-state"), sku: val("ed-sku"),
      my_link: val("ed-my"), sg_link: val("ed-sg"), product_cost: val("ed-cost"), content_brief: val("ed-brief"),
      total_variants: val("ed-variants"), remarks: val("ed-remarks"), tiktok_link: val("ed-tiktok"), shopee_link: val("ed-shopee"),
      html_order_form: checked("ed-html"), pixel_order_form: checked("ed-pixel"), request_sample: checked("ed-sample")
    };
    var fields = (options && options.fields) || {};
    Object.keys(fields).forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(d, k)) return;
      var v = readCustomControl(root, k, fields[k]);
      if (v !== undefined) d[k] = v;
    });
    return d;
  }
  function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function buildChanges(initial, current, isEdit, options, onlyKeys) {
    var changes = {};
    var fields = (options && options.fields) || {};
    var allowed = (!isEdit && options && options.createFields && options.createFields.length) ? options.createFields : ((options && options.writableFields) || null);
    var keys = onlyKeys && onlyKeys.length ? onlyKeys : Object.keys(current);
    keys.forEach(function (k) {
      if (allowed && allowed.indexOf(k) < 0) return;
      if (k !== "name" && k !== "description" && k !== "status" && k !== "priority" && k !== "start_date" && k !== "due_date" && k !== "marketerIds" && k !== "tags" && !fields[k]) return;
      if (k === "html_order_form" || k === "pixel_order_form" || k === "request_sample" || (fields[k] && fields[k].type === "checkbox")) {
        if (!isEdit && !current[k]) return;
        if (isEdit && current[k] === initial[k]) return;
        changes[k] = Boolean(current[k]); return;
      }
      if (k === "marketerIds" || k === "tags" || (fields[k] && fields[k].type === "labels")) {
        if (!isEdit && !(current[k] && current[k].length)) return;
        if (isEdit && sameJson(current[k], initial[k])) return;
        changes[k] = current[k]; return;
      }
      if (k === "priority") {
        var pv = current[k] === "" ? null : Number(current[k]);
        var piv = initial[k] === "" ? null : Number(initial[k]);
        if (!isEdit && pv === null) return;
        if (isEdit && pv === piv) return;
        changes[k] = pv; return;
      }
      if (k === "start_date" || k === "due_date" || (fields[k] && fields[k].type === "date")) {
        var dv = dateMs(current[k]), div = dateMs(initial[k]);
        if (!isEdit && !dv) return;
        if (isEdit && dv === div) return;
        changes[k] = dv; return;
      }
      if (k === "total_variants" || (fields[k] && (fields[k].type === "number" || fields[k].type === "currency"))) {
        var nv = current[k] === "" || current[k] === null ? null : Number(current[k]);
        var ov = initial[k] === "" || initial[k] === null ? null : Number(initial[k]);
        if (!isEdit && (nv === null || nv === undefined || isNaN(nv))) return;
        if (isEdit && nv === ov) return;
        changes[k] = nv; return;
      }
      if (!isEdit && !current[k]) return;
      if (isEdit && current[k] === initial[k]) return;
      changes[k] = current[k];
    });
    return changes;
  }

  /* 2.6.1: an unconfirmed creation is remembered in this tab (it survives a reload), with its request ID, so that it can be
     checked or repeated as the SAME request. The server refuses to create a second task for it in any case. */
  var PENDING_KEY = "fliphub.pendingCreate";
  function readPending() { try { var p = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) || "null"); return p && p.requestId && Date.now() - p.at < 7 * 86400000 ? p : null; } catch (e) { return null; } }
  function savePending(p) { try { if (p) window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(p)); else window.sessionStorage.removeItem(PENDING_KEY); } catch (e) {} }

  function openForm(taskIn, opts) {
    opts = opts || {};
    var isEdit = Boolean(taskIn && taskIn.id);
    var user = FH.data.getState().user || {};
    if (isEdit ? !canEdit(user) : !canCreate(user)) { U.toast(user.createReason || t("writecfg.disabledToast"), "warn"); return; }
    var task = taskIn || null;
    var loadDetail = isEdit ? FH.data.getTaskDetail(task.id, true) : Promise.resolve(null);
    loadDetail.then(function (detail) {
      if (isEdit && detail) task = detail;
      return FH.data.taskOptions();
    }).then(function (options) {
      if (!options) { U.toast(t("writecfg.disabledToast"), "warn"); return; }
      if (isEdit && options.canWrite === false) { U.toast(options.reason || t("writecfg.disabledToast"), "warn"); return; }
      if (!isEdit && options.canCreate === false) { U.toast(options.createReason || options.reason || "Task creation is not permitted for your role.", "warn"); return; }
      renderForm(task, options);
    }).catch(function (err) {
      U.toast(err && err.code === "WRITE_DISABLED" ? err.message : U.errText(err), "error");
    });
  }

  function renderForm(task, options) {
    var isEdit = Boolean(task && task.id);
    var fields = options.fields || {};
    var statuses = options.statuses || [];
    var marketers = options.marketers || [];
    var webUsers = (options.websiteUsers || []).slice();
    (task && task.website_assignees || []).forEach(function (u) { if (u && u.id && !webUsers.some(function (x) { return String(x.id) === String(u.id); })) webUsers.unshift({ id: u.id, name: u.name || u.username || String(u.id) }); });
    var currentStatus = task ? task.status : (statuses.filter(function (s) { return statusName(s.status) === "NEW"; })[0] || statuses[0] || { status: "" }).status;
    var statusOpts = statuses.map(function (s) { return '<option value="' + esc(s.status) + '"' + (statusName(s.status) === statusName(currentStatus) ? " selected" : "") + ">" + esc(s.status) + "</option>"; }).join("");
    if (currentStatus && !statuses.some(function (s) { return statusName(s.status) === statusName(currentStatus); })) statusOpts = '<option value="' + esc(currentStatus) + '" selected>' + esc(currentStatus) + "</option>" + statusOpts;
    var activeFields = (!isEdit && options.createFields && options.createFields.length) ? options.createFields : (options.writableFields || []);
    var selfMarketerMode = Boolean(!isEdit && options.createOnly && options.marketerSelf);
    var selectedMarketers = (task && task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; });
    var webCurrent = task && task.website_assignees && task.website_assignees[0] ? task.website_assignees[0].id : "";
    var marketerHtml = selfMarketerMode
      ? marketers.map(function (m) { return '<span class="chip" data-ed-self-marketer="' + esc(m.key) + '">' + esc(m.name) + " (auto-assigned)</span>"; }).join("")
      : marketers.map(function (m) {
          var on = selectedMarketers.indexOf(m.key) >= 0;
          return '<label class="ed-check"><input type="checkbox" data-ed-marketer value="' + esc((m.ids || []).join(",")) + '"' + (on ? " checked" : "") + '><span>' + esc(m.name) + "</span></label>";
        }).join("");
    var webOpts = '<option value="">—</option>' + webUsers.map(function (u) { return '<option value="' + esc(u.id) + '"' + (String(u.id) === String(webCurrent) ? " selected" : "") + ">" + esc(u.name) + "</option>"; }).join("");
    var tagsVal = task && Array.isArray(task.tags) ? task.tags.join(", ") : "";
    var extraCustom = Object.keys(fields).filter(function (k) {
      return ["niche", "state_status", "product_cost", "content_brief", "total_variants", "remarks", "tiktok_link", "shopee_link", "html_order_form", "pixel_order_form", "request_sample", "my_link", "sg_link", "sku", "website_assignee"].indexOf(k) < 0;
    }).map(function (k) { return renderCustomControl(k, fields[k], task); }).join("");
    var readOnlyHtml = (options.readOnlyFields || []).length ? '<div class="ed-readonly-note"><span class="ed-label">' + esc(t("writecfg.readOnlyFields")) + "</span>" + options.readOnlyFields.map(function (rf) { return '<span class="chip">' + esc(rf.name) + " (" + esc(rf.type) + " · read-only)</span>"; }).join(" ") + "</div>" : "";

    var html = '<form class="ed-form" id="ed-form" autocomplete="off">' +
      '<div class="note note-info">' + U.icon("branch", "icon-sm") + '<span>' + esc(isEdit ? t("ed.editNote") : t("ed.createNote")) + '</span></div>' +
      '<div id="ed-msg" class="ed-msg" hidden></div>' +
      '<div class="ed-grid">' +
        '<label class="ed-field ed-span2"><span class="ed-label">' + esc(t("field.product")) + ' *</span><input class="input" id="ed-name" required maxlength="240" value="' + esc(task ? task.name : "") + '"></label>' +
        (activeFields.indexOf("status") >= 0 ? '<label class="ed-field"><span class="ed-label">' + esc(t("col.status")) + '</span><select class="select" id="ed-status">' + statusOpts + "</select></label>" : "") +
        (fields.state_status ? '<label class="ed-field"><span class="ed-label">' + esc(fields.state_status.name) + '</span><select class="select" id="ed-state">' + fieldOptionsHtml(fields.state_status.options, task ? task.state_status : "", "—") + "</select></label>" : "") +
        (fields.niche ? '<label class="ed-field"><span class="ed-label">' + esc(fields.niche.name) + '</span><select class="select" id="ed-niche">' + fieldOptionsHtml(fields.niche.options, task ? task.niche : "", "—") + "</select></label>" : "") +
        (fields.sku ? '<label class="ed-field"><span class="ed-label">SKU</span><input class="input" id="ed-sku" maxlength="120" value="' + esc(task ? (task.sku || "") : "") + '"></label>' : "") +
        (marketerHtml && (!activeFields.length || activeFields.indexOf("marketerIds") >= 0) ? '<div class="ed-field ed-span2"><span class="ed-label">' + esc(t("ed.marketers")) + '</span><div class="ed-checks">' + marketerHtml + "</div></div>" : "") +
        (fields.website_assignee ? '<label class="ed-field"><span class="ed-label">' + esc(t("col.websiteAssignee")) + '</span><select class="select" id="ed-webuser">' + webOpts + "</select></label>" : "") +
        (activeFields.indexOf("priority") >= 0 ? '<label class="ed-field"><span class="ed-label">' + esc(t("ed.priority")) + '</span><select class="select" id="ed-priority"><option value="">—</option><option value="1"' + (task && String(task.priority) === "1" ? " selected" : "") + '>Urgent</option><option value="2"' + (task && String(task.priority) === "2" ? " selected" : "") + '>High</option><option value="3"' + (task && String(task.priority) === "3" ? " selected" : "") + '>Normal</option><option value="4"' + (task && String(task.priority) === "4" ? " selected" : "") + '>Low</option></select></label>' : "") +
        (activeFields.indexOf("start_date") >= 0 ? '<label class="ed-field"><span class="ed-label">' + esc(t("ed.startDate")) + '</span><input class="input" type="date" id="ed-start" value="' + esc(task ? dateInput(task.start_date) : "") + '"></label>' : "") +
        (activeFields.indexOf("due_date") >= 0 ? '<label class="ed-field"><span class="ed-label">' + esc(t("ed.dueDate")) + '</span><input class="input" type="date" id="ed-due" value="' + esc(task ? dateInput(task.due_date) : "") + '"></label>' : "") +
        (activeFields.indexOf("tags") >= 0 ? '<label class="ed-field ed-span2"><span class="ed-label">' + esc(t("ed.tags")) + '</span><input class="input" id="ed-tags" placeholder="launch, priority-my" value="' + esc(tagsVal) + '"></label>' : "") +
        (fields.my_link ? '<label class="ed-field"><span class="ed-label">' + esc(fields.my_link.name) + '</span><input class="input" type="url" id="ed-my" inputmode="url" placeholder="https://…" value="' + esc(task && task.markets && task.markets.MY ? (task.markets.MY.url || "") : "") + '"></label>' : "") +
        (fields.sg_link ? '<label class="ed-field"><span class="ed-label">' + esc(fields.sg_link.name) + '</span><input class="input" type="url" id="ed-sg" inputmode="url" placeholder="https://…" value="' + esc(task && task.markets && task.markets.SG ? (task.markets.SG.url || "") : "") + '"></label>' : "") +
        (fields.total_variants ? '<label class="ed-field"><span class="ed-label">' + esc(fields.total_variants.name) + '</span><input class="input" type="number" step="1" min="0" id="ed-variants" value="' + esc(task && task.total_variants !== undefined && task.total_variants !== null ? String(task.total_variants) : "") + '"></label>' : "") +
        (activeFields.indexOf("description") >= 0 ? '<div class="ed-field ed-span2"><span class="ed-label">' + esc(t("field.productDescription")) + '</span><textarea class="textarea" id="ed-description" rows="3" maxlength="8000">' + esc(task ? (task.description || "") : "") + "</textarea></div>" : "") +
        (fields.content_brief ? '<div class="ed-field ed-span2"><span class="ed-label">' + esc(fields.content_brief.name) + '</span><textarea class="textarea" id="ed-brief" rows="2" maxlength="1500">' + esc(briefText(task ? task.content_brief : "")) + "</textarea></div>" : "") +
        (fields.product_cost ? '<div class="ed-field ed-span2"><span class="ed-label">' + esc(fields.product_cost.name) + '</span><textarea class="textarea" id="ed-cost" rows="2" maxlength="2000">' + esc(task && task.product_cost !== undefined && task.product_cost !== null ? String(task.product_cost) : "") + "</textarea></div>" : "") +
        (fields.remarks ? '<div class="ed-field ed-span2"><span class="ed-label">' + esc(fields.remarks.name) + '</span><textarea class="textarea" id="ed-remarks" rows="3" maxlength="4000">' + esc(task && task.remarks !== undefined && task.remarks !== null ? String(task.remarks) : "") + "</textarea></div>" : "") +
        (fields.tiktok_link ? '<label class="ed-field"><span class="ed-label">' + esc(fields.tiktok_link.name) + '</span><input class="input" type="url" id="ed-tiktok" placeholder="https://www.tiktok.com/…" value="' + esc(task ? (task.tiktok_link || "") : "") + '"></label>' : "") +
        (fields.shopee_link ? '<label class="ed-field"><span class="ed-label">' + esc(fields.shopee_link.name) + '</span><input class="input" type="url" id="ed-shopee" placeholder="https://shopee…" value="' + esc(task ? (task.shopee_link || "") : "") + '"></label>' : "") +
        extraCustom +
      "</div>" +
      '<div class="ed-checks ed-flags">' +
        (fields.html_order_form ? '<label class="ed-check"><input type="checkbox" id="ed-html"' + (task && task.html_order_form === true ? " checked" : "") + '><span>' + esc(fields.html_order_form.name) + "</span></label>" : "") +
        (fields.pixel_order_form ? '<label class="ed-check"><input type="checkbox" id="ed-pixel"' + (task && task.pixel_order_form === true ? " checked" : "") + '><span>' + esc(fields.pixel_order_form.name) + "</span></label>" : "") +
        (fields.request_sample ? '<label class="ed-check"><input type="checkbox" id="ed-sample"' + (task && task.request_sample === true ? " checked" : "") + '><span>' + esc(fields.request_sample.name) + "</span></label>" : "") +
      "</div>" + readOnlyHtml +
      '<p class="t-meta ed-note">' + U.icon("shield", "icon-xs") + " " + esc(t("ed.securityNote")) + "</p>" +
    "</form>";

    var backdrop = U.openModal({ title: isEdit ? t("tasks.editTask") + " — " + task.name : t("tasks.newTask"), wide: true, bodyHtml: html, footerHtml: '<button type="button" class="btn btn-secondary" data-modal-close>' + esc(t("common.cancel")) + '</button><button type="button" class="btn btn-primary" id="ed-save">' + U.icon("check", "icon-sm") + "<span>" + esc(isEdit ? t("ed.saveChanges") : t("ed.createBtn")) + "</span></button>" });
    var body = backdrop.querySelector("#fh-modal-body");
    var saveBtn = backdrop.querySelector("#ed-save");
    var msg = backdrop.querySelector("#ed-msg");
    var initial = formData(body, options);
    var retryKeys = null;
    var dirty = false;
    function showMsg(text, kind) { if (!msg) return; msg.hidden = false; msg.className = "ed-msg is-" + (kind || "info"); msg.textContent = text; }
    function hideMsg() { if (msg) { msg.hidden = true; msg.textContent = ""; } }
    var beforeUnload = function (e) { if (!backdrop.isConnected) { window.removeEventListener("beforeunload", beforeUnload); return; } if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    var guardClick = function (e) {
      if (!backdrop.isConnected) { backdrop.removeEventListener("click", guardClick, true); return; }
      if (!dirty) return;
      if (e.target === backdrop || e.target.closest("[data-modal-close]")) {
        if (!window.confirm(t("ed.discardConfirm"))) { e.preventDefault(); e.stopImmediatePropagation(); }
      }
    };
    var guardKey = function (e) {
      if (!backdrop.isConnected) { document.removeEventListener("keydown", guardKey, true); return; }
      if (dirty && e.key === "Escape") { if (!window.confirm(t("ed.discardConfirm"))) { e.preventDefault(); e.stopImmediatePropagation(); } }
    };
    backdrop.addEventListener("click", guardClick, true);
    document.addEventListener("keydown", guardKey, true);
    function finish() {
      dirty = false; U.closeModal();
      backdrop.removeEventListener("click", guardClick, true);
      document.removeEventListener("keydown", guardKey, true);
      window.removeEventListener("beforeunload", beforeUnload);
    }
    function onChange() { dirty = !sameJson(formData(body, options), initial); }
    body.addEventListener("input", onChange);
    body.addEventListener("change", onChange);
    /* 2.6.0: one request ID per form. A retry after a timeout repeats the SAME creation, so the server can recognise it;
       a new ID per click could create the task twice. */
    var createId = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : "req-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    function opened(res) {
      finish(); savePending(null);
      var partial = res.partial && (res.failed || []).length;
      U.toast(partial ? t("ed.createdPartial", { fields: res.failed.map(function (f) { return f.field; }).join(", ") }) : t("ed.createdToast"), partial ? "warn" : "ok");
      document.dispatchEvent(new CustomEvent("fh:task-written", { detail: { taskId: res.taskId, created: true, task: res.task } }));
      if (res.task && FH.data.updateTaskDetailCache) FH.data.updateTaskDetailCache(res.task);
      /* 2.6.3: the new task opens in the task workspace above the list, and its fields are edited in place from there. */
      if (FH.taskModal && res.taskId) FH.taskModal.open(res.taskId, "", { created: true });
      else if (FH.shell) FH.shell.navigate(U.buildUrl("task-details.html", { id: res.taskId }), { force: true });
      setTimeout(function () { FH.data.loadSnapshot(true).catch(function () {}); if (FH.data.checkVersion) FH.data.checkVersion(); }, 900);
    }
    /* Recovery panel for an attempt whose outcome is unknown: check ClickUp, link the task, or confirm it was not created. */
    function showRecovery(pending, text) {
      var box = body.querySelector("#ed-recovery");
      if (!box) { box = document.createElement("div"); box.id = "ed-recovery"; box.className = "note note-warn ed-recovery"; body.insertBefore(box, body.firstChild); }
      box.innerHTML = '<div><strong>' + esc(t("ed.rec.title", { name: pending.name || "" })) + "</strong><p>" + esc(text || t("ed.rec.copy")) + '</p></div><div class="row-xs row-wrap"><button type="button" class="btn btn-sm btn-primary" data-rec="check">' + esc(t("ed.rec.check")) + '</button><input class="input input-sm" data-rec-id placeholder="' + esc(t("ed.rec.taskId")) + '" aria-label="' + esc(t("ed.rec.taskId")) + '"><button type="button" class="btn btn-sm btn-secondary" data-rec="link">' + esc(t("ed.rec.link")) + '</button><button type="button" class="btn btn-sm btn-ghost" data-rec="not_created">' + esc(t("ed.rec.notCreated")) + "</button></div>";
      box.scrollIntoView({ block: "nearest" });
      box.onclick = function (e) {
        var b = e.target.closest("[data-rec]");
        if (!b) return;
        var action = b.getAttribute("data-rec"), id = (box.querySelector("[data-rec-id]").value || "").trim();
        if (action === "link" && !id) { box.querySelector("[data-rec-id]").focus(); return; }
        if (action === "not_created" && !window.confirm(t("ed.rec.confirm"))) return;
        box.querySelectorAll("button").forEach(function (x) { x.disabled = true; });
        FH.data.resolveCreate({ requestId: pending.requestId, action: action, taskId: id || undefined }).then(function (res) {
          if (res.taskId) { opened(res); return; }
          savePending(null); createId = pending.requestId; box.remove(); showMsg(t("ed.rec.cleared"), "ok");
        }).catch(function (err) {
          box.querySelectorAll("button").forEach(function (x) { x.disabled = false; });
          showRecovery(pending, err && err.code === "CREATE_UNCERTAIN" ? t("ed.rec.notFound") : (err && err.message) || U.errText(err));
        });
      };
    }
    if (!isEdit && readPending()) showRecovery(readPending());
    saveBtn.addEventListener("click", function () {
      hideMsg();
      var current = formData(body, options);
      var changes = buildChanges(initial, current, isEdit, options, retryKeys);
      if (!isEdit && !String(changes.name || "").trim()) { showMsg("Product name is required.", "error"); var nameEl = body.querySelector("#ed-name"); if (nameEl) nameEl.focus(); return; }
      if (isEdit && !Object.keys(changes).length) { showMsg(t("ed.noChanges"), "info"); return; }
      var initialStatus = isEdit ? statusName(task.status) : "";
      var newStatus = statusName(changes.status !== undefined ? changes.status : initialStatus);
      var touchesPublic = Boolean((changes.status !== undefined || changes.my_link !== undefined || changes.sg_link !== undefined) && (initialStatus === "RUNNING" || newStatus === "RUNNING"));
      if (touchesPublic && !window.confirm(t("ed.publicConfirm"))) return;
      var payload = { changes: changes };
      if (isEdit) { payload.taskId = task.id; payload.baseUpdatedAt = task.date_updated; payload.baseValues = initial; }
      else {
        var earlier = readPending();                                    // the same content after a reload is the same request
        payload.requestId = earlier && JSON.stringify(earlier.changes) === JSON.stringify(changes) ? earlier.requestId : createId;
        savePending({ requestId: payload.requestId, changes: changes, name: String(changes.name || "").trim(), at: Date.now() });
      }
      if (isEdit) payload.tzOffset = -new Date().getTimezoneOffset();
      if (touchesPublic) payload.confirmPublic = true;
      saveBtn.disabled = true; saveBtn.classList.add("is-busy");
      var call = isEdit ? FH.data.updateTask(payload) : FH.data.createTask(payload);
      call.then(function (res) {
        saveBtn.disabled = false; saveBtn.classList.remove("is-busy");
        // The task exists. Unsaved fields are completed on the real record, never by creating another one.
        if (!isEdit && res && res.taskId) { opened(res); return; }
        if (res && res.partial) {
          (res.saved || []).forEach(function (k) { initial[k] = current[k]; });
          retryKeys = (res.failed || []).map(function (f) { return f.field; });
          dirty = retryKeys.length > 0;
          var failedText = (res.failed || []).map(function (f) { return f.field + (f.error ? " (" + f.error + ")" : ""); }).join(", ");
          showMsg(t("ed.partialMsg", { fields: failedText || "verification" }), "warn");
          saveBtn.querySelector("span").textContent = t("ed.retryFailedOnly");
          U.toast(t("ed.partialMsg", { fields: failedText || "verification" }), "warn");
          return;
        }
        finish();
        U.toast(t("ed.savedToast"), "ok");
        document.dispatchEvent(new CustomEvent("fh:task-written", { detail: { taskId: task && task.id, created: false, task: res && res.task } }));
        setTimeout(function () { FH.data.loadSnapshot(true).catch(function () {}); if (FH.data.checkVersion) FH.data.checkVersion(); }, 900);
      }).catch(function (err) {
        saveBtn.disabled = false; saveBtn.classList.remove("is-busy");
        var pending = !isEdit && readPending();
        if (pending && (err.code === "CREATE_UNCERTAIN" || err.code === "CREATE_IN_PROGRESS")) {
          var other = err.body && err.body.requestId;
          showRecovery(other && other !== pending.requestId ? { requestId: other, name: err.body.name || pending.name } : pending, err.code === "CREATE_IN_PROGRESS" ? err.message : null);
          return;
        }
        if (pending && (err.code === "TIMEOUT" || err.code === "NETWORK" || err.status >= 500)) { showRecovery(pending, t("ed.rec.noAnswer")); return; }
        if (pending) savePending(null);                                     // refused before ClickUp was asked
        if (err && err.code === "CONFIRM_REQUIRED") { showMsg(t("ed.publicConfirm"), "warn"); return; }
        if (err && err.code === "CONFLICT") { showMsg(t("ed.conflictMsg"), "warn"); return; }
        var message = err && err.message ? err.message : U.errText(err);
        showMsg(message || t("ed.saveFailed"), "error");
        U.toast(message || t("ed.saveFailed"), "error");
      });
    });
    var first = body.querySelector("#ed-name"); if (first) first.focus();
  }

  FH.editor = {
    canEdit: canEdit,
    canEditTask: canEditTask,
    canCreate: canCreate,
    dateInput: dateInput,
    dateMs: dateMs,
    optionValue: optionValue,
    openCreate: function () { openForm(null, {}); },
    openEdit: function (task) { if (!task || !task.id) return; openForm(task, {}); }
  };
})(window);
