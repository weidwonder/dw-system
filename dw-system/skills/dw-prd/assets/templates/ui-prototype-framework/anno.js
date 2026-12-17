
  (function () {
    "use strict";

    var VOID = /^(input|img|br|hr|select|textarea|area|base|col|embed|link|meta|param|source|track|wbr)$/i;
    var SLOT = document.getElementById("anno-data");
    var CANVAS = document.querySelector("[data-anno-canvas]") || document.querySelector(".devices") || document.body;
    var PAGE = location.pathname;
    // 接口前缀：服务在页面 head 里注入名为 anno-base 的 meta，值为 ./ 或若干个 ../，按当前页面解析出预览根；
    // 读不到退回 "/"。经路径前缀转发（如 /pv/<密钥>/）时接口与页面名都相对这个根，前缀不算进页面名。
    var BASE = (function () {
      var m = document.querySelector('meta[name="anno-base"]');
      var c = m && m.getAttribute("content");
      if (!c || !/^(\.\/|(\.\.\/)+)$/.test(c)) return "/";
      var dir = PAGE.slice(0, PAGE.lastIndexOf("/") + 1);
      for (var up = c === "./" ? 0 : c.length / 3; up > 0; up -= 1) {
        if (dir === "/") return "/";
        dir = dir.slice(0, dir.slice(0, -1).lastIndexOf("/") + 1);
      }
      // 以 // 开头会被当成协议相对地址、发往别的主机：接口只许同源
      return dir.indexOf("//") === 0 ? "/" : dir;
    })();
    var PAGE_REL = "/" + PAGE.slice(BASE.length);   // BASE 恒为 PAGE 的前缀
    var FILE = decodeURIComponent((PAGE.split("/").pop() || "prototype.html"));
    var KEY = "prd-anno@2:" + PAGE;
    var OLD_KEY = "prd-anno:" + PAGE;
    var CAN_FS = typeof window.showOpenFilePicker === "function";
    // 经 preview.mjs 的 serve / share 以 http 打开时，批注只提交给服务，由服务合并写进原型文件；
    // 直接双击 html（file://）打开则走手动授权写文件或下载副本，页面自己发号。
    var LOCAL = location.protocol !== "http:" && location.protocol !== "https:";
    // 探测或同步失败后的重试间隔（秒），用尽即停：不能写回时静态服务的日志里最多出现 9 行探测。
    var RETRY = [2, 4, 8, 16, 32, 60, 60, 60];
    var POLL_MS = 5000;
    var SCHEMA = "prd-annotations@2";

    var store;
    var pending = false;         // 有批注还没写进原型文件
    var handle = null;
    var granted = false;
    var picking = false;
    var saveTimer = 0;
    var mode = LOCAL ? "local" : "probing";   // local | probing | writable | retrywait | offline | stopped
    var revision = 0;            // 本地每改一次加一，同步响应回来时据此判断请求在途期间有没有新改动
    var syncing = false;
    var syncTimer = 0;
    var retryIdx = 0;
    var retryTimer = 0;
    var knownVersion = null;
    var baseLayout = null;       // 首次探测拿到的版面哈希，新元素批注的定位信息带它
    var baseContent = null;      // 首次探测拿到的内容哈希，之后变了就提示"原型已更新"
    var updated = false;
    var canEditAll = LOCAL;
    var askAi = false;
    var askNote = "";
    var statusPeople = null;
    var serverMe = null;
    var claimFlag = false;
    var CLIENT = "";
    var myName = "";

    /* ---------- 数据 ---------- */

    function blank() {
      return { schema: SCHEMA, updatedAt: "", people: [], global: [], items: [], replies: [], deleted: [] };
    }

    function normalize(d) {
      if (!d || typeof d !== "object") return null;
      d.people = Array.isArray(d.people) ? d.people : [];
      d.global = Array.isArray(d.global) ? d.global : [];
      d.items = Array.isArray(d.items) ? d.items : [];
      d.replies = Array.isArray(d.replies) ? d.replies : [];
      d.deleted = Array.isArray(d.deleted) ? d.deleted : [];
      d.people.forEach(function (p) { p.clients = Array.isArray(p.clients) ? p.clients : []; });
      d.updatedAt = d.updatedAt || "";
      d.schema = SCHEMA;
      return upgrade(d);
    }

    function parse(text) {
      try { return normalize(JSON.parse(text)); } catch (e) { return null; }
    }

    // 旧数据（没有 uid）的编号推导：服务、页面、导入三方对同一条旧记录推导出同一个值。
    function legacyUid(list, rec, parent) {
      return "L:" + list + ":" + (parent ? parent + ":" : "") + rec.id + "@" + (rec.at || "");
    }

    function upgrade(d) {
      ["items", "global", "replies"].forEach(function (list) {
        d[list].forEach(function (r) {
          if (!r.uid) r.uid = legacyUid(list, r, "");
          (r.thread || []).forEach(function (m) { if (!m.uid) m.uid = legacyUid(list, m, r.id); });
        });
      });
      return d;
    }

    // 把 extra 里 base 没有的记录并进 base（对话按 uid 取并集），并按 extra 的删除记录去掉 base 里的对应记录。
    // 返回并入的条数。读本地暂存与旧版本地存储时用：宁可多出一条重复，也不丢一条批注。
    function mergeLocal(base, extra) {
      var added = 0;
      var gone = {};
      base.deleted.forEach(function (t) { gone[t.uid] = true; });
      extra.deleted.forEach(function (t) {
        if (gone[t.uid]) return;
        gone[t.uid] = true;
        base.deleted.push(t);
        ["items", "global", "replies"].forEach(function (list) {
          base[list] = base[list].filter(function (r) { return r.uid !== t.uid; });
          base[list].forEach(function (r) {
            if (r.thread) r.thread = r.thread.filter(function (m) { return m.uid !== t.uid; });
          });
        });
      });
      ["items", "global", "replies"].forEach(function (list) {
        var have = {};
        base[list].forEach(function (r) { have[r.uid] = r; });
        extra[list].forEach(function (r) {
          if (gone[r.uid]) return;
          var d = have[r.uid];
          if (!d) { base[list].push(r); added += 1; return; }
          var seen = {};
          (d.thread || []).forEach(function (m) { seen[m.uid] = true; });
          (r.thread || []).forEach(function (m) {
            if (seen[m.uid] || gone[m.uid]) return;
            d.thread = (d.thread || []).concat([m]);
            added += 1;
          });
        });
      });
      return added;
    }

    function readJson(key) {
      try {
        var raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }

    // 文件内的批注是基线。本地存储里标了"有未写回"的以本地为准（再并入文件里别人与 AI 新写的）；
    // 旧版本地存储键里文件里没有的批注作为滞留批注并入，同样标"有未写回"。
    function load() {
      var fromFile = (SLOT && parse(SLOT.textContent)) || blank();
      var data = fromFile;
      var dirty = false;
      var cur = readJson(KEY);
      var local = cur && cur.pending && cur.data ? normalize(cur.data) : null;
      if (local) {
        mergeLocal(local, fromFile);
        local.people = LOCAL ? local.people : fromFile.people;
        data = local;
        dirty = true;
      }
      var oldRaw = null;
      try { oldRaw = window.localStorage.getItem(OLD_KEY); } catch (e) { oldRaw = null; }
      var old = oldRaw ? parse(oldRaw) : null;
      if (old && mergeLocal(data, old) > 0) dirty = true;
      return { data: data, pending: dirty };
    }

    function dropOldKeys() {
      try {
        window.localStorage.removeItem(OLD_KEY);
        window.localStorage.removeItem(OLD_KEY + ":explained");
      } catch (e) { /* 忽略 */ }
    }

    function nextId(list, prefix) {
      var max = 0;
      list.forEach(function (it) {
        var n = parseInt(String(it.id || "").replace(prefix, ""), 10);
        if (n > max) max = n;
      });
      return prefix + (max + 1);
    }

    function hex8() {
      var a = new Uint32Array(1);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
      else a[0] = Math.floor(Math.random() * 4294967296);
      return ("00000000" + (a[0] >>> 0).toString(16)).slice(-8);
    }

    function clientId() {
      if (CLIENT) return CLIENT;
      try { CLIENT = window.localStorage.getItem("prd-anno:client") || ""; } catch (e) { CLIENT = ""; }
      if (!/^[0-9a-f]{8}$/.test(CLIENT)) {
        CLIENT = hex8();
        try { window.localStorage.setItem("prd-anno:client", CLIENT); } catch (e) { /* 隐私模式：本次会话内有效 */ }
      }
      return CLIENT;
    }

    var memSeq = 0;

    function newUid() {
      var n = memSeq;
      try { n = Math.max(n, parseInt(window.localStorage.getItem("prd-anno:seq") || "0", 10) || 0); } catch (e) { /* 忽略 */ }
      n += 1;
      memSeq = n;
      try { window.localStorage.setItem("prd-anno:seq", String(n)); } catch (e) { /* 忽略 */ }
      return clientId() + "-" + n;
    }

    // 新记录的编号：file:// 下页面自己发号；经服务打开时先用 "t" 加 uid 作临时编号，同步响应里换成服务发的号。
    function newId(list, prefix, uid) {
      if (!LOCAL) return "t" + uid;
      return nextId(store[list].concat(store.deleted), prefix);
    }

    function fnv1a(s) {
      var bytes = new TextEncoder().encode(s);
      var h = 0x811c9dc5;
      for (var i = 0; i < bytes.length; i++) {
        h ^= bytes[i];
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16).padStart(8, "0");
    }

    // 与 preview.mjs 的 fingerprint 同一算法（FNV-1a 32 位，按 UTF-8 字节）：标签名（小写）加换行，再加
    // 按属性名排序后的每个 名="值" 加换行，排除 data-anno- 开头的属性。入参是 DOM 元素，
    // 属性值是浏览器已解码的文本。
    function fingerprint(el) {
      var attrs = Array.prototype.map.call(el.attributes, function (a) {
        return [String(a.name).toLowerCase(), String(a.value == null ? "" : a.value)];
      }).filter(function (a) { return a[0].indexOf("data-anno-") !== 0; })
        .sort(function (x, y) { return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0; });
      var s = String(el.localName || el.tagName).toLowerCase() + "\n";
      attrs.forEach(function (x) { s += x[0] + '="' + x[1] + '"\n'; });
      return fnv1a(s);
    }

    /* ---------- 署名：名字、前缀、标记（与 preview.mjs 同一规则，file:// 下页面自己用） ---------- */

    function nameValid(name) {
      var v = String(name == null ? "" : name).trim();
      var n = Array.from(v).length;
      return n >= 1 && n <= 20 && !/[\u0000-\u001f\u007f]/.test(v) && !isAiName(v);
    }

    // 与 AI 混淆的名字：不区分大小写等于 "ai"，全角写法经 NFKC 折叠后同样命中。
    function isAiName(name) {
      return String(name == null ? "" : name).trim().normalize("NFKC").toLowerCase() === "ai";
    }

    // 张三 -> 张三A -> ... -> 张三Z -> 张三AA：取第一个名单里没有的。
    function nextSuffixName(base, people) {
      var names = people.map(function (p) { return p.name; });
      for (var n = 1; ; n++) {
        var s = "";
        for (var k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + (k - 1) % 26) + s;
        if (names.indexOf(base + s) < 0) return base + s;
      }
    }

    function allocPrefix(name, people) {
      var used = people.map(function (p) { return p.prefix; });
      for (var i = 0; i < people.length; i++) {
        var pe = people[i];
        if (name.length > pe.name.length && name.indexOf(pe.name) === 0 && /^[A-Z]+$/.test(name.slice(pe.name.length))) {
          var viaBase = pe.prefix + name.slice(pe.name.length);
          if (used.indexOf(viaBase) < 0) return viaBase;
        }
      }
      var chars = Array.from(name);
      for (var n = 1; n <= chars.length; n++) {
        var c = chars.slice(0, n).join("");
        // 纯拉丁字母的前缀一律大写，标记是 A1 而不是 a1，不与内部编号 u1 / g1 / a1 / me1 撞
        if (/^[A-Za-z]+$/.test(c)) c = c.toUpperCase();
        if (used.indexOf(c) < 0) return c;
      }
      return name + "·" + (people.length + 1);
    }

    function nextMark(person, data) {
      var taken = {};
      data.items.concat(data.global).forEach(function (r) { if (r.mark) taken[r.mark] = true; });
      data.deleted.forEach(function (t) { if (t.mark) taken[t.mark] = true; });
      var n = person.next || 1;
      while (taken[person.prefix + n]) n += 1;
      person.next = n + 1;
      return person.prefix + n;
    }

    // 浏览器编号加名字解析出批注人；可能新建、改名、认领或加后缀。remap 非空时调用方把
    // 旧人名下记录的 from.person 改指新人。
    function resolvePerson(people, me) {
      var name = me.name;
      var renamed = false;
      var p = null;
      var q = null;
      people.forEach(function (x) { if (x.clients.indexOf(me.client) >= 0) p = x; });
      if (p && p.name === name) return { person: p, name: name, renamed: false, remap: null };
      people.forEach(function (x) { if (x.name === name && x !== p) q = x; });
      if (q) {
        if (me.claim) {
          var remap = null;
          if (q.clients.indexOf(me.client) < 0) q.clients.push(me.client);
          if (p) {
            p.clients = p.clients.filter(function (c) { return c !== me.client; });
            var removed = !p.clients.length;
            remap = { from: p.id, to: q.id, client: me.client, removed: removed };
            if (removed) people.splice(people.indexOf(p), 1);
          }
          return { person: q, name: name, renamed: false, remap: remap };
        }
        name = nextSuffixName(name, people);
        renamed = true;
      }
      if (p) {
        p.name = name;
        p.prefix = allocPrefix(name, people.filter(function (x) { return x !== p; }));
        return { person: p, name: name, renamed: renamed, remap: null };
      }
      var maxId = 0;
      people.forEach(function (x) { maxId = Math.max(maxId, parseInt(String(x.id).replace("p", ""), 10) || 0); });
      var np = { id: "p" + (maxId + 1), name: name, prefix: allocPrefix(name, people), clients: [me.client], next: 1 };
      people.push(np);
      return { person: np, name: name, renamed: renamed, remap: null };
    }

    /* ---------- 持久化：写进数据块、本地存储 ---------- */

    // 本地才有的字段（定位信息）不写进数据块，也不进下载的副本。
    function slotText() {
      return JSON.stringify(store, function (k, v) {
        return k === "anchor" || k === "noteAnchor" ? undefined : v;
      }, 2);
    }

    function saveLocal() {
      try { window.localStorage.setItem(KEY, JSON.stringify({ data: store, pending: pending })); } catch (e) { /* 隐私模式等：忽略 */ }
    }

    // 页面里的数据块始终与 store 一致：下载的副本、file:// 下写文件都靠它。
    function writeSlot() {
      var text = slotText();
      // 写进数据块前 "<" 一律转成 \u003c：批注文本里的脚本结束标签会把数据块提前闭合，
      // 注释开头加脚本开标签的写法会让浏览器改变脚本数据态的解析。JSON 里 \u003c 是合法转义，解析回来仍是 "<"。
      if (SLOT) SLOT.textContent = "\n" + text.replace(/</g, "\\u003c") + "\n";
    }

    function persist() {
      store.updatedAt = new Date().toISOString();
      pending = true;
      revision += 1;
      writeSlot();
      saveLocal();
      render();
      if (LOCAL) autosave();
      else scheduleSync();
    }

    // 序列化时剥掉所有运行时节点与运行时属性，产出的就是这份原型的干净源文件。
    function serialize() {
      var clone = document.documentElement.cloneNode(true);
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-rt]"), function (n) { n.remove(); });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-host]"), function (n) { n.removeAttribute("data-anno-host"); });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-hit]"), function (n) { n.removeAttribute("data-anno-hit"); });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-pos]"), function (n) { n.removeAttribute("data-anno-pos"); });
      // 批注接口前缀由服务按发出时的路径注入，不属于原型
      Array.prototype.forEach.call(clone.querySelectorAll('meta[name="anno-base"]'), function (n) { n.remove(); });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-flash]"), function (n) { n.removeAttribute("data-anno-flash"); });
      // 运行时点过的状态不能烘进文件：否则这份原型以后每次打开都停在错误态。
      Array.prototype.forEach.call(clone.querySelectorAll(".screen"), function (el) {
        Array.prototype.slice.call(el.classList).forEach(function (c) {
          if (c.indexOf("state-") === 0) el.classList.remove(c);
        });
      });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-state]"), function (el) {
        el.setAttribute("aria-pressed", String(!el.getAttribute("data-state")));
      });
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-runtime]"), function (el) {
        el.setAttribute(el.getAttribute("data-anno-runtime"), el.getAttribute("data-anno-runtime0") || "false");
        el.removeAttribute("data-anno-runtime");
        el.removeAttribute("data-anno-runtime0");
      });
      var notesPanel = clone.querySelector("#proto-notes-panel");
      if (notesPanel) notesPanel.setAttribute("hidden", "");
      clone.removeAttribute("data-anno-picking");
      clone.removeAttribute("data-anno-hidden");
      // 单屏模式是看的人当下的选择，不属于原型
      clone.removeAttribute("data-anno-single");
      Array.prototype.forEach.call(clone.querySelectorAll("[data-anno-cur]"), function (n) { n.removeAttribute("data-anno-cur"); });
      return "<!doctype html>\n" + clone.outerHTML + "\n";
    }

    function idb(op, value) {
      return new Promise(function (resolve) {
        var req;
        try { req = window.indexedDB.open("prd-anno", 1); } catch (e) { return resolve(null); }
        req.onupgradeneeded = function () { req.result.createObjectStore("kv"); };
        req.onerror = function () { resolve(null); };
        req.onsuccess = function () {
          var db = req.result;
          var tx = db.transaction("kv", op === "get" ? "readonly" : "readwrite");
          var st = tx.objectStore("kv");
          var r = op === "get" ? st.get(KEY) : st.put(value, KEY);
          r.onsuccess = function () { resolve(op === "get" ? r.result : true); };
          r.onerror = function () { resolve(null); };
        };
      });
    }

    /* ---------- file:// 下的手动保存 ---------- */

    function writeFile() {
      if (!handle) return Promise.resolve(false);
      return handle.createWritable()
        .then(function (w) { return w.write(serialize()).then(function () { return w.close(); }); })
        .then(function () { return true; })
        .catch(function () { return false; });
    }

    function autosave() {
      if (!handle || !granted) { paint(); return; }
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(function () {
        writeFile().then(function (ok) {
          granted = ok;
          if (ok) { pending = false; saveLocal(); dropOldKeys(); }
          paint();
        });
      }, 400);
    }

    // 用户手势内调用：首次选文件、或权限过期后重新授权，然后立即写一次。
    function connect() {
      if (!CAN_FS) { download(); return; }
      var step = handle
        ? Promise.resolve(handle)
        : window.showOpenFilePicker({
            multiple: false,
            types: [{ description: "原型 HTML", accept: { "text/html": [".html", ".htm"] } }]
          }).then(function (list) { return list[0]; });

      step.then(function (h) {
        handle = h;
        return h.requestPermission({ mode: "readwrite" });
      }).then(function (p) {
        granted = p === "granted";
        if (!granted) { paint(); return null; }
        idb("put", handle);
        return writeFile().then(function (ok) {
          if (ok) { pending = false; saveLocal(); dropOldKeys(); }
          paint();
        });
      }).catch(function () { paint(); });
    }

    function download() {
      var blob = new Blob([serialize()], { type: "text/html" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = FILE;
      a.click();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }

    /* ---------- 导出 ---------- */

    // "复制 JSON"的导出内容：完整批注加定位信息。locate.item(id) / locate.note(noteId) 给出
    // 元素的定位信息（页面里按当前 DOM 计算），找不到元素时返回 null。
    function buildExport(data, file, now, locate) {
      function clone(o) { return JSON.parse(JSON.stringify(o)); }
      var items = clone(data.items).map(function (it) {
        var a = it.anchor || locate.item(it.id);
        if (a) it.anchor = a;
        return it;
      });
      var replies = clone(data.replies).map(function (r) {
        var a = r.noteAnchor || (r.noteId ? locate.note(r.noteId) : null);
        if (a) r.noteAnchor = a;
        return r;
      });
      return {
        kind: "prd-annotations-export",
        schema: SCHEMA,
        file: file,
        exportedAt: now,
        people: clone(data.people),
        items: items,
        global: clone(data.global),
        replies: replies,
        deleted: clone(data.deleted)
      };
    }

    function copyJson() {
      var payload = buildExport(store, FILE, new Date().toISOString(), {
        item: function (id) { var el = findEl(id); return el ? anchorOf(el) : null; },
        note: function (nid) {
          var el = document.querySelector('[data-anno-id="' + nid + '"]');
          return el ? anchorOf(el) : null;
        }
      });
      var text = JSON.stringify(payload, null, 2);
      var done = function () { flash("批注 JSON 已复制，可直接粘贴给 AI"); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { legacyCopy(text, done); });
      } else {
        legacyCopy(text, done);
      }
    }

    function legacyCopy(text, done) {
      var ta = document.createElement("textarea");
      ta.setAttribute("data-anno-rt", "");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { /* 忽略 */ }
      ta.remove();
    }

    function ico(id, cls) {
      return '<svg class="icon' + (cls ? " " + cls : "") + '"><use href="#' + id + '"/></svg>';
    }

    /* ---------- 工具栏 ---------- */

    var BANNER_TEXT = "这些批注还没保存到原型文件，AI 看不到。换地址打开前，先点复制 JSON 或下载副本。";

    var bar = document.createElement("div");
    bar.className = "anno-bar";
    bar.setAttribute("data-anno-rt", "");
    bar.innerHTML =
      '<span class="anno-bar__title">' + ico("i-message", "icon-sm") + "原型批注</span>" +
      '<button type="button" class="anno-btn anno-btn--outline" data-act="pick" aria-pressed="false">' + ico("i-plus") + "加注释</button>" +
      '<button type="button" class="anno-btn anno-btn--outline" data-act="global">' + ico("i-message") + "全局反馈</button>" +
      '<button type="button" class="anno-btn anno-btn--ghost" data-act="toggle" aria-pressed="false">' + ico("i-eye") + "隐藏批注</button>" +
      '<span class="anno-count"></span>' +
      '<span class="anno-bar__spacer"></span>' +
      '<span class="anno-ask" hidden><button type="button" class="anno-btn anno-btn--outline" data-act="ask">' + ico("i-message") + "让 AI 调整</button>" +
      '<span class="anno-ask-hint"></span></span>' +
      '<input type="text" class="anno-name" maxlength="20" placeholder="你的名字（必填）" aria-label="你的名字" />' +
      '<button type="button" class="anno-btn anno-btn--outline" data-act="notes" aria-pressed="false"><svg class="icon"><use href="#i-file"/></svg>设计说明</button>' +
      '<button type="button" class="anno-btn" data-act="save"></button>' +
      '<button type="button" class="anno-btn anno-btn--ghost" data-act="copy">' + ico("i-copy") + "复制 JSON</button>" +
      '<span class="anno-state"><span class="anno-state__dot"></span><span class="anno-state__text"></span></span>' +
      '<div class="anno-banner" data-banner="unsaved" hidden>' +
        '<span class="anno-banner__text">' + BANNER_TEXT + "</span>" +
        '<span class="anno-banner__note" data-part="name" hidden>填上名字后才会保存。</span>' +
        '<span class="anno-banner__note" data-part="stop" hidden>已停止自动重试。</span>' +
        '<button type="button" class="anno-btn anno-btn--outline" data-act="b-copy">' + ico("i-copy") + "复制 JSON</button>" +
        '<button type="button" class="anno-btn anno-btn--outline" data-act="b-download">' + ico("i-download") + "下载副本</button>" +
        '<button type="button" class="anno-btn" data-act="b-save" hidden>' + ico("i-save") + "保存到文件</button>" +
        '<button type="button" class="anno-btn" data-act="b-retry" hidden>' + ico("i-save") + "重新尝试保存</button>" +
      "</div>" +
      '<div class="anno-banner anno-banner--info" data-banner="updated" hidden>' +
        '<button type="button" class="anno-btn" data-act="reload">原型已更新，点此刷新</button>' +
      "</div>";
    document.body.insertBefore(bar, document.body.firstChild);

    var nameInput = bar.querySelector(".anno-name");
    var tip = mkPop("anno-pop anno-pop--tip");
    var pop = mkPop("anno-pop");
    var nameTip = document.createElement("div");
    nameTip.className = "anno-name-tip";
    nameTip.setAttribute("data-anno-rt", "");
    nameTip.setAttribute("role", "alert");
    nameTip.hidden = true;
    nameTip.innerHTML = ico("i-alert") + "<span>请先在顶部工具栏填写你的名字，批注会署这个名字</span>";
    document.body.appendChild(nameTip);
    var nameTipTimer = 0;
    var nameAlertTimer = 0;
    var warnAlertTimer = 0;
    pop.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest('[data-act="focus-name"]')) askName();
    });
    var cursor = document.createElement("div");
    cursor.className = "anno-cursor";
    cursor.setAttribute("data-anno-rt", "");
    cursor.innerHTML = ico("i-plus");
    cursor.hidden = true;
    document.body.appendChild(cursor);

    function mkPop(cls) {
      var el = document.createElement("div");
      el.className = cls;
      el.setAttribute("data-anno-rt", "");
      el.hidden = true;
      document.body.appendChild(el);
      return el;
    }

    // 横幅显示条件：本地有未写回的批注，且不能写回 / 已停止 / 重试等待 / 名字没填；
    // file:// 下是还没授权写文件。
    function showBanner() {
      if (!pending) return false;
      if (LOCAL) return !(handle && granted);
      return mode === "offline" || mode === "stopped" || mode === "retrywait" || (mode === "writable" && !nameOk());
    }

    function paint() {
      var live = store.items.filter(function (it) { return !!findEl(it.id); }).length;
      var lost = store.items.filter(function (it) { return !it.released && !findEl(it.id); }).length;
      // 与 annotations 的待处理总数同一口径：说明回复按 noteId 成串，看每串最后一句
      var states = noteStates(store.replies);
      var waitingCount = store.items.concat(store.global).filter(isPending).length +
        Object.keys(states).filter(function (k) { return !states[k]; }).length;
      bar.querySelector(".anno-count").textContent =
        "元素批注 " + live + (lost ? "（另有 " + lost + " 条已失联）" : "") + " · 全局 " + store.global.length +
        " · 待 AI 处理 " + waitingCount;

      var save = bar.querySelector('[data-act="save"]');
      var copy = bar.querySelector('[data-act="copy"]');
      var state = bar.querySelector(".anno-state");
      var text = bar.querySelector(".anno-state__text");
      state.className = "anno-state";
      save.hidden = true;
      copy.hidden = false;
      if (!LOCAL) {
        copy.hidden = mode === "writable";
        if (mode === "probing") {
          text.textContent = "正在连接预览服务…";
        } else if (mode === "writable") {
          if (pending && !nameOk()) {
            state.className = "anno-state anno-state--dirty";
            text.textContent = "填上名字后批注才会写进文件";
          } else if (pending || syncing) {
            state.className = "anno-state anno-state--dirty";
            text.textContent = "正在写回…";
          } else {
            state.className = "anno-state anno-state--saved";
            text.textContent = "批注自动写回文件，无需操作";
          }
        } else if (mode === "retrywait") {
          state.className = "anno-state anno-state--dirty";
          text.textContent = "写回失败，稍后自动重试";
        } else if (mode === "stopped") {
          text.textContent = "已停止自动重试——批注暂存本机";
        } else {
          text.textContent = "写不回原型文件——批注暂存本机";
        }
      } else {
        save.hidden = false;
        if (!CAN_FS) {
          save.className = "anno-btn";
          save.innerHTML = ico("i-download") + "下载副本";
          save.title = "本浏览器不能直接写文件：下载后覆盖原文件，AI 才读得到这些批注";
          text.textContent = pending ? "批注还没进文件——下载后覆盖原文件" : "没有未保存的批注";
        } else if (handle && granted && !pending) {
          save.className = "anno-btn";
          save.innerHTML = ico("i-check") + "已保存到文件";
          save.title = "每次增删改都会自动写回 " + FILE + "，不用再点";
          state.className = "anno-state anno-state--saved";
          text.textContent = "批注已在文件里，AI 读得到";
        } else if (handle && pending) {
          save.className = "anno-btn";
          save.innerHTML = ico("i-save") + "保存到文件";
          save.title = "有改动还没写回文件，点一下补写";
          state.className = "anno-state anno-state--dirty";
          text.textContent = "有改动还没写回文件";
        } else {
          save.className = "anno-btn";
          save.innerHTML = ico("i-save") + "保存到文件";
          save.title = "点一下，在弹窗里选中这个原型文件本身；之后每次批注都会自动写回它";
          text.textContent = pending ? "批注只在本机浏览器里，AI 读不到" : "没有未保存的批注";
        }
      }

      var banner = bar.querySelector('[data-banner="unsaved"]');
      banner.hidden = !showBanner();
      banner.querySelector('[data-part="name"]').hidden = !(!LOCAL && mode === "writable" && !nameOk());
      banner.querySelector('[data-part="stop"]').hidden = mode !== "stopped";
      banner.querySelector('[data-act="b-save"]').hidden = !(LOCAL && CAN_FS && !(handle && granted));
      banner.querySelector('[data-act="b-retry"]').hidden = mode !== "stopped";
      bar.querySelector('[data-banner="updated"]').hidden = !updated;

      var askBox = bar.querySelector(".anno-ask");
      var showAsk = !LOCAL && askAi && mode === "writable";
      askBox.hidden = !showAsk;
      if (showAsk) {
        bar.querySelector(".anno-ask-hint").textContent = askNote;
      }
      navPlace();
    }

    function flash(msg) {
      bar.querySelector(".anno-state__text").textContent = msg;
      window.setTimeout(paint, 2200);
    }

    bar.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-act]");
      if (!btn) return;
      var act = btn.getAttribute("data-act");
      if (act === "pick") {
        if (!picking && !nameOk()) { askName(); return; }
        setPicking(!picking);
      } else if (act === "global") openGlobal();
      else if (act === "toggle") {
        var on = document.documentElement.hasAttribute("data-anno-hidden");
        if (on) document.documentElement.removeAttribute("data-anno-hidden");
        else document.documentElement.setAttribute("data-anno-hidden", "");
        btn.setAttribute("aria-pressed", String(!on));
        btn.innerHTML = ico("i-eye") + (on ? "隐藏批注" : "显示批注");
      } else if (act === "save" || act === "b-save") connect();
      else if (act === "notes") {
        var panel = document.getElementById("proto-notes-panel");
        if (!panel) return;
        panel.hidden = !panel.hidden;
        btn.setAttribute("aria-pressed", String(!panel.hidden));
        navPlace();
        ssFit();
      }
      else if (act === "copy" || act === "b-copy") copyJson();
      else if (act === "b-download") download();
      else if (act === "b-retry") { retryIdx = 0; probe(); }
      else if (act === "reload") window.location.reload();
      else if (act === "ask") askNow();
    });

    /* ---------- 署名：名字输入框 ---------- */

    function nameOk() { return nameValid(myName); }

    function readName() {
      try { return window.localStorage.getItem("prd-anno:name") || ""; } catch (e) { return ""; }
    }

    function storeName(v) {
      myName = v;
      nameInput.value = v;
      try { window.localStorage.setItem("prd-anno:name", v); } catch (e) { /* 忽略 */ }
      submitState();
    }

    function hideNameTip() {
      window.clearTimeout(nameTipTimer);
      nameTipTimer = 0;
      window.clearTimeout(nameAlertTimer);
      nameAlertTimer = 0;
      nameTip.hidden = true;
      nameInput.removeAttribute("data-anno-alert");
    }

    function placeNameTip() {
      place(nameTip, nameInput);
      if (nameTip.style && typeof nameTip.style.setProperty === "function") {
        var nr = nameInput.getBoundingClientRect();
        var tr = nameTip.getBoundingClientRect();
        var arrow = Math.max(14, Math.min(tr.width - 14, nr.left + nr.width / 2 - tr.left));
        nameTip.style.setProperty("--tip-arrow", arrow + "px");
      }
    }

    // 第一次要写时弹出独立高对比度警示气泡、高亮抖动并聚焦名字输入框；不填就写不了。
    function askName() {
      window.clearTimeout(nameTipTimer);
      window.clearTimeout(nameAlertTimer);
      nameInput.removeAttribute("data-anno-alert");
      void nameInput.offsetWidth;
      nameInput.setAttribute("data-anno-alert", "");
      placeNameTip();
      nameTipTimer = window.setTimeout(hideNameTip, 6000);
      nameAlertTimer = window.setTimeout(function () {
        nameAlertTimer = 0;
        nameInput.removeAttribute("data-anno-alert");
      }, 1800);
      nameInput.focus();
    }

    function nameWarnHtml() {
      return '<div class="anno-name-warn" data-anno-name-warn' + (nameOk() ? " hidden" : "") + ">" +
        ico("i-alert") +
        '<span class="anno-name-warn__text">请在顶部填写批注人姓名启用批注</span>' +
        '<button type="button" class="anno-btn anno-btn--outline anno-name-warn__go" data-act="focus-name">去填写</button>' +
        "</div>";
    }

    function pulseNameWarn() {
      var w = pop.querySelector("[data-anno-name-warn]");
      if (!w || w.hidden) return;
      window.clearTimeout(warnAlertTimer);
      w.removeAttribute("data-anno-alert");
      void w.offsetWidth;
      w.setAttribute("data-anno-alert", "");
      warnAlertTimer = window.setTimeout(function () {
        warnAlertTimer = 0;
        w.removeAttribute("data-anno-alert");
      }, 1800);
    }

    function submitState() {
      var ok = nameOk();
      if (ok) {
        nameInput.removeAttribute("data-anno-empty");
        hideNameTip();
      } else {
        nameInput.setAttribute("data-anno-empty", "");
      }
      Array.prototype.forEach.call(pop.querySelectorAll("[data-submit]"), function (b) {
        b.setAttribute("aria-disabled", String(!ok));
      });
      Array.prototype.forEach.call(pop.querySelectorAll("[data-anno-name-warn]"), function (w) {
        w.hidden = ok;
        if (ok) w.removeAttribute("data-anno-alert");
      });
    }

    function ensureNameForSubmit() {
      if (nameOk()) return true;
      if (String(nameInput.value || "").trim() !== myName) {
        var res = confirmName();
        if (nameOk()) return true;
        if (res === "clash") return false;
      }
      askName();
      pulseNameWarn();
      return false;
    }

    function knownPeople() { return (!LOCAL && statusPeople) || store.people; }

    // 名字确认：与批注人名单里别人同名时先问是不是本人。
    function confirmName() {
      var v = nameInput.value.trim();
      if (v === myName) { nameInput.value = myName; return "same"; }
      if (!nameValid(v)) {
        nameInput.value = myName;
        flash(isAiName(v) ? "不能用 AI 做名字，会和 AI 的回复混淆" : "名字要 1 到 20 个字符，不含控制字符");
        return "invalid";
      }
      var people = knownPeople();
      var clash = people.filter(function (p) {
        if (p.name !== v) return false;
        if (p.clients && p.clients.indexOf(clientId()) >= 0) return false;
        return !(serverMe && serverMe.name === v);
      })[0];
      if (!clash) { applyName(v, false); return "ok"; }
      pop.innerHTML =
        '<div class="anno-pop__head">名字重复</div>' +
        "<p style=\"margin:0 0 4px\">已经有人叫" + esc(v) + "，是你本人吗？</p>" +
        '<div class="anno-pop__row"><button type="button" class="anno-btn anno-btn--outline" data-role="no">不是</button>' +
        '<button type="button" class="anno-btn" data-role="yes">是我本人</button></div>';
      pop.querySelector('[data-role="yes"]').onclick = function () { pop.hidden = true; applyName(v, true); };
      pop.querySelector('[data-role="no"]').onclick = function () {
        pop.hidden = true;
        var alt = nextSuffixName(v, people);
        applyName(alt, false);
        flash("名字已改为" + alt);
      };
      place(pop, nameInput);
      return "clash";
    }

    function applyName(v, claim) {
      var changed = !!myName && myName !== v;
      storeName(v);
      if (claim) claimFlag = true;
      if (LOCAL) {
        // 本机文件：页面自己改名单。没写过批注的人没有记录可改。
        var mine = store.people.filter(function (p) { return p.clients.indexOf(clientId()) >= 0; })[0];
        if (mine && (changed || claim)) { localPerson(); persist(); }
      } else if (mode === "writable" && (changed || claim || pending)) {
        sync();
      }
      paint();
    }

    // 认领迁移：只改被认领浏览器写的记录；原身份名下已无浏览器时全部改。与服务端同规则。
    function moveFrom(rec, rm) {
      if (rec.from && rec.from.person === rm.from && (rm.removed || rec.from.client === rm.client)) rec.from.person = rm.to;
    }

    // file:// 下：按名字解析出本浏览器所属的批注人，必要时改写旧人名下记录的指向。
    function localPerson() {
      var res = resolvePerson(store.people, { client: clientId(), name: myName, claim: claimFlag });
      if (res.remap) {
        store.items.concat(store.global, store.replies).forEach(function (r) {
          moveFrom(r, res.remap);
          (r.thread || []).forEach(function (m) { moveFrom(m, res.remap); });
        });
      }
      claimFlag = false;
      if (res.name !== myName) storeName(res.name);
      return res.person;
    }

    // file:// 下新记录署名：from 指向此人，元素批注与全局反馈再发一个标记。
    function stampLocal(rec, list) {
      if (!LOCAL) return;
      var person = localPerson();
      rec.from = { person: person.id, client: clientId() };
      if (list === "items" || list === "global") rec.mark = nextMark(person, store);
    }

    nameInput.addEventListener("input", function () {
      nameInput.removeAttribute("data-anno-alert");
    });
    nameInput.addEventListener("change", confirmName);
    nameInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") nameInput.blur();
    });

    // 记录属于谁：from 指向本浏览器所属的人；还没写进文件的新记录没有 from，按 uid 里的浏览器编号认。
    function myPersonId() {
      var p = store.people.filter(function (x) { return x.clients.indexOf(clientId()) >= 0; })[0];
      return p ? p.id : "";
    }

    function mine(rec) {
      if (rec.from && rec.from.person) return rec.from.person === myPersonId();
      return String(rec.uid || "").indexOf(clientId() + "-") === 0;
    }

    function canEdit(rec) { return canEditAll || mine(rec); }

    function nameOf(rec) {
      var pid = rec.from && rec.from.person;
      var p = pid && store.people.filter(function (x) { return x.id === pid; })[0];
      if (p) return p.name;
      if (!rec.from && mine(rec) && myName) return myName;
      return "（未署名）";
    }

    /* ---------- 状态探测、同步与重试 ---------- */

    function enc() { return encodeURIComponent(PAGE_REL); }

    function request(url, opts, ms) {
      var ctl = typeof AbortController === "function" ? new AbortController() : null;
      var t = ctl ? window.setTimeout(function () { ctl.abort(); }, ms) : 0;
      var o = opts || {};
      o.cache = "no-store";
      if (ctl) o.signal = ctl.signal;
      return fetch(url, o).then(function (r) {
        window.clearTimeout(t);
        return r.json().then(
          function (d) { return { status: r.status, ok: r.ok, body: d }; },
          function () { return { status: r.status, ok: r.ok, body: null }; }
        );
      }, function (err) { window.clearTimeout(t); throw err; });
    }

    function postJson(url, body, ms) {
      return request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, ms);
    }

    function statusUrl() { return BASE + "__anno/status?page=" + enc() + "&client=" + clientId(); }
    function syncUrl() { return BASE + "__anno/sync?page=" + enc(); }
    function askUrl() { return BASE + "__anno/ask?page=" + enc(); }

    // 退避重试：用尽进入"已停止"，不再发任何请求，等用户手动重试。
    function scheduleRetry(fn) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      if (retryIdx >= RETRY.length) { mode = "stopped"; paint(); return; }
      var wait = RETRY[retryIdx] * 1000;
      retryIdx += 1;
      retryTimer = window.setTimeout(fn, wait);
      paint();
    }

    function probe() {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
      mode = "probing";
      paint();
      request(statusUrl(), {}, 4000).then(function (r) {
        var s = r.body;
        if (r.status === 200 && s && s.ok && s.protocol === 1 && s.writable) onStatus(s);
        else probeFailed();
      }, probeFailed);
    }

    function probeFailed() {
      mode = "offline";
      scheduleRetry(probe);
    }

    function applyStatus(s) {
      askAi = !!s.askAi;
      canEditAll = !!s.canEditAll;
      statusPeople = s.people || null;
      serverMe = s.me || null;
      if (baseContent === null) { baseContent = s.content || ""; baseLayout = s.layout || null; }
      else if (s.content && s.content !== baseContent) { if (!updated) askNote = ""; updated = true; }
    }

    function onStatus(s) {
      mode = "writable";
      retryIdx = 0;
      applyStatus(s);
      if (pending && nameOk()) sync();
      else if (knownVersion === null) knownVersion = s.version;
      else if (s.version !== knownVersion) sync();
      paint();
    }

    // 每 5 秒查一次状态（页面不可见时暂停）：版本变了就同步一次，把别人与 AI 的新批注并进来。
    function poll() {
      if (mode !== "writable" || syncing || document.visibilityState === "hidden") return;
      request(statusUrl(), {}, 4000).then(function (r) {
        var s = r.body;
        if (!(r.status === 200 && s && s.ok && s.protocol === 1 && s.writable)) { probeFailed(); return; }
        if (mode !== "writable") return;
        applyStatus(s);
        if ((pending && nameOk()) || s.version !== knownVersion) sync();
        paint();
      }, probeFailed);
    }

    function scheduleSync() {
      window.clearTimeout(syncTimer);
      if (mode !== "writable") { paint(); return; }
      syncTimer = window.setTimeout(function () { sync(); }, 400);
      paint();
    }

    function syncBody() {
      return {
        schema: SCHEMA,
        layout: baseLayout,
        me: { client: clientId(), name: myName, claim: claimFlag },
        data: { items: store.items, global: store.global, replies: store.replies, deleted: store.deleted }
      };
    }

    var syncPromise = null;

    // 返回的 Promise 在这一轮同步结束后给出"本地是否已没有未写回的批注"。
    function sync(fromRetry) {
      if (syncing) {
        return syncPromise.then(function () { return pending && mode === "writable" ? sync() : !pending; });
      }
      if (mode === "retrywait" && !fromRetry) return Promise.resolve(!pending);
      if (mode !== "writable" && mode !== "retrywait") return Promise.resolve(!pending);
      if (!nameOk()) { paint(); return Promise.resolve(!pending); }
      window.clearTimeout(syncTimer);
      window.clearTimeout(retryTimer);
      syncing = true;
      var rev = revision;
      paint();
      syncPromise = postJson(syncUrl(), syncBody(), 15000).then(function (r) {
        syncing = false;
        if (r.ok && r.body && r.body.ok) onSynced(r.body, rev);
        else onSyncFailed(r);
        return !pending;
      }, function () {
        syncing = false;
        onSyncFailed(null);
        return !pending;
      });
      return syncPromise;
    }

    function onSyncFailed(r) {
      if (r && r.status === 400 && r.body && r.body.error === "name_required") {
        mode = "writable";
        askName();
        paint();
        return;
      }
      mode = "retrywait";
      scheduleRetry(function () { sync(true); });
    }

    function indexByUid() {
      var out = { id: {}, note: {} };
      store.items.concat(store.global, store.replies).forEach(function (r) {
        out.id[r.uid] = r.id;
        if (r.noteId !== undefined) out.note[r.uid] = r.noteId;
      });
      return out;
    }

    function swapToken(attr, from, to) {
      var el = document.querySelector("[" + attr + '~="' + from + '"]');
      if (!el) return;
      var list = (el.getAttribute(attr) || "").split(/\s+/).filter(Boolean).map(function (t) { return t === from ? to : t; });
      el.setAttribute(attr, list.join(" "));
    }

    function onSynced(d, rev) {
      var before = indexByUid();
      mode = "writable";
      retryIdx = 0;
      knownVersion = d.version;
      var notice = "";
      if (d.me && d.me.renamed) {
        storeName(d.me.name);
        notice = "名字已被占用，已改为" + d.me.name;
      } else if (d.me && d.me.name && d.me.name !== myName) {
        storeName(d.me.name);
      }
      var data = normalize(d.data) || blank();
      if (rev === revision) {
        store = data;
        pending = false;
        claimFlag = false;
        saveLocal();
        dropOldKeys();
      } else {
        // 请求在途时用户又写了：只把服务发的编号与标记并到本地记录上，下一轮同步再拉别人的。
        var ids = d.ids || {};
        var marks = d.marks || {};
        store.items.concat(store.global, store.replies).forEach(function (r) {
          if (ids[r.uid]) r.id = ids[r.uid];
          if (marks[r.uid]) r.mark = marks[r.uid];
        });
        store.people = data.people;
        restoreDenied(d.denied || [], data);
        claimFlag = false;
        saveLocal();
        scheduleSync();
      }
      remapDom(before);
      (d.unanchored || []).forEach(function (uid) {
        var rec = store.items.filter(function (x) { return x.uid === uid; })[0];
        var el = rec && findEl(rec.id);
        if (el) dropToken(el, rec.id);
      });
      attachByAnchors(d.anchors, d.layout);
      if (d.denied && d.denied.length) notice = "只能修改或删除自己的批注，已恢复 " + d.denied.length + " 条";
      writeSlot();
      render();
      if (notice) flash(notice);
    }

    // 越权的改删被服务忽略：用响应里的记录覆盖本地对应记录（被删的放回来）。
    function restoreDenied(denied, data) {
      denied.forEach(function (x) {
        ["items", "global", "replies"].forEach(function (list) {
          var src = null;
          data[list].forEach(function (r) {
            if (r.uid === x.uid) src = r;
            (r.thread || []).forEach(function (m) {
              if (m.uid !== x.uid) return;
              var dst = store[list].filter(function (y) { return y.uid === r.uid; })[0];
              if (dst) dst.thread = (dst.thread || []).filter(function (n) { return n.uid !== m.uid; }).concat([m]);
            });
          });
          if (!src) return;
          store[list] = store[list].filter(function (y) { return y.uid !== x.uid; }).concat([src]);
        });
        store.deleted = store.deleted.filter(function (t) { return t.uid !== x.uid; });
      });
    }

    // 同步后服务改了编号：把页面里元素上的编号换成新的。
    function remapDom(before) {
      store.items.concat(store.global).forEach(function (r) {
        var old = before.id[r.uid];
        if (old && old !== r.id) swapToken("data-anno-user", old, r.id);
      });
      store.replies.forEach(function (r) {
        var old = before.note[r.uid];
        if (old && old !== r.noteId && r.noteId) swapToken("data-anno-id", old, r.noteId);
      });
    }

    // 版面哈希一致时，按服务给的序号把别人新写的批注、恢复的批注挂到元素上。
    function attachByAnchors(anchors, layout) {
      if (!anchors || !baseLayout || layout !== baseLayout) return;
      function byPos(p) { return document.querySelector('[data-anno-pos^="' + p + ':"]'); }
      store.items.forEach(function (it) {
        var p = anchors[it.id];
        if (p === undefined || p === null || findEl(it.id)) return;
        var el = byPos(p);
        if (el) addToken(el, it.id);
      });
      store.replies.forEach(function (r) {
        var p = r.noteId ? anchors[r.noteId] : null;
        if (p === undefined || p === null) return;
        var el = byPos(p);
        if (el && !el.getAttribute("data-anno-id")) el.setAttribute("data-anno-id", r.noteId);
      });
    }

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") poll();
    });

    // 页面关闭前把没写完的批注交给服务；本地存储的"有未写回"标记不因此清除，下次打开再同步一次。
    window.addEventListener("beforeunload", function () {
      if (LOCAL || !pending || mode !== "writable" || !nameOk()) return;
      try {
        var blob = new Blob([JSON.stringify(syncBody())], { type: "application/json" });
        navigator.sendBeacon(syncUrl(), blob);
      } catch (e) { /* 忽略 */ }
    });

    // 点"让 AI 调整"：先把没写完的批注同步进文件，再投递一次回调请求；服务端排队，等 AI 取走。
    function askNow() {
      if (!(askAi && mode === "writable")) return;
      var ready = pending ? sync() : Promise.resolve(true);
      ready.then(function (ok) {
        if (!ok) { flash("批注还没写进文件，暂不通知 AI"); return; }
        postJson(askUrl(), { client: clientId() }, 8000).then(function (r) {
          if (r.ok && r.body && r.body.ok) {
            askNote = r.body.alreadyQueued ? "已在排队，AI 会一并处理" : "已通知 AI，处理完会提示刷新";
            flash(askNote);
          } else {
            flash("通知失败，请稍后再试");
          }
          paint();
        }, function () { flash("通知失败，请稍后再试"); });
      });
    }

    /* ---------- 渲染批注气泡 ---------- */

    // data-anno-user 的值是以空格分隔的编号列表：一个元素可以挂多条用户批注。
    function findEl(id) { return document.querySelector('[data-anno-user~="' + id + '"]'); }
    function hostOf(el) { return VOID.test(el.tagName) && el.parentElement ? el.parentElement : el; }

    function tokensOf(el) { return (el.getAttribute("data-anno-user") || "").split(/\s+/).filter(Boolean); }

    function addToken(el, id) {
      var list = tokensOf(el);
      if (list.indexOf(id) < 0) list.push(id);
      el.setAttribute("data-anno-user", list.join(" "));
    }

    // 删批注只去掉自己的编号，别人挂在同一元素上的不动。
    function dropToken(el, id) {
      var list = tokensOf(el).filter(function (t) { return t !== id; });
      if (list.length) el.setAttribute("data-anno-user", list.join(" "));
      else el.removeAttribute("data-anno-user");
    }

    // 定位信息：服务发出的页面里每个元素带序号戳 data-anno-pos="序号:指纹"，取最近的带戳祖先；
    // 没有戳（不是经服务打开的）时页面自己数序号并按同一算法算指纹。
    function posOf(el) {
      var all = [CANVAS].concat(Array.prototype.filter.call(CANVAS.querySelectorAll("*"), function (n) {
        return !n.closest("[data-anno-rt]");
      }));
      return all.indexOf(el);
    }

    function anchorOf(el) {
      var s = el.closest("[data-anno-pos]");
      if (s) {
        var m = s.getAttribute("data-anno-pos").split(":");
        return { pos: parseInt(m[0], 10), fp: m[1] || "", layout: baseLayout };
      }
      return { pos: posOf(el), fp: fingerprint(el), layout: null };
    }

    function mkPin(kind, label, title) {
      var pin = document.createElement("button");
      pin.type = "button";
      pin.className = "anno-pin anno-pin--" + kind;
      pin.setAttribute("data-anno-rt", "");
      pin.setAttribute("aria-label", title ? title.slice(0, 80) : "批注");
      if (label) pin.textContent = label;
      else pin.innerHTML = ico(kind === "ask" ? "i-alert" : "i-message");
      return pin;
    }

    function attach(el, pin) {
      var host = hostOf(el);
      // 属性恒加（点图钉时靠它 closest 回宿主），但只有本来是 static 的才取值 "rel" 提升为
      // relative——图钉是 absolute 的，需要一个定位祖先。元素自己已是 absolute / relative /
      // fixed / sticky 时 MUST NOT 提升：[data-anno-host="rel"] { position: relative } 与作者的
      // 单 class 规则同权重且排在后面，提升了就会把绝对定位元素打回文档流、当场错位。
      // 同一元素挂多枚图钉时只在第一枚判定：此刻 host 可能已被上一枚提升成 relative，
      // 再判一次就会读到提升后的值、误判成"本来就不是 static"而把提升撤掉。
      if (host.getAttribute("data-anno-host") === null) {
        var pos = "static";
        try { pos = window.getComputedStyle(host).position || "static"; } catch (err) { pos = "static"; }
        host.setAttribute("data-anno-host", pos === "static" ? "rel" : "");
      }
      // 贴内侧，理由同 .anno-pin 的 top：外侧偏移会被 overflow 祖先裁掉。
      // 图钉宽度随标记变宽，水平偏移按前面图钉的实际宽度累加。
      var off = 2;
      Array.prototype.forEach.call(host.querySelectorAll(":scope > .anno-pin"), function (p) { off += p.offsetWidth + 3; });
      pin.style.right = off + "px";
      host.appendChild(pin);
    }

    function render() {
      Array.prototype.forEach.call(document.querySelectorAll(".anno-pin"), function (n) { n.remove(); });
      Array.prototype.forEach.call(document.querySelectorAll("[data-anno-host]"), function (n) { n.removeAttribute("data-anno-host"); });

      var states = noteStates(store.replies);
      Array.prototype.forEach.call(document.querySelectorAll("[data-anno]"), function (el) {
        var text = el.getAttribute("data-anno");
        if (!text) return;
        var kind = el.getAttribute("data-anno-kind") === "question" ? "ask" : "note";
        var pin = mkPin(kind, "", text);
        pin.setAttribute("data-anno-text", text);
        var nid = el.getAttribute("data-anno-id");
        if (nid) pin.setAttribute("data-anno-note-id", nid);
        // 用户回复过、AI 又回复了的说明，与用户批注同一口径变成"已处理"
        if (nid && states[nid] === true) pin.classList.add("anno-pin--answered");
        attach(el, pin);
      });

      store.items.forEach(function (it, i) {
        var el = findEl(it.id);
        if (!el) return;
        // 标记（张1）；没有标记的旧批注显示序号
        var pin = mkPin("user", it.mark || String(i + 1), it.text);
        if (!isPending(it)) pin.classList.add("anno-pin--answered");
        pin.setAttribute("data-anno-ref", it.id);
        pin.setAttribute("data-anno-text", it.text || "");
        attach(el, pin);
      });

      paint();
    }

    /* ---------- 浮层 ---------- */

    function place(el, anchor) {
      el.hidden = false;
      var r = anchor.getBoundingClientRect();
      var w = el.offsetWidth;
      var h = el.offsetHeight;
      var left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), Math.max(8, window.innerWidth - w - 8));
      var top = r.bottom + 8;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
      el.style.left = left + "px";
      el.style.top = top + "px";
    }

    document.addEventListener("mouseover", function (e) {
      var pin = e.target.closest && e.target.closest(".anno-pin");
      if (!pin) return;
      tip.textContent = pin.getAttribute("data-anno-text") || "";
      if (!tip.textContent) { tip.hidden = true; return; }
      place(tip, pin);
    });

    document.addEventListener("mouseout", function (e) {
      if (e.target.closest && e.target.closest(".anno-pin")) tip.hidden = true;
    });

    document.addEventListener("click", function (e) {
      if (!e.target || !e.target.closest) return;
      if (!nameTip.hidden && !e.target.closest(".anno-bar .anno-name") && !e.target.closest('.anno-bar [data-act="pick"]') &&
          !e.target.closest('.anno-bar [data-act="global"]') && !e.target.closest('.anno-pop [data-act="focus-name"]') &&
          !e.target.closest(".anno-pop [data-submit]")) {
        hideNameTip();
      }
      var pin = e.target.closest(".anno-pin");
      if (pin) {
        var ref = pin.getAttribute("data-anno-ref");
        if (ref) { e.preventDefault(); e.stopPropagation(); openThread("items", ref, pin); }
        else {
          var host = pin.closest("[data-anno-host]");
          var want = pin.getAttribute("data-anno-text") || "";
          var noteEl = null;
          if (host) {
            var cands = Array.prototype.slice.call(host.querySelectorAll("[data-anno]"));
            if (host.hasAttribute("data-anno")) cands.unshift(host);
            noteEl = cands.filter(function (n) { return n.getAttribute("data-anno") === want; })[0] || null;
          }
          if (noteEl) { e.preventDefault(); e.stopPropagation(); openNote(noteEl, pin); }
          else { tip.textContent = want; place(tip, pin); }
        }
        return;
      }
      if (!e.target.closest(".anno-pop") && !e.target.closest(".anno-bar")) pop.hidden = true;
    }, true);

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (picking) setPicking(false);
      pop.hidden = true;
      tip.hidden = true;
      hideNameTip();
    });

    function esc(s) {
      return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
      });
    }

    // 一条用户意见的状态只看对话最后一句是谁说的：AI 最后说话 = 已回复，否则待处理。
    // 与 preview.mjs 的 threadStatus 同一判据。
    function isPending(it) {
      var t = it.thread || [];
      var last = t[t.length - 1];
      return !(last && last.by === "ai");
    }

    function whoOf(m) {
      // 说话人：AI 的话标"AI"，其余一律是所属人的当前名字，没有署名的旧记录标"（未署名）"。
      return '<b class="anno-who">' + (m.by === "ai" ? "AI" : esc(nameOf(m))) + "</b>";
    }

    function noteStates(replies) {
      // 说明回复按 noteId 成串，每串最后一句是 AI 说的为 true（已处理）。按时间排序，不依赖数组顺序。
      var last = {};
      replies.slice().sort(function (a, b) { return String(a.at || "").localeCompare(String(b.at || "")); })
        .forEach(function (r) { last[r.noteId] = r.by === "ai"; });
      return last;
    }

    function tombstone(rec) {
      store.deleted.push({ uid: rec.uid, id: rec.id, mark: rec.mark, at: new Date().toISOString() });
    }

    function removeItem(list, id) {
      var it = store[list].filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      var el = list === "items" && findEl(id);
      if (el) dropToken(el, id);
      tombstone(it);
      store[list] = store[list].filter(function (x) { return x.id !== id; });
    }

    function rowButtons(m, editAttr, delAttr, delLabel) {
      if (!canEdit(m)) return "";
      return '<span class="row">' +
        '<button type="button" class="anno-btn anno-btn--ghost anno-btn--icon" ' + editAttr + '="' + esc(m.id) + '" aria-label="修改">' + ico("i-edit") + "</button>" +
        '<button type="button" class="anno-btn anno-btn--ghost anno-btn--icon" ' + delAttr + '="' + esc(m.id) + '" aria-label="' + delLabel + '">' + ico("i-x") + "</button></span>";
    }

    // 用户意见的对话浮层，元素批注（list = "items"）与全局反馈（list = "global"）共用：
    // 第一行是原话，下面是 AI 与别人、自己的往来，末尾追加。自己的话可改可删（本机预览可改删所有人的）；
    // 删原话 = 删整条批注。AI 的回复只由 preview.mjs reply 写入，页面上只读。
    function openThread(list, id, anchor) {
      var it = store[list].filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      var thread = it.thread || [];
      var head = (it.mark ? esc(it.mark) + " · " : "") + (list === "items" ? esc(it.screen || "本页") + " · " + esc(it.label || it.tag || "元素") : "全局反馈");
      var root = { id: "", uid: it.uid, by: "user", text: it.text, from: it.from };
      var rows = [root].concat(thread).map(function (m) {
        var mineRow = m.by !== "ai";
        return '<li class="anno-msg--' + (mineRow ? "me" : "ai") + '" data-rid="' + esc(m.id) + '"><p>' + whoOf(m) + esc(m.text) + "</p>" +
          (mineRow ? rowButtons(m, "data-medit", "data-mdel", m.id ? "删除" : "删除整条批注") : "") +
          "</li>";
      }).join("");
      pop.innerHTML =
        '<div class="anno-pop__head">' + head + " · " + (isPending(it) ? "待 AI 处理" : "AI 已回复") + "</div>" +
        (it.released ? '<p class="anno-note__text">界面已改掉 · ' + (it.released === "void" ? "已作废" : "已落实") + "</p>" : "") +
        '<ul class="anno-list">' + rows + "</ul>" +
        '<p class="anno-editing" data-role="editing-hint" hidden>' + ico("i-edit") + "正在修改上面高亮的那条</p>" +
        '<textarea data-role="text" placeholder="追加评论"></textarea>' +
        nameWarnHtml() +
        '<div class="anno-pop__row"><button type="button" class="anno-btn anno-btn--outline" data-role="close">关闭</button>' +
        '<button type="button" class="anno-btn anno-btn--outline" data-role="cancel-edit" hidden>放弃修改</button>' +
        '<button type="button" class="anno-btn" data-role="reply" data-submit>' + ico("i-message") + "追加</button></div>";
      var ta = pop.querySelector('[data-role="text"]');
      submitState();
      // null = 追加新评论；"" = 改原话；其余 = 改那一句。进出编辑态只走这一个函数，理由同 openNote。
      var editing = null;
      function setEditing(rid) {
        editing = rid;
        Array.prototype.forEach.call(pop.querySelectorAll(".anno-list li"), function (li) {
          li.classList.toggle("is-editing", rid !== null && li.getAttribute("data-rid") === rid);
        });
        pop.querySelector('[data-role="editing-hint"]').hidden = rid === null;
        pop.querySelector('[data-role="cancel-edit"]').hidden = rid === null;
        pop.querySelector('[data-role="reply"]').innerHTML = rid !== null ? ico("i-check") + "保存修改" : ico("i-message") + "追加";
        ta.placeholder = rid !== null ? "修改这一条" : "追加评论";
        if (rid === null) ta.value = "";
      }
      pop.querySelector('[data-role="reply"]').onclick = function () {
        var v = ta.value.trim();
        if (!ensureNameForSubmit()) return;
        pop.hidden = true;
        if (!v) return;
        var at = new Date().toISOString();
        if (editing === "") { it.text = v; it.editedAt = at; }
        else if (editing !== null) thread.forEach(function (m) { if (m.id === editing) { m.text = v; m.editedAt = at; } });
        else {
          var msg = { id: nextId(thread, "me"), uid: newUid(), by: "user", text: v, at: at, editedAt: at };
          stampLocal(msg, "thread");
          thread.push(msg);
          it.thread = thread;
        }
        persist();
      };
      pop.querySelector('[data-role="close"]').onclick = function () { pop.hidden = true; };
      pop.querySelector('[data-role="cancel-edit"]').onclick = function () { setEditing(null); ta.focus(); };
      Array.prototype.forEach.call(pop.querySelectorAll("[data-medit]"), function (b) {
        b.onclick = function () {
          var mid = b.getAttribute("data-medit");
          var cur = mid ? thread.filter(function (m) { return m.id === mid; })[0] : it;
          if (!cur) return;
          ta.value = cur.text || "";
          setEditing(mid);
          ta.focus();
        };
      });
      Array.prototype.forEach.call(pop.querySelectorAll("[data-mdel]"), function (b) {
        b.onclick = function () {
          var mid = b.getAttribute("data-mdel");
          pop.hidden = true;
          if (mid) {
            thread.filter(function (m) { return m.id === mid; }).forEach(tombstone);
            it.thread = thread.filter(function (m) { return m.id !== mid; });
          } else {
            removeItem(list, id);
          }
          persist();
        };
      });
      place(pop, anchor);
      ta.focus();
    }

    // 发号 MUST 同时看两处：DOM 里已挂的 data-anno-id，**以及已被回复引用过的 noteId**。
    // 只看 DOM 会在改稿后重新从 a1 发号——新片段没把 data-anno-id 抄过来时 DOM 里一个都
    // 没有，而 store.replies 里旧回复还引用着 a1，于是那条旧回复被挂到一条毫不相干的新
    // 说明上，页面照常打开、零报错，用户只会觉得"这条回复我没写过"。
    function nextAnnoId() {
      var used = [];
      Array.prototype.forEach.call(document.querySelectorAll("[data-anno-id]"), function (el) {
        used.push({ id: el.getAttribute("data-anno-id") });
      });
      store.replies.forEach(function (r) { used.push({ id: r.noteId }); });
      return nextId(used, "a");
    }

    function openNote(el, pin) {
      var noteText = el.getAttribute("data-anno") || "";
      var isQuestion = el.getAttribute("data-anno-kind") === "question";
      var nid = el.getAttribute("data-anno-id");
      var thread = nid ? store.replies.filter(function (r) { return r.noteId === nid; }) : [];
      // AI 的回复（by: "ai"，由 preview.mjs reply 写入）只读，不给改删入口
      var rows = thread.map(function (r) {
        if (r.by === "ai") return '<li class="anno-msg--ai" data-rid="' + esc(r.id) + '"><p>' + whoOf(r) + esc(r.text) + "</p></li>";
        return '<li class="anno-msg--me" data-rid="' + esc(r.id) + '"><p>' + whoOf(r) + esc(r.text) + "</p>" + rowButtons(r, "data-redit", "data-rdel", "删除") + "</li>";
      }).join("");
      pop.innerHTML =
        '<div class="anno-pop__head">' + esc(screenOf(el) || "本页") + " · " + esc(labelOf(el) || el.tagName.toLowerCase()) + (isQuestion ? " · 待你拍板" : "") + "</div>" +
        '<p class="anno-note__text">' + esc(noteText) + "</p>" +
        (rows ? '<ul class="anno-list">' + rows + "</ul>" : "") +
        '<p class="anno-editing" data-role="editing-hint" hidden>' + ico("i-edit") + '正在修改上面高亮的那条回复</p>' +
        '<textarea data-role="text" placeholder="' + (isQuestion ? "写下你的答复" : "对这条说明的意见") + '"></textarea>' +
        nameWarnHtml() +
        '<div class="anno-pop__row"><button type="button" class="anno-btn anno-btn--outline" data-role="close">关闭</button>' +
        '<button type="button" class="anno-btn anno-btn--outline" data-role="cancel-edit" hidden>放弃修改</button>' +
        '<button type="button" class="anno-btn" data-role="reply" data-submit>' + ico("i-message") + "回复</button></div>";
      var ta = pop.querySelector('[data-role="text"]');
      submitState();
      var editing = null;
      // 进出编辑态 MUST 走这一个函数。此前编辑只改了提交按钮的文案，被编辑的那条仍原样
      // 列在上面、也没有退出的出口，于是"改第几条"和"是不是在改"都看不出，用户以为
      // 自己在新增第二条回复。
      function setEditing(rid) {
        editing = rid;
        var hint = pop.querySelector('[data-role="editing-hint"]');
        var cancel = pop.querySelector('[data-role="cancel-edit"]');
        var submit = pop.querySelector('[data-role="reply"]');
        Array.prototype.forEach.call(pop.querySelectorAll(".anno-list li"), function (li) {
          li.classList.toggle("is-editing", !!rid && li.getAttribute("data-rid") === rid);
        });
        if (hint) hint.hidden = !rid;
        if (cancel) cancel.hidden = !rid;
        submit.innerHTML = rid ? ico("i-check") + "保存修改" : ico("i-message") + "回复";
        ta.placeholder = rid ? "修改这条回复" : (isQuestion ? "写下你的答复" : "对这条说明的意见");
        if (!rid) ta.value = "";
      }
      pop.querySelector('[data-role="reply"]').onclick = function () {
        var v = ta.value.trim();
        if (!ensureNameForSubmit()) return;
        pop.hidden = true;
        if (!v) return;
        var at = new Date().toISOString();
        if (editing) {
          store.replies.forEach(function (r) {
            if (r.id === editing) { r.text = v; r.editedAt = at; }
          });
          persist();
          return;
        }
        var uid = newUid();
        if (!nid) {
          // 经服务打开时先用临时编号，同步响应里换成服务发的 a<n>
          nid = LOCAL ? nextAnnoId() : "t" + uid;
          el.setAttribute("data-anno-id", nid);
          pin.setAttribute("data-anno-note-id", nid);
        }
        var rec = {
          id: newId("replies", "r", uid), uid: uid, noteId: nid, noteText: noteText,
          noteKind: isQuestion ? "question" : "note", screen: screenOf(el),
          label: labelOf(el), tag: el.tagName.toLowerCase(), by: "user", text: v,
          at: at, editedAt: at, noteAnchor: anchorOf(el)
        };
        stampLocal(rec, "replies");
        store.replies.push(rec);
        persist();
      };
      pop.querySelector('[data-role="close"]').onclick = function () { pop.hidden = true; };
      pop.querySelector('[data-role="cancel-edit"]').onclick = function () { setEditing(null); ta.focus(); };
      Array.prototype.forEach.call(pop.querySelectorAll("[data-rdel]"), function (b) {
        b.onclick = function () {
          store.replies.filter(function (r) { return r.id === b.getAttribute("data-rdel"); }).forEach(tombstone);
          store.replies = store.replies.filter(function (r) { return r.id !== b.getAttribute("data-rdel"); });
          pop.hidden = true;
          persist();
        };
      });
      Array.prototype.forEach.call(pop.querySelectorAll("[data-redit]"), function (b) {
        b.onclick = function () {
          var rid = b.getAttribute("data-redit");
          var cur = store.replies.filter(function (r) { return r.id === rid; })[0];
          if (!cur) return;
          ta.value = cur.text;
          setEditing(rid);
          ta.focus();
        };
      });
      place(pop, pin);
      ta.focus();
    }

    function openGlobal() {
      var lost = store.items.filter(function (it) { return !findEl(it.id); });
      // 每条带状态（与图钉同色的小圆点），点对话图标进 openThread；行尾删除保留（删原话的另一个入口）
      function row(list, it, tag, delAttr) {
        var del = canEdit(it)
          ? '<button type="button" class="anno-btn anno-btn--ghost anno-btn--icon" ' + delAttr + '="' + esc(it.id) + '" aria-label="删除">' + ico("i-x") + "</button>"
          : "";
        return '<li><span class="anno-dot' + (isPending(it) ? "" : " anno-dot--answered") + '"></span><p><small>' + (it.mark ? esc(it.mark) + " · " : "") + tag + (isPending(it) ? "待 AI 处理" : "AI 已回复") + "</small><br />" + esc(it.text) + '</p><span class="row">' +
          '<button type="button" class="anno-btn anno-btn--ghost anno-btn--icon" data-open="' + list + ":" + esc(it.id) + '" aria-label="查看对话">' + ico("i-message") + "</button>" +
          del + "</span></li>";
      }
      var rows = store.global.map(function (g) { return row("global", g, "", "data-del"); }).join("");
      var lostRows = lost.map(function (it) {
        var why = it.released ? (it.released === "void" ? "已作废" : "已落实") : (it.unanchored ? "未挂上锚点" : "失联");
        return row("items", it, why + " · " + esc(it.screen || "") + " · " + esc(it.label || "") + " · ", "data-drop");
      }).join("");
      pop.innerHTML =
        '<div class="anno-pop__head">全局反馈（针对整份原型）</div>' +
        (rows ? '<ul class="anno-list">' + rows + "</ul>" : "") +
        '<textarea data-role="text" placeholder="写下对整份原型的意见"></textarea>' +
        nameWarnHtml() +
        '<div class="anno-pop__row"><button type="button" class="anno-btn anno-btn--outline" data-role="close">关闭</button>' +
        '<button type="button" class="anno-btn" data-role="add" data-submit>' + ico("i-plus") + "添加</button></div>" +
        (lostRows
          ? '<div class="anno-pop__head" style="margin-top:14px">界面已改掉的元素批注</div><ul class="anno-list">' + lostRows + "</ul>"
          : "");
      var ta = pop.querySelector('[data-role="text"]');
      submitState();
      Array.prototype.forEach.call(pop.querySelectorAll("[data-open]"), function (b) {
        b.onclick = function () {
          var ref = b.getAttribute("data-open").split(":");
          openThread(ref[0], ref[1], bar.querySelector('[data-act="global"]'));
        };
      });
      pop.querySelector('[data-role="add"]').onclick = function () {
        var v = ta.value.trim();
        if (!ensureNameForSubmit()) return;
        if (!v) return;
        var uid = newUid();
        var at = new Date().toISOString();
        var rec = { id: newId("global", "g", uid), uid: uid, text: v, at: at, editedAt: at };
        stampLocal(rec, "global");
        store.global.push(rec);
        pop.hidden = true;
        persist();
      };
      pop.querySelector('[data-role="close"]').onclick = function () { pop.hidden = true; };
      Array.prototype.forEach.call(pop.querySelectorAll("[data-del]"), function (b) {
        b.onclick = function () {
          removeItem("global", b.getAttribute("data-del"));
          pop.hidden = true;
          persist();
        };
      });
      Array.prototype.forEach.call(pop.querySelectorAll("[data-drop]"), function (b) {
        b.onclick = function () {
          removeItem("items", b.getAttribute("data-drop"));
          pop.hidden = true;
          persist();
        };
      });
      place(pop, bar.querySelector('[data-act="global"]'));
      if (!nameOk()) askName();
      else ta.focus();
    }

    /* ---------- 拾取模式 ---------- */

    function setPicking(on) {
      picking = on;
      var btn = bar.querySelector('[data-act="pick"]');
      btn.setAttribute("aria-pressed", String(on));
      btn.innerHTML = on ? ico("i-x") + "点选元素…（Esc 退出）" : ico("i-plus") + "加注释";
      if (on) moveCursor();
      cursor.hidden = !on;
      if (on) document.documentElement.setAttribute("data-anno-picking", "");
      else {
        document.documentElement.removeAttribute("data-anno-picking");
        clearHit();
      }
    }

    function clearHit() {
      Array.prototype.forEach.call(document.querySelectorAll("[data-anno-hit]"), function (n) { n.removeAttribute("data-anno-hit"); });
    }

    // 始终记录指针位置：进入拾取模式时鼠标往往停在刚点过的按钮上，不会立刻产生
    // mousemove，光标气泡就会停在上一次的位置直到鼠标移动——所以要拿它先摆正。
    var ptrX = 0;
    var ptrY = 0;

    document.addEventListener("mousemove", function (e) {
      ptrX = e.clientX;
      ptrY = e.clientY;
      if (!picking) return;
      moveCursor();
    });

    function moveCursor() {
      cursor.style.left = ptrX + "px";
      cursor.style.top = ptrY + "px";
    }

    CANVAS.addEventListener("mouseover", function (e) {
      if (!picking) return;
      clearHit();
      var el = e.target;
      if (el && el.nodeType === 1 && !el.closest("[data-anno-rt]")) el.setAttribute("data-anno-hit", "");
    });

    CANVAS.addEventListener("click", function (e) {
      if (!picking) return;
      // 图钉以外的框架运行时界面（工具栏、弹窗、目录）放行自己的点击，不当批注对象：画布退回 body 时它们也在画布里。
      // 图钉走下面的拦截分支：拦掉事件、不冒泡到宿主、不新建批注。
      if (e.target && e.target.nodeType === 1 && e.target.closest("[data-anno-rt]") && !e.target.closest(".anno-pin")) return;
      e.preventDefault();
      e.stopPropagation();
      var el = e.target;
      if (!el || el.nodeType !== 1 || el.closest(".anno-pin")) return;
      setPicking(false);
      openOrNewNote(el);
    }, true);

    function screenOf(el) { return screenName(el.closest(".device-wrap")); }

    function labelOf(el) {
      var t = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!t && el.value) t = String(el.value);
      if (!t) t = el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
      return t.slice(0, 60);
    }

    // 结构路径只作辅助线索；定位以元素上的 data-anno-user 为准。
    function pathOf(el) {
      var parts = [];
      var node = el;
      while (node && node.nodeType === 1 && node !== CANVAS && parts.length < 6) {
        var seg = node.tagName.toLowerCase();
        if (node.id) { parts.unshift("#" + node.id); break; }
        var cls = String(node.className || "").trim().split(/\s+/).filter(function (c) {
          return c && c.indexOf("anno-") !== 0;
        })[0];
        if (cls) seg += "." + cls;
        var p = node.parentElement;
        if (p) {
          var same = Array.prototype.filter.call(p.children, function (n) { return n.tagName === node.tagName; });
          if (same.length > 1) seg += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
        }
        parts.unshift(seg);
        node = node.parentElement;
      }
      return parts.join(" > ");
    }

    // 元素上已有用户批注时打开最早那条，在它下面追加评论；没有才新建。
    function openOrNewNote(el) {
      var target = el.closest("[data-anno-pos]") || el;
      var ids = tokensOf(target);
      var first = store.items.filter(function (it) { return ids.indexOf(it.id) >= 0; })
        .sort(function (a, b) {
          // 缺 at 的条目视为最晚，不抢到最前
          return String(a.at || "\uffff").localeCompare(String(b.at || "\uffff"));
        })[0];
      if (first) openThread("items", first.id, el);
      else newNote(el);
    }

    function newNote(el) {
      // 没有序号戳的元素（运行时生成的）挂到最近的带戳祖先上，标签名与可见文字仍记被点中的那个。
      var target = el.closest("[data-anno-pos]") || el;
      var outer = target !== el;
      pop.innerHTML =
        '<div class="anno-pop__head">' + esc(screenOf(el) || "本页") + " · " + esc(labelOf(el) || el.tagName.toLowerCase()) + (outer ? "（批注会挂在外层元素上）" : "") + "</div>" +
        '<textarea data-role="text" placeholder="对这个元素的意见"></textarea>' +
        nameWarnHtml() +
        '<div class="anno-pop__row"><button type="button" class="anno-btn anno-btn--outline" data-role="close">取消</button>' +
        '<button type="button" class="anno-btn" data-role="ok" data-submit>保存</button></div>';
      var ta = pop.querySelector('[data-role="text"]');
      submitState();
      pop.querySelector('[data-role="ok"]').onclick = function () {
        var v = ta.value.trim();
        if (!ensureNameForSubmit()) return;
        pop.hidden = true;
        if (!v) return;
        var uid = newUid();
        var at = new Date().toISOString();
        var rec = {
          id: newId("items", "u", uid),
          uid: uid,
          screen: screenOf(el),
          tag: el.tagName.toLowerCase(),
          label: labelOf(el),
          path: pathOf(el),
          text: v,
          at: at,
          editedAt: at,
          anchor: anchorOf(target)
        };
        stampLocal(rec, "items");
        addToken(target, rec.id);
        store.items.push(rec);
        persist();
      };
      pop.querySelector('[data-role="close"]').onclick = function () { pop.hidden = true; };
      place(pop, el);
      ta.focus();
    }

    /* ---------- 屏目录：右上角常驻按钮，点开列出每一屏，点一项滚过去 ---------- */

    // 目录是查看用的运行时界面：节点带 data-anno-rt，保存与副本时整个剥掉；落点高亮的属性由 serialize() 去掉。
    // 屏少于两个时不建；单屏 / 分屏切换、上一屏 / 下一屏与 data-goto 跳屏随目录一起，屏少于两个时同样没有。
    var navWraps = Array.prototype.slice.call(CANVAS.querySelectorAll(".device-wrap"));
    var nav = null;
    var navBtn = null;
    var navList = null;
    var navItems = [];
    var navFlashTimer = 0;
    var navAnim = null;
    var NAV_ANIM = 300;
    // 原生的整页滚动；navTakeOver 包装 window.scrollTo 之后，框架自己滚页面只走它。
    var navNativeScrollTo = window.scrollTo;
    // 单屏模式：ssOn 为真时只显示第 ssCur 屏（根元素带 data-anno-single，那一屏带 data-anno-cur，两者由 serialize() 去掉）。
    var ssOn = false;
    var ssCur = 0;
    var ssBtn = null;
    var ssPrevBtn = null;
    var ssNextBtn = null;
    var ssStyle = null;
    // 记住上次的模式：同一浏览器、同一页面地址。
    var SS_KEY = "prd-anno-view@1:" + PAGE;
    // data-goto 刚跳到的那一屏：同一次点击里原型脚本再把这一屏滚进视口（scrollIntoView）时不再滚第二次。
    var gotoWrap = null;

    // 一屏的屏名：该屏左上角 .device-name 的文字，去首尾空白；没有屏或没有屏名给空串。批注记的所在屏与目录共用它。
    function screenName(wrap) {
      var el = wrap && wrap.querySelector(".device-name");
      return el ? el.textContent.trim() : "";
    }

    // 列表项的屏名，空名写"第 N 屏"。返回纯文本，调用方只用 textContent 写。
    function navLabel(wrap, i) {
      return screenName(wrap) || "第 " + (i + 1) + " 屏";
    }

    // 顶部被框架界面占住到哪儿（视口坐标）：工具栏，加上展开时的设计说明面板。两者都是 sticky：
    // stuck 为真时按滚动后停住的位置（CSS 的 top 加自身高度）算，滚动落点用它；否则按当前位置算。
    function navInset(stuck) {
      var y = 0;
      [bar, document.getElementById("proto-notes-panel")].forEach(function (el) {
        if (!el || el.hidden) return;
        var b = stuck
          ? (parseFloat(window.getComputedStyle(el).top) || 0) + el.offsetHeight
          : el.getBoundingClientRect().bottom;
        if (b > y) y = b;
      });
      return y;
    }

    // 当前屏按阅读线判：阅读线 = 顶部遮挡下沿 inset + (视口高 viewH − inset) / 3。屏名上沿不低于阅读线的屏里
    // 取上沿最大（最靠下）的那一行，同一行（上沿相差不超过 2px）取最左；没有屏越过阅读线时取第 1 屏。
    // boxes[i] 是第 i 屏的 { nameTop, left }（视口坐标）。上一屏底部还露在顶部时，越过阅读线的下一屏已算当前。
    function navCurrent(boxes, inset, viewH) {
      var line = inset + (viewH - inset) / 3;
      var best = -1;
      boxes.forEach(function (b, i) {
        if (b.nameTop > line) return;
        if (best < 0) { best = i; return; }
        var dy = b.nameTop - boxes[best].nameTop;
        if (dy > 2 || (dy >= -2 && b.left < boxes[best].left)) best = i;
      });
      return best < 0 ? 0 : best;
    }

    // 当前屏序号（从 0 起），按页面实际几何走 navCurrent；dy 给出时按再往下滚 dy 之后的位置算（纵向）。单屏下是正在显示的那一屏。
    function navNow(dy) {
      if (ssOn) return ssCur;
      var boxes = navWraps.map(function (w) {
        var r = w.getBoundingClientRect();
        var name = w.querySelector(".device-name");
        return { left: r.left, nameTop: (name ? name.getBoundingClientRect().top : r.top) - (dy || 0) };
      });
      return navCurrent(boxes, navInset(false), window.innerHeight);
    }

    function navMark() {
      var cur = navNow();
      navItems.forEach(function (b, i) {
        if (i === cur) b.setAttribute("aria-current", "true");
        else b.removeAttribute("aria-current");
      });
    }

    // 按钮贴在工具栏与展开的设计说明面板下方；两者高度会变（横幅、换行、面板开合），每次重算。
    // 面板很长时下沿可能在视口外，按钮至多压到视口底部上方 16px，不掉出视口。
    // 列表默认在按钮下方展开；下方放不下 120px、上方更宽时改在按钮上方展开，高度取按钮上沿到工具栏下沿
    // 再各让出 6px 与 8px 的空间。设计说明面板层级低于目录，向上展开时列表盖在面板上。
    function navPlace() {
      if (!nav) return;
      var top = Math.min(navInset(false) + 8, window.innerHeight - navBtn.offsetHeight - 16);
      var below = window.innerHeight - top - 56;
      var above = top - 6 - ((bar && !bar.hidden ? bar.getBoundingClientRect().bottom : 0) + 8);
      var up = below < 120 && above > below;
      nav.style.top = top + "px";
      navList.className = up ? "anno-nav__list anno-nav__list--up" : "anno-nav__list";
      navList.style.maxHeight = Math.max(120, up ? above : below) + "px";
    }

    function navOpen(on) {
      navList.hidden = !on;
      navBtn.setAttribute("aria-expanded", String(on));
      if (on) navMark();
    }

    // 整页平滑滚动（目录跳屏、后退、前进，以及 navTakeOver 接管的原型脚本滚动）：requestAnimationFrame 逐帧滚 x 与 y，
    // ease-out，时长随距离、至多 300ms；浏览器原生的平滑滚动速度不可控，不用。从此刻位置起滚到 (x, y)（先按页面可滚范围
    // 收住），在途的动画被取代。screen 是记录里这个位置算哪一屏，缺省按目标位置的阅读线算。
    // 用户偏好减少动效时直接跳到位。用户自己滚动（见 buildNav 里的监听）时 navStop 立即停下。
    function navScroll(x, y, screen) {
      navStop();
      x = navClamp(x, "Width");
      y = navClamp(y, "Height");
      var x0 = window.pageXOffset;
      var y0 = window.pageYOffset;
      if (screen === undefined) screen = navNow(y - y0);
      var dist = Math.max(Math.abs(x - x0), Math.abs(y - y0));
      var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce || dist < 2) { navJumpTo(x, y); return; }
      var dur = Math.min(NAV_ANIM, 120 + dist / 8);
      var t0 = -1;
      var a = navAnim = { x: x, y: y, screen: screen, raf: 0 };
      function frame(now) {
        if (navAnim !== a) return;
        if (t0 < 0) t0 = now;
        var p = Math.min(1, (now - t0) / dur);
        var k = 1 - Math.pow(1 - p, 3);
        navJumpTo(x0 + (x - x0) * k, y0 + (y - y0) * k);
        if (p < 1) a.raf = window.requestAnimationFrame(frame);
        else navAnim = null;
      }
      a.raf = window.requestAnimationFrame(frame);
    }

    // 原生整页滚动一步到位。写明 instant：页面 CSS 设了 scroll-behavior: smooth 时，不写会被拉成速度不可控的原生平滑；
    // 不认 instant 的旧浏览器会抛 TypeError，退回数字参数。
    function navJumpTo(x, y) {
      try { navNativeScrollTo.call(window, { left: x, top: y, behavior: "instant" }); }
      catch (e) { navNativeScrollTo.call(window, x, y); }
    }

    function navStop() {
      if (!navAnim) return;
      window.cancelAnimationFrame(navAnim.raf);
      navAnim = null;
    }

    // 把整页滚动位置收在可滚范围 [0, 内容尺寸 − 可视尺寸] 内；dim 是 "Width"（横向）或 "Height"（纵向）。
    function navClamp(v, dim) {
      var root = document.scrollingElement || document.documentElement;
      return Math.max(0, Math.min(v, root["scroll" + dim] - root["client" + dim]));
    }

    // 逻辑上的此刻位置：框架动画进行中取动画目标。
    function navPos() {
      return navAnim ? { x: navAnim.x, y: navAnim.y } : { x: window.pageXOffset, y: window.pageYOffset };
    }

    // n 是内容溢出的滚动容器（不是整页）。
    function navScroller(n) {
      var s = window.getComputedStyle(n);
      return /(auto|scroll|hidden|overlay)/.test(s.overflowX + " " + s.overflowY) &&
        (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth);
    }

    // el 或它的祖先是内容溢出的滚动容器：焦点在这里时滚动类按键滚的是它，不是整页。
    function navInScroller(el) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (navScroller(n)) return true;
      }
      return false;
    }

    // 元素随整页滚动：它与祖先都不是 fixed，且祖先里没有内容溢出的滚动容器（最近的可滚动祖先是整页）。
    function navOnPage(el) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (window.getComputedStyle(n).position === "fixed") return false;
        if (n !== el && navScroller(n)) return false;
      }
      return true;
    }

    // scrollIntoView 一条轴上要滚多少：元素在视口里占 [a, b]，视口长 size，mode 是 start / center / end / nearest。
    // nearest：已整个看得见或两头都超出视口时不动；否则放得下就对齐露在外面的那头，放不下就对齐另一头。
    // 起始一侧计入目标的 scroll-margin（margin）与根元素的 scroll-padding（pad）：元素上沿外扩 margin，
    // 可视区从 pad 处开始；另一侧的两项不计。
    function navAlign(a, b, size, mode, margin, pad) {
      a -= margin + pad;
      b -= pad;
      size -= pad;
      if (mode === "start") return a;
      if (mode === "end") return b - size;
      if (mode === "center") return (a + b - size) / 2;
      if ((a >= 0 && b <= size) || (a < 0 && b > size)) return 0;
      return (a < 0) === (b - a <= size) ? a : b - size;
    }

    // 接管原型脚本里要求平滑滚动的整页滚动：window.scrollTo / scroll / scrollBy 与 Element.prototype.scrollIntoView 带
    // behavior: "smooth" 时改走 navScroll，与框架自己的滚动同一时长、曲线、打断与减少动效规则；原型点按钮跳屏也就照常
    // 被点击检测记成一步。其余调用（behavior 缺省、auto、instant，数字参数，目标没有布局盒、在内部滚动容器里或 fixed）
    // 原样交给原生；根元素自身的 scrollTo（document.documentElement / scrollingElement）不接管。
    // 接管的动画逐帧一步到位地滚，浏览器的 scrollend 可能在途中多次触发。
    // scrollIntoView 另有两条先于上面的规则：同一次点击里 data-goto 已跳到某屏，原型脚本再把这一屏里随整页滚动的元素
    // 滚进视口时什么都不做（只滑一次）；单屏下目标元素在另一屏、且不在那一屏的内部滚动容器里（ssInBox）时换到那一屏
    // （任何 behavior），与分屏只接管整页滚动同一口径——定时把另一屏的聊天区滚到底这类调用不换屏；在本屏时照上面处理。
    function navTakeOver() {
      var nativeBy = window.scrollBy;
      var nativeScroll = window.scroll;
      var nativeIntoView = Element.prototype.scrollIntoView;
      function smooth(o) { return !!o && typeof o === "object" && o.behavior === "smooth"; }
      // scrollTo 与它的别名 scroll 同一处理，各自回落到自己的原生函数。
      function to(native) {
        return function (o) {
          if (!smooth(o)) return native.apply(window, arguments);
          var at = navPos();
          navScroll(o.left === undefined ? at.x : Number(o.left), o.top === undefined ? at.y : Number(o.top));
        };
      }
      window.scrollTo = to(navNativeScrollTo);
      window.scroll = to(nativeScroll);
      window.scrollBy = function (o) {
        if (!smooth(o)) return nativeBy.apply(window, arguments);
        var at = navPos();
        navScroll(at.x + (Number(o.left) || 0), at.y + (Number(o.top) || 0));
      };
      // 没有布局盒（display: none 之类，矩形宽高都是 0）的元素交给原生：算不出落点。
      Element.prototype.scrollIntoView = function (o) {
        if (gotoWrap && gotoWrap.contains(this) && navOnPage(this)) return;
        if (ssOn) {
          var j = navWrapOf(this);
          if (j >= 0 && j !== ssCur && !ssInBox(this)) { ssGo(j); return; }
        }
        var r = this.getBoundingClientRect();
        if (!smooth(o) || (!r.width && !r.height) || !navOnPage(this)) return nativeIntoView.apply(this, arguments);
        var root = document.scrollingElement || document.documentElement;
        var es = window.getComputedStyle(this);
        var rs = window.getComputedStyle(root);
        var px = function (v) { return parseFloat(v) || 0; };
        navScroll(window.pageXOffset + navAlign(r.left, r.right, root.clientWidth, o.inline || "nearest", px(es.scrollMarginLeft), px(rs.scrollPaddingLeft)),
          window.pageYOffset + navAlign(r.top, r.bottom, root.clientHeight, o.block || "start", px(es.scrollMarginTop), px(rs.scrollPaddingTop)));
      };
    }

    // 分屏下第 i 屏的落点：屏名停在顶部框架界面下沿再往下 12px（先按页面可滚范围收住）。
    function navScreenY(i) {
      var head = navWraps[i].querySelector(".device-name") || navWraps[i];
      return navClamp(window.pageYOffset + head.getBoundingClientRect().top - navInset(true) - 12, "Height");
    }

    // 跳到第 i 屏（目录项、data-goto）。src 给出时，记下的这一步的来源屏取它（data-goto 按钮所在的屏）。单屏下换屏。
    function navJump(i, src) {
      if (ssOn) { navOpen(false); ssGo(i); return; }
      var wrap = navWraps[i];
      var to = navScreenY(i);
      histSettle();
      var from = histStep();
      if (src !== undefined) from.screen = src;
      // 与点原型同一判据：滚到目标后阅读线所在的屏变了才记；位置基本不动也不记。
      // from 在动画进行中是动画目标，按它与目标各自的位置算。
      if (Math.abs(to - from.y) >= 2 && navNow(to - window.pageYOffset) !== navNow(from.y - window.pageYOffset)) histRecord(from);
      navOpen(false);
      navScroll(from.x, to, i);
      navWraps.forEach(function (w) { w.removeAttribute("data-anno-flash"); });
      wrap.setAttribute("data-anno-flash", "");
      window.clearTimeout(navFlashTimer);
      navFlashTimer = window.setTimeout(function () { wrap.removeAttribute("data-anno-flash"); }, 1500);
    }

    /* 后退 / 前进：目录按钮左边两个按钮，回到跳屏之前停留的滚动位置 */

    // 一步 = 跳屏之前的 { x, y, screen }：滚动位置与来源屏序号（提示「后退到：…」用它）。记录只在本页内存里，刷新即清空。
    // 单屏下一步只有 { screen }：每次换屏记一步，不做点击检测；后退 / 前进在单屏下换屏，在分屏下回到记下的位置，
    // 单屏记的步没有位置，回到那一屏的落点（navScreenY）。
    // 记一步的两条路：点目录项且按目标位置算当前屏会变（navJump，先结算在途的点击检测）；在原型页面上点击（框架自身界面
    // [data-anno-rt] 除外）之后页面滚到了另一屏。点击时在捕获阶段记下点击前的位置，原型自己的点击处理还没动滚动条；
    // 来源屏取点击目标所在的屏，点在屏外时取当前屏——一行排多屏时当前屏是该行最左那屏，不一定是点的那屏。
    // 1.5 秒内要有滚动，滚动停 150ms 算停下（平滑滚动要等它滚完），到 1.5 秒还在滚就按那一刻判；
    // 停下时当前屏（navNow）与点击时不同才记。新的点击先结算上一次。点击后用户自己接手滚动（滚轮、触屏、
    // 滚动类按键、按住页面滚动条），这次点击作废。没有点击的滚动一律不记。
    // 后退 / 前进的按钮与目录项在 [data-anno-rt] 里，点它们不起检测，并先结算在途的检测：它们的动画开始时没有
    // 在途的检测，动画的滚动不会被记成一步。原型脚本被接管的平滑滚动（navTakeOver）发生在点击检测里，照常按跳屏判。
    // 动画中点原型：先让动画直接到位，点击前位置就是动画的目标，不记半路。
    // 动画中再点后退 / 前进 / 目录项：此刻的位置按动画目标记（histStep），新动画从半路接着滚。
    var HIST_MAX = 50;
    var HIST_WAIT = 1500;
    var HIST_QUIET = 150;
    var histBack = [];
    var histFwd = [];
    var histBackBtn = null;
    var histFwdBtn = null;
    var histClick = null;
    var SCROLL_KEYS = ["PageUp", "PageDown", "End", "Home", " ", "ArrowUp", "ArrowDown"];

    // 此刻的位置；框架动画进行中取动画的目标。
    function histStep() {
      if (ssOn) return { screen: ssCur };
      if (navAnim) return { x: navAnim.x, y: navAnim.y, screen: navAnim.screen };
      return { x: window.pageXOffset, y: window.pageYOffset, screen: navNow() };
    }

    function histPush(stack, step) {
      stack.push(step);
      if (stack.length > HIST_MAX) stack.shift();
    }

    // 新的一步进后退记录，前进记录清空。
    function histRecord(step) {
      histPush(histBack, step);
      histFwd.length = 0;
      histPaint();
    }

    // 两个按钮的可用状态与提示；提示只写进 title，屏名按纯文本。
    // 单屏下就是当前屏的步不算可去的步（histGo 会跳过它们），提示与可用状态同此。
    function histPaint() {
      [[histBackBtn, histBack, "后退到："], [histFwdBtn, histFwd, "前进到："]].forEach(function (p) {
        var top = null;
        for (var k = p[1].length - 1; k >= 0 && !top; k -= 1) if (!ssOn || p[1][k].screen !== ssCur) top = p[1][k];
        p[0].disabled = !top;
        p[0].title = top ? p[2] + navLabel(navWraps[top.screen], top.screen) : "";
      });
    }

    // 作废在途的点击检测。
    function histDrop() {
      if (!histClick) return;
      window.clearTimeout(histClick.wait);
      window.clearTimeout(histClick.quiet);
      histClick = null;
    }

    // 结算在途的点击检测：滚过且当前屏变了，记点击前的位置为一步。
    function histSettle() {
      var c = histClick;
      histDrop();
      if (c && c.moved && navNow(navPos().y - window.pageYOffset) !== c.now) histRecord(c.from);
    }

    // target：点击目标（元素）。
    function histWatch(target) {
      if (navAnim) {
        var to = navAnim;
        navStop();
        navJumpTo(to.x, to.y);
      }
      histSettle();
      var from = histStep();
      var now = from.screen;
      var wrap = target && target.closest(".device-wrap");
      var i = wrap ? navWraps.indexOf(wrap) : -1;
      if (i >= 0) from.screen = i;
      histClick = { from: from, now: now, moved: false, quiet: 0 };
      histClick.wait = window.setTimeout(histSettle, HIST_WAIT);
    }

    // from 栈顶是要去的位置，此刻的位置进 to 栈。
    // 先结算在途的点击检测（与目录项同口径）：刚跳完、滚动还没停够 150ms 就点后退，那一步也在。
    // 单屏下栈顶的步就是当前屏时（分屏下记的步落在同一屏）丢掉它，取下一步，不空转一次。
    function histGo(from, to) {
      histSettle();
      while (ssOn && from.length && from[from.length - 1].screen === ssCur) from.pop();
      var step = from.pop();
      if (!step) { histPaint(); return; }
      histPush(to, histStep());
      if (ssOn) ssShow(step.screen);
      else if (step.y === undefined) navScroll(window.pageXOffset, navScreenY(step.screen), step.screen);
      else navScroll(step.x, step.y, step.screen);
      histPaint();
    }


    /* 单屏演示：一次只显示一屏，点 data-goto、目录、后退 / 前进、上一屏 / 下一屏、左右方向键换屏；Esc 或切换按钮回到分屏 */

    // 名字与 name 相同的第一屏的序号，找不到给 -1。屏名的读法同目录（screenName），与 preview.mjs screens 打印的屏名一致。
    function navIndexOf(name) {
      for (var i = 0; i < navWraps.length; i += 1) if (screenName(navWraps[i]) === name) return i;
      return -1;
    }

    // el 所在屏的序号，不在任何屏里给 -1。
    function navWrapOf(el) {
      var w = el && el.nodeType === 1 ? el.closest(".device-wrap") : null;
      return w ? navWraps.indexOf(w) : -1;
    }

    // 焦点在输入框等可编辑元素上：按键是在打字。
    function navEditable(t) {
      return !!t && t.nodeType === 1 && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    }

    // 把这一屏切到状态 st（空串回默认态），屏注解区的状态按钮随之标出当前态；做法同 SCREEN-SCRIPT 的 [data-state] hook。
    function navState(wrap, st) {
      var scr = wrap.querySelector(".screen");
      if (!scr || !window.setScreenState) return;
      window.setScreenState(scr, st);
      Array.prototype.forEach.call(wrap.querySelectorAll("[data-state]"), function (b) {
        if (b.closest(".screen-notes__acts")) b.setAttribute("aria-pressed", String(b.getAttribute("data-state") === st));
      });
    }

    // 跳到第 i 屏（data-goto 与 gotoScreen 共用）：src 是来源屏，小于 0 时取当前屏；目标就是来源屏时什么都不做。
    // st 不是 null 时先把目标屏切到该状态。分屏下平滑滚到目标屏并记一步，单屏下换屏。
    // gotoWrap 在本次调用之后（计时器 0ms）清掉：同一次点击里原型脚本再滚这一屏不重复滚。
    function navGotoIndex(i, st, src) {
      if (src < 0) src = navNow();
      if (i === src) return;
      if (st !== null) navState(navWraps[i], st);
      gotoWrap = navWraps[i];
      window.setTimeout(function () { gotoWrap = null; }, 0);
      navJump(i, src);
    }

    // 点到带 data-goto 的元素（或它的子元素）：返回 true 表示这次点击由跳屏处理，不再起点击检测。
    // 目标屏不存在时当普通点击；存在时按钮写在链接上也拦下浏览器的默认跳转（不离开页面）。来源屏是按钮所在的屏。
    function navGoto(el, e) {
      var g = el.closest("[data-goto]");
      if (!g) return false;
      var i = navIndexOf(g.getAttribute("data-goto"));
      if (i < 0) return false;
      var a = g.closest("[href]");
      if (a && a.tagName === "A") e.preventDefault();
      navGotoIndex(i, g.hasAttribute("data-goto-state") ? g.getAttribute("data-goto-state") : null, navWrapOf(g));
      return true;
    }

    // 原型脚本里没法用点击表达的跳屏（提交成功后自动进详情之类）：行为与点一个写了 data-goto（与 data-goto-state）的
    // 屏外按钮相同，来源屏取当前屏；state 缺省或为 null 时不切状态。屏名不存在或原型不到两屏时返回 false，跳了或目标就是当前屏时返回 true。
    window.gotoScreen = function (name, state) {
      var i = nav ? navIndexOf(name) : -1;
      if (i < 0) return false;
      navGotoIndex(i, state == null ? null : String(state), -1);
      return true;
    };

    // el 在它所在屏的某个内部滚动容器里：从它的父元素查到所在的 .device-wrap 为止（不含），有 overflow 为
    // auto / scroll / overlay 的。屏外的画布容器（.stage、.devices）写了 overflow 不算。只看样式不量尺寸——
    // 单屏下别的屏是 display: none，量不出内容有没有溢出；屏内外壳写了 overflow-x: auto 之类时，其中元素一律算在内部滚动区里。
    function ssInBox(el) {
      var wrap = el.closest(".device-wrap");
      for (var n = el.parentElement; n && n !== wrap; n = n.parentElement) {
        var s = window.getComputedStyle(n);
        if (/(auto|scroll|overlay)/.test(s.overflowX + " " + s.overflowY)) return true;
      }
      return false;
    }

    // 单屏下点页内锚点链接 href="#…"，目标元素在另一屏：拦下浏览器的跳转，换到那一屏。
    function ssAnchor(el, e) {
      var a = el.closest("[href]");
      var href = a && a.tagName === "A" ? a.getAttribute("href") || "" : "";
      if (href.length < 2 || href.charAt(0) !== "#") return;
      var id = href.slice(1);
      try { id = decodeURIComponent(id); } catch (x) { /* 按原样找 */ }
      var j = navWrapOf(document.getElementById(id));
      if (j < 0 || j === ssCur) return;
      e.preventDefault();
      ssGo(j);
    }

    // 单屏下换到第 i 屏并记一步；就是当前屏或越界时不动。
    function ssGo(i) {
      if (i === ssCur || i < 0 || i >= navWraps.length) return;
      histRecord({ screen: ssCur });
      ssShow(i);
    }

    // 显示第 i 屏：瞬间换上，不带动效；页面回到顶部，按窗口缩放。
    function ssShow(i) {
      navStop();
      navWraps[ssCur].removeAttribute("data-anno-cur");
      ssCur = i;
      navWraps[i].setAttribute("data-anno-cur", "");
      navJumpTo(0, 0);
      ssFit();
      ssPaint();
      histPaint();
      navMark();
    }

    // 窗口放不下屏名加设备壳时等比缩小（不放大）。可用高度 = 视口高 − 页面滚到顶时屏名上沿的位置（屏名在页面里的纵坐标：
    // 它上方的工具栏、设计说明面板、页头都算在内）− 底部留白 16px；可用宽度 = 视口宽 − 32px。窗口尺寸变了、设计说明面板
    // 开合时重算。缩放写进运行时样式节点（data-anno-rt，保存时剥掉），只作用于屏幕显示，打印不受影响。
    function ssFit() {
      if (!ssStyle) return;
      ssStyle.textContent = "";
      if (!ssOn) return;
      var wrap = navWraps[ssCur];
      var top = (wrap.querySelector(".device-name") || wrap).getBoundingClientRect().top;
      var h = (wrap.querySelector(".device") || wrap).getBoundingClientRect().bottom - top;
      var w = wrap.getBoundingClientRect().width;
      var k = Math.min(1, (window.innerHeight - (top + window.pageYOffset) - 16) / h, (document.documentElement.clientWidth - 32) / w);
      if (k > 0 && k < 1) {
        ssStyle.textContent = "@media screen { [data-anno-single] .device-wrap[data-anno-cur] { zoom: " + k.toFixed(3) + "; } }";
      }
    }

    // 切换按钮写的是点下去会进入的模式；上一屏 / 下一屏只在单屏下出现，到头变灰。
    function ssPaint() {
      ssBtn.textContent = ssOn ? "分屏" : "单屏";
      ssBtn.title = ssOn ? "回到分屏（Esc）" : "单屏演示：一次看一屏，点按钮换屏";
      ssBtn.setAttribute("aria-pressed", String(ssOn));
      ssPrevBtn.hidden = ssNextBtn.hidden = !ssOn;
      ssPrevBtn.disabled = ssCur <= 0;
      ssNextBtn.disabled = ssCur >= navWraps.length - 1;
    }

    // 进入单屏时显示此刻阅读线所在的那一屏；回到分屏时页面停在刚才演示的那一屏。在途的点击检测作废。
    function ssToggle() {
      histDrop();
      navOpen(false);
      if (!ssOn) {
        ssCur = navNow();
        ssOn = true;
        document.documentElement.setAttribute("data-anno-single", "");
        ssShow(ssCur);
      } else {
        ssOn = false;
        document.documentElement.removeAttribute("data-anno-single");
        navWraps[ssCur].removeAttribute("data-anno-cur");
        ssFit();
        navJumpTo(window.pageXOffset, navScreenY(ssCur));
        ssPaint();
        histPaint();
        navMark();
      }
      try {
        if (ssOn) window.localStorage.setItem(SS_KEY, "single");
        else window.localStorage.removeItem(SS_KEY);
      } catch (e) { /* 隐私模式：本次有效 */ }
    }

    // 有打开的批注浮层（弹窗、提示）或在选元素：Esc 归它们。
    function ssPopOpen() {
      if (document.documentElement.hasAttribute("data-anno-picking")) return true;
      return Array.prototype.some.call(document.querySelectorAll(".anno-pop"), function (p) { return !p.hidden; }) ||
        Array.prototype.some.call(document.querySelectorAll(".anno-name-tip"), function (p) { return !p.hidden; });
    }

    // 目录旁的按钮。text 是按钮上的字；给了 icon 时是图标按钮，text 只进 aria-label。图标与工具栏同一套 sprite（ico）；
    // innerHTML 只写这段固定的图标串，屏名一律走 textContent / title。
    function navButton(cls, text, onClick, icon) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "anno-btn anno-btn--outline " + (icon ? "anno-btn--icon " : "") + cls;
      if (icon) {
        b.setAttribute("aria-label", text);
        b.innerHTML = ico(icon);
      } else {
        b.textContent = text;
      }
      b.addEventListener("click", onClick);
      return b;
    }

    function buildNav() {
      if (navWraps.length < 2) return;
      nav = document.createElement("div");
      nav.className = "anno-nav";
      nav.setAttribute("data-anno-rt", "");
      var row = document.createElement("div");
      row.className = "anno-nav__row";
      histBackBtn = navButton("anno-nav__step", "后退", function () { histGo(histBack, histFwd); }, "i-chevron-left");
      histFwdBtn = navButton("anno-nav__step", "前进", function () { histGo(histFwd, histBack); }, "i-chevron-right");
      ssBtn = navButton("anno-nav__mode", "单屏", ssToggle);
      ssPrevBtn = navButton("anno-nav__ss", "上一屏", function () { ssGo(ssCur - 1); });
      ssNextBtn = navButton("anno-nav__ss", "下一屏", function () { ssGo(ssCur + 1); });
      ssStyle = document.createElement("style");
      ssStyle.setAttribute("data-anno-rt", "");
      navBtn = document.createElement("button");
      navBtn.type = "button";
      navBtn.className = "anno-btn anno-btn--outline anno-nav__btn";
      navBtn.setAttribute("aria-expanded", "false");
      navBtn.textContent = "目录 · " + navWraps.length + " 屏";
      navList = document.createElement("ol");
      navList.className = "anno-nav__list";
      navList.hidden = true;
      navItems = navWraps.map(function (wrap, i) {
        var item = document.createElement("button");
        item.type = "button";
        item.className = "anno-nav__item";
        var no = document.createElement("span");
        no.className = "anno-nav__no";
        no.textContent = String(i + 1);
        var name = document.createElement("span");
        name.className = "anno-nav__name";
        name.textContent = navLabel(wrap, i);
        item.appendChild(no);
        item.appendChild(name);
        item.addEventListener("click", function () { navJump(i); });
        var li = document.createElement("li");
        li.appendChild(item);
        navList.appendChild(li);
        return item;
      });
      row.appendChild(ssBtn);
      row.appendChild(histBackBtn);
      row.appendChild(histFwdBtn);
      row.appendChild(navBtn);
      row.appendChild(ssPrevBtn);
      row.appendChild(ssNextBtn);
      nav.appendChild(row);
      nav.appendChild(navList);
      document.body.appendChild(nav);
      document.body.appendChild(ssStyle);
      histPaint();
      ssPaint();

      navBtn.addEventListener("click", function () { navOpen(navList.hidden); });
      // 捕获阶段：拾取模式在画布上拦掉了冒泡，点画布也要能收起列表。
      document.addEventListener("click", function (e) {
        if (!navList.hidden && !nav.contains(e.target)) navOpen(false);
      }, true);
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !navList.hidden) navOpen(false);
      });
      window.addEventListener("scroll", function () {
        navPlace();
        if (!navList.hidden) navMark();
      }, { passive: true });
      window.addEventListener("resize", function () { navPlace(); ssFit(); });
      // 捕获阶段：原型自己的点击处理在它之后才跑，拦掉冒泡的也照样收得到。选元素模式下的点击是选批注对象：
      // 不跳屏（data-goto）、单屏下也不按锚点换屏。单屏下换屏都由框架认得的途径记步，不做点击检测。
      document.addEventListener("click", function (e) {
        var t = e.target;
        var el = t && t.nodeType === 1 ? t : null;
        if (el && el.closest("[data-anno-rt]")) return;
        var pick = document.documentElement.hasAttribute("data-anno-picking");
        if (el && !pick && navGoto(el, e)) return;
        if (!ssOn) histWatch(el);
        else if (el && !pick) ssAnchor(el, e);
      }, true);
      // 单屏下 Esc 回到分屏（批注浮层、选元素模式、展开的目录先收自己的）。捕获阶段：先于收起浮层的监听看到浮层还开着。
      document.addEventListener("keydown", function (e) {
        if (ssOn && e.key === "Escape" && !navEditable(e.target) && navList.hidden && !ssPopOpen()) ssToggle();
      }, true);
      // 单屏下左右方向键换屏。冒泡阶段：原型自己处理过的按键（拦下了默认动作）不再换屏。焦点在可编辑元素或内部滚动区里、
      // 目录展开、带修饰键时都不管。
      document.addEventListener("keydown", function (e) {
        if (!ssOn || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.defaultPrevented || !navList.hidden) return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        var t = e.target;
        if (t && t.nodeType === 1 && (navEditable(t) || navInScroller(t))) return;
        e.preventDefault();
        ssGo(ssCur + (e.key === "ArrowLeft" ? -1 : 1));
      });
      window.addEventListener("scroll", function () {
        if (!histClick) return;
        histClick.moved = true;
        window.clearTimeout(histClick.quiet);
        histClick.quiet = window.setTimeout(histSettle, HIST_QUIET);
      }, { passive: true });
      // 用户自己滚动：停下框架动画，作废在途的点击检测。
      function userScroll() { navStop(); histDrop(); }
      window.addEventListener("wheel", userScroll, { passive: true });
      window.addEventListener("touchmove", userScroll, { passive: true });
      document.addEventListener("keydown", function (e) {
        // 脚本拦下了默认动作（如 role=button 的元素把空格当按下）：浏览器不滚页面。
        if (SCROLL_KEYS.indexOf(e.key) < 0 || e.defaultPrevented) return;
        var t = e.target;
        if (t && t.nodeType === 1) {
          // 输入控件里的按键是在打字；焦点在内容溢出的滚动区里（设计说明面板、目录列表、原型里的滚动区）滚的是那一块；
          // 按钮上的空格是按下它。焦点在框架的按钮上（后退、前进、目录）按翻页、方向、Home / End 照样滚页面。
          if (navEditable(t) || navInScroller(t)) return;
          if (e.key === " " && t.tagName === "BUTTON") return;
        }
        userScroll();
      });
      // 按在页面根滚动条上：落点在根元素可视区（不含滚动条）之外。
      document.addEventListener("mousedown", function (e) {
        var root = document.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) userScroll();
      });
      navTakeOver();
      navPlace();
      var saved = null;
      try { saved = window.localStorage.getItem(SS_KEY); } catch (e) { /* 读不到按分屏 */ }
      if (saved === "single") ssToggle();
    }

    buildNav();

    /* ---------- 启动 ---------- */

    var loaded = load();
    store = loaded.data;
    pending = loaded.pending;
    storeName(readName());
    render();
    if (LOCAL) {
      if (CAN_FS) {
        idb("get").then(function (h) {
          if (!h) return;
          handle = h;
          return h.queryPermission({ mode: "readwrite" }).then(function (p) {
            granted = p === "granted";
            paint();
          });
        }).catch(function () { /* 忽略 */ });
      }
    } else {
      probe();
      window.setInterval(poll, POLL_MS);
    }
  })();
  