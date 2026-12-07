(function () {
  "use strict";

  const DATA = window.YUN_DATA;
  const LS_EDITS = "yanyun.map.edits.v1";
  const LS_DELETED = "yanyun.map.deleted.v1";
  const LS_STRUCT = "yanyun.map.struct.v1";
  const LS_LEVELS = "yanyun.map.levels.v1";
  const WIKI = "https://yy16s.huijiwiki.com/wiki/";

  let edits = readJSON(LS_EDITS, {});
  let deleted = new Set(readJSON(LS_DELETED, []));
  // 结构变更：moves = [{id, from, to}]，adds = [{id, type, parent, name, text}]
  // order = { parentId: [childId, ...] }，记录同级顺序；兼容旧版本（无 order）
  let struct = readJSON(LS_STRUCT, { moves: [], adds: [], order: {} });
  struct.moves = struct.moves || [];
  struct.adds = struct.adds || [];
  struct.order = struct.order || {};
  // 层级：4 = 大地图/区域/分区/界碑，3 = 大地图/分区/界碑，2 = 大地图/界碑
  // global 为全局默认，maps 记录单张地图的单独设置
  let levels = normalizeLevels(readJSON(LS_LEVELS, { global: 4, maps: {} }));
  const state = {
    tab: "map",
    selected: { type: "map", id: DATA.maps[0] && DATA.maps[0].id },
    expanded: new Set(DATA.maps.length ? [DATA.maps[0].id] : []),
    searchFolded: new Set(),
    search: "",
    bookFilter: "全部",
  };

  const index = { map: new Map(), area: new Map(), sub: new Map(), jiebei: new Map(), book: new Map() };
  const parentOf = new Map();
  let bookUse = new Map();

  function readJSON(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === "object" ? value : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function saveLocal() {
    try {
      localStorage.setItem(LS_EDITS, JSON.stringify(edits));
      localStorage.setItem(LS_DELETED, JSON.stringify([...deleted]));
      localStorage.setItem(LS_STRUCT, JSON.stringify(struct));
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  }
  function normalizeLevels(raw) {
    const ok = function (x) { const n = Number(x); return n === 2 || n === 3 || n === 4 ? n : 0; };
    const maps = {};
    if (raw && raw.maps && typeof raw.maps === "object") {
      Object.keys(raw.maps).forEach(function (k) {
        const n = ok(raw.maps[k]);
        if (n) maps[k] = n;
      });
    }
    return { global: ok(raw && raw.global) || 4, maps: maps };
  }
  function saveLevels() {
    try { localStorage.setItem(LS_LEVELS, JSON.stringify(levels)); } catch (e) { /* 忽略 */ }
  }
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function excerpt(text, len) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    return clean.length > (len || 60) ? clean.slice(0, len || 60) + "…" : clean;
  }
  function edit(id) { return edits[id] || {}; }
  function nameOf(obj) { return edit(obj.id).name || obj.name || edit(obj.id).title || obj.title || ""; }
  function noteOf(obj) {
    const e = edit(obj.id);
    // 本机手动备注优先；没有手动备注时才用数据文件里自带的备注
    return typeof e.note === "string" ? e.note : (obj.note || "");
  }

  function applyLocal() {
    DATA.maps.forEach(function (m) {
      if (!deleted.has(m.id)) {
        Object.assign(m, { name: nameOf(m), note: noteOf(m) });
      }
      m.areas = m.areas.filter(function (a) { return !deleted.has(a.id); });
      m.areas.forEach(function (a) {
        Object.assign(a, { name: nameOf(a), note: noteOf(a) });
        a.subareas = a.subareas.filter(function (s) { return !deleted.has(s.id); });
        a.subareas.forEach(function (s) {
          Object.assign(s, { name: nameOf(s), note: noteOf(s) });
          s.jiebei = s.jiebei.filter(function (j) { return !deleted.has(j.id); });
          s.jiebei.forEach(function (j) {
            const e = edit(j.id);
            if (e.name) j.name = e.name;
            if (typeof e.text === "string") j.text = e.text;
            if (typeof e.note === "string") j.note = e.note;
            j.books = j.books.filter(function (rel) { return !deleted.has(rel.bookId); });
          });
        });
      });
    });
    DATA.maps = DATA.maps.filter(function (m) { return !deleted.has(m.id); });
    DATA.books = DATA.books.filter(function (b) { return !deleted.has(b.id); });
    DATA.books.forEach(function (b) {
      const e = edit(b.id);
      if (e.title) b.title = e.title;
      if (e.author) b.author = e.author;
      if (e.note) b.note = e.note;
    });
  }

  /* ---------- 博物志 / 地理志 的挂载关系（可手动改界碑或层级）---------- */
  // edits[bookId].links = [{type:"jiebei"|"sub"|"area", id, rel}]，一旦存在就作为该书的完整挂载清单
  function linkOverride(id) {
    const e = edits[id];
    return e && Array.isArray(e.links) ? e.links : null;
  }
  function rawFind(type, id) {
    let hit = null;
    DATA.maps.some(function (m) {
      if (type === "map" && m.id === id) { hit = m; return true; }
      return m.areas.some(function (a) {
        if (type === "area" && a.id === id) { hit = a; return true; }
        return a.subareas.some(function (s) {
          if (type === "sub" && s.id === id) { hit = s; return true; }
          return s.jiebei.some(function (j) {
            if (type === "jiebei" && j.id === id) { hit = j; return true; }
            return false;
          });
        });
      });
    });
    return hit;
  }
  function applyBookLinks() {
    const ov = {};
    DATA.books.forEach(function (b) {
      const l = linkOverride(b.id);
      if (l) ov[b.id] = l;
    });
    const ids = Object.keys(ov);
    if (!ids.length) return;
    const has = function (id) { return Object.prototype.hasOwnProperty.call(ov, id); };
    // 先清空被手动改过的条目的全部旧挂载
    DATA.maps.forEach(function (m) {
      (m.areas || []).forEach(function (a) {
        a.books = (a.books || []).filter(function (id) { return !has(id); });
        (a.subareas || []).forEach(function (s) {
          s.books = (s.books || []).filter(function (id) { return !has(id); });
          (s.jiebei || []).forEach(function (j) {
            j.books = (j.books || []).filter(function (r) { return !has(r.bookId); });
          });
        });
      });
    });
    // 再按记录写回
    ids.forEach(function (bid) {
      ov[bid].forEach(function (l) {
        if (!l || !l.id) return;
        const obj = rawFind(l.type, l.id);
        if (!obj) return;
        if (l.type === "jiebei") {
          obj.books = obj.books || [];
          if (!obj.books.some(function (r) { return r.bookId === bid; })) {
            obj.books.push({ bookId: bid, rel: l.rel || "同名界碑" });
          }
        } else if (l.type === "sub" || l.type === "area") {
          obj.books = obj.books || [];
          if (obj.books.indexOf(bid) < 0) obj.books.push(bid);
        }
      });
    });
  }
  function kindOfLink(type) {
    return type === "jiebei" ? "四级 · 界碑" : (type === "sub" ? "三级 · 分区" : "二级 · 区域");
  }
  function defaultRel(type) {
    return type === "jiebei" ? "同名界碑" : (type === "sub" ? "所在分区" : "所在区域");
  }
  function placementsOf(bookId) {
    const out = [];
    DATA.maps.forEach(function (m) {
      (m.areas || []).forEach(function (a) {
        if ((a.books || []).indexOf(bookId) >= 0) {
          out.push({ type: "area", id: a.id, rel: "所在区域", path: m.name + " / " + a.name, name: a.name });
        }
        (a.subareas || []).forEach(function (s) {
          if ((s.books || []).indexOf(bookId) >= 0) {
            out.push({ type: "sub", id: s.id, rel: "所在分区", path: m.name + " / " + a.name + " / " + s.name, name: s.name });
          }
          (s.jiebei || []).forEach(function (j) {
            (j.books || []).forEach(function (r) {
              if (r.bookId !== bookId) return;
              out.push({
                type: "jiebei", id: j.id, rel: r.rel || "同名界碑",
                path: m.name + " / " + a.name + " / " + s.name + " ／ 界碑「" + j.name + "」No." + j.sort,
                name: j.name,
              });
            });
          });
        });
      });
    });
    return out;
  }
  // 「挂载 N 处」：看这条书挂在哪几处，只有一处就直接跳过去
  function doShowPlaces(bookId) {
    const b = get("book", bookId);
    if (!b) return;
    const pl = placementsOf(bookId);
    if (!pl.length) { toast("这条还没有挂载位置，点「关联」挑一处"); return; }
    if (pl.length === 1) {
      select(pl[0].type, pl[0].id);
      toast("已跳到 " + kindOfLink(pl[0].type) + " · " + pl[0].name);
      return;
    }
    openModal({
      title: "挂载位置 · " + b.title,
      desc: "共 " + pl.length + " 处。点任意一行跳过去，看那个界碑 / 分区上挂的是不是这条。",
      wide: true,
      okText: "知道了",
      noCancel: true,
      fields: [{ html: '<ul class="le-list">' + pl.map(function (p) {
        return '<li class="le-row le-row-go" data-goto="' + p.type + '" data-gid="' + esc(p.id) + '" role="button" tabindex="0">' +
          '<span class="le-kind">' + esc(kindOfLink(p.type)) + "</span>" +
          '<span class="le-where">' + esc(p.path) + "</span>" +
          (p.rel ? '<span class="le-rel">' + esc(p.rel) + "</span>" : "") +
          '<span class="le-go">跳过去 ›</span>' +
          "</li>";
      }).join("") + "</ul>" }],
    });
  }
  function refreshAll() {
    applyBookLinks();
    buildIndex();
    renderStats();
    renderTree();
    renderView();
  }

  // 结构变更：在 applyLocal 之后、buildIndex 之前重放「移动」与「新增」
  function containersOf(type) {
    // 返回某个类型节点可能所在的父容器数组集合（用于查找与移动）
    const list = [];
    if (type === "map") list.push(DATA.maps);
    else if (type === "area") DATA.maps.forEach(function (m) { list.push(m.areas); });
    else if (type === "sub") DATA.maps.forEach(function (m) { m.areas.forEach(function (a) { list.push(a.subareas); }); });
    else if (type === "jiebei") DATA.maps.forEach(function (m) { m.areas.forEach(function (a) { a.subareas.forEach(function (s) { list.push(s.jiebei); }); }); });
    return list;
  }
  function findContainer(type, id) {
    const lists = containersOf(type);
    for (let i = 0; i < lists.length; i++) {
      const idx = lists[i].findIndex(function (x) { return x.id === id; });
      if (idx >= 0) return { list: lists[i], idx: idx };
    }
    return null;
  }
  function findObj(type, id) {
    let found = null;
    DATA.maps.some(function (m) {
      if (type === "map" && m.id === id) { found = m; return true; }
      return m.areas.some(function (a) {
        if (type === "area" && a.id === id) { found = a; return true; }
        return a.subareas.some(function (s) {
          if (type === "sub" && s.id === id) { found = s; return true; }
          return s.jiebei.some(function (j) {
            if (type === "jiebei" && j.id === id) { found = j; return true; }
            return false;
          });
        });
      });
    });
    return found;
  }
  function newObjFor(type, id, name) {
    if (type === "map") return { id: id, name: name, areas: [] };
    if (type === "area") return { id: id, name: name, note: "", subareas: [] };
    if (type === "sub") return { id: id, name: name, note: "", books: [], jiebei: [] };
    return { id: id, sort: 0, name: name, text: "", empty: true, books: [], note: "" };
  }
  function appendToParent(parent, type, obj) {
    if (!parent) return;
    if (type === "area") parent.areas.push(obj);
    else if (type === "sub") parent.subareas.push(obj);
    else if (type === "jiebei") parent.jiebei.push(obj);
  }
  // 按 id 找任意 map / area / sub 对象（顺序重排用）
  function objByIdAny(id) {
    let found = null;
    DATA.maps.some(function (m) {
      if (m.id === id) { found = m; return true; }
      return m.areas.some(function (a) {
        if (a.id === id) { found = a; return true; }
        return a.subareas.some(function (s) {
          if (s.id === id) { found = s; return true; }
          return false;
        });
      });
    });
    return found;
  }
  function childListOf(obj) {
    if (!obj) return null;
    if (Array.isArray(obj.areas)) return obj.areas;
    if (Array.isArray(obj.subareas)) return obj.subareas;
    if (Array.isArray(obj.jiebei)) return obj.jiebei;
    return null;
  }
  function snapshotOrder(parentId) {
    const list = childListOf(objByIdAny(parentId));
    if (list) struct.order[parentId] = list.map(function (x) { return x.id; });
  }
  function applyStruct() {
    // 新增节点（按记录顺序）
    struct.adds.forEach(function (rec) {
      if (findContainer(rec.type, rec.id)) return;
      const obj = newObjFor(rec.type, rec.id, rec.name);
      if (typeof rec.note === "string") obj.note = rec.note;
      if (typeof rec.text === "string") { obj.text = rec.text; obj.empty = !rec.text.trim(); }
      if (rec.type === "map") DATA.maps.push(obj);
      else appendToParent(findObj(rec.parent.type, rec.parent.id), rec.type, obj);
    });
    // 移动节点
    struct.moves.forEach(function (rec) {
      const src = findContainer(rec.type, rec.id);
      const p = findObj(rec.to.type, rec.to.id);
      if (!src || !p) return;
      const node = src.list[src.idx];
      src.list.splice(src.idx, 1);
      appendToParent(p, rec.type, node);
    });
    // 应用同级顺序：按记录重排，未记录或新增的节点保持相对顺序补在后面
    Object.keys(struct.order).forEach(function (pid) {
      const list = childListOf(objByIdAny(pid));
      const seq = struct.order[pid];
      if (!list || !Array.isArray(seq) || !seq.length) return;
      const byId = new Map();
      list.forEach(function (x) { byId.set(x.id, x); });
      const seen = new Set();
      const ordered = [];
      seq.forEach(function (id) {
        if (byId.has(id) && !seen.has(id)) { ordered.push(byId.get(id)); seen.add(id); }
      });
      list.forEach(function (x) { if (!seen.has(x.id)) ordered.push(x); });
      ordered.forEach(function (x, i) { list[i] = x; });
    });
  }

  function buildIndex() {
    Object.keys(index).forEach(function (k) { index[k].clear(); });
    parentOf.clear();
    bookUse = new Map();
    DATA.maps.forEach(function (m) {
      index.map.set(m.id, m);
      m.areas.forEach(function (a) {
        index.area.set(a.id, a);
        parentOf.set(a.id, { type: "map", id: m.id });
        a.subareas.forEach(function (s) {
          index.sub.set(s.id, s);
          parentOf.set(s.id, { type: "area", id: a.id });
          s.jiebei.forEach(function (j) {
            index.jiebei.set(j.id, j);
            parentOf.set(j.id, { type: "sub", id: s.id });
            j.books.forEach(function (rel) {
              bookUse.set(rel.bookId, (bookUse.get(rel.bookId) || 0) + 1);
            });
          });
        });
      });
    });
    DATA.books.forEach(function (b) { index.book.set(b.id, b); });
  }

  function get(type, id) { return index[type] && index[type].get(id); }
  function childrenOf(type, id) {
    const obj = get(type, id);
    if (!obj) return [];
    if (type === "map") return (obj.areas || []).map(function (x) { return { type: "area", obj: x }; });
    if (type === "area") return (obj.subareas || []).map(function (x) { return { type: "sub", obj: x }; });
    if (type === "sub") return (obj.jiebei || []).map(function (x) { return { type: "jiebei", obj: x }; });
    return [];
  }
  /* ---------- 层级 ---------- */
  function mapIdOf(type, id) {
    if (type === "map") return id;
    let cur = parentOf.get(id);
    while (cur) {
      if (cur.type === "map") return cur.id;
      cur = parentOf.get(cur.id);
    }
    return null;
  }
  function levelOfMap(mapId) { return levels.maps[mapId] || levels.global || 4; }
  function levelOfNode(type, id) { return levelOfMap(mapIdOf(type, id)); }
  // 当前层级模式下该节点的显示子项；tag 是合并掉的那一层名称，用于在行内标注
  function displayChildren(type, obj, lvl) {
    if (!obj) return [];
    if (lvl === 4) {
      return childrenOf(type, obj.id).map(function (c) { return { type: c.type, obj: c.obj, tag: "" }; });
    }
    const out = [];
    const pushJiebei = function (list, tag) {
      (list || []).forEach(function (j) { out.push({ type: "jiebei", obj: j, tag: tag || "" }); });
    };
    if (lvl === 3) {
      if (type === "map") {
        (obj.areas || []).forEach(function (a) {
          (a.subareas || []).forEach(function (s) {
            out.push({ type: "sub", obj: s, tag: nameOf(a) });
          });
        });
        return out;
      }
      if (type === "area") {
        (obj.subareas || []).forEach(function (s) { pushJiebei(s.jiebei, nameOf(s)); });
        return out;
      }
      if (type === "sub") { pushJiebei(obj.jiebei, ""); return out; }
      return out;
    }
    // lvl === 2：区域、分区都并进界碑
    if (type === "map") {
      (obj.areas || []).forEach(function (a) {
        (a.subareas || []).forEach(function (s) {
          pushJiebei(s.jiebei, nameOf(a) + " · " + nameOf(s));
        });
      });
      return out;
    }
    if (type === "area") {
      (obj.subareas || []).forEach(function (s) { pushJiebei(s.jiebei, nameOf(s)); });
      return out;
    }
    if (type === "sub") { pushJiebei(obj.jiebei, ""); return out; }
    return out;
  }
  function levelLabel(lvl) {
    return { 4: "4 级（地图 · 区域 · 分区 · 界碑）", 3: "3 级（地图 · 分区 · 界碑）", 2: "2 级（地图 · 界碑）" }[lvl] || "";
  }
  function levelNote(lvl) {
    return { 4: "区域 → 分区 → 界碑", 3: "区域层已合并，分区直接挂在地图下", 2: "区域与分区都合并，界碑直接挂在地图下" }[lvl] || "";
  }
  function pathOf(type, id) {
    const nodes = [{ type: type, id: id, obj: get(type, id) }].filter(function (n) { return n.obj; });
    let cur = parentOf.get(id);
    while (cur) {
      const obj = get(cur.type, cur.id);
      if (obj) nodes.unshift({ type: cur.type, id: cur.id, obj: obj });
      cur = parentOf.get(cur.id);
    }
    return nodes;
  }
  function relsOf(j) {
    return (j.books || []).map(function (rel) {
      return { book: get("book", rel.bookId), rel: rel.rel };
    }).filter(function (x) { return !!x.book; });
  }

  /* ---------- 通用 UI ---------- */
  function actionsHtml(type, id, withAdd) {
    const childType = { map: "area", area: "sub", sub: "jiebei" }[type];
    const addBtn = withAdd && childType
      ? '<button type="button" data-act="add" data-type="' + type + '" data-id="' + esc(id) + '" title="添加下级" aria-label="添加下级">+下级</button>'
      : "";
    const linkBtn = type === "book"
      ? '<button type="button" data-act="link" data-type="book" data-id="' + esc(id) + '" title="调整挂载的界碑 / 层级" aria-label="调整关联">关联</button>'
      : "";
    return '<div class="item-actions">' +
      addBtn + linkBtn +
      '<button type="button" data-act="edit" data-type="' + type + '" data-id="' + esc(id) + '" title="编辑" aria-label="编辑">编辑</button>' +
      '<button type="button" data-act="delete" data-type="' + type + '" data-id="' + esc(id) + '" title="删除" aria-label="删除">删除</button>' +
      '</div>';
  }
  function linkAddBtn(type, id) {
    return '<button type="button" class="link-add" data-act="linkadd" data-type="' + type + '" data-id="' + esc(id) + '">＋ 关联博物志</button>';
  }
  function badgeForBook(b) {
    return '<span class="badge ' + (b.kind === "游记" ? "youji" : "") + '">' + esc(b.kind) + "</span>";
  }
  /* 野外山川博物志（博物·山川）单独一种标签色 */
  function kindCls(kind) {
    return kind === "游记" ? " youji" : (kind === "博物·山川" ? " bwz" : "");
  }
  function bookTags(rels) {
    if (!rels || !rels.length) return "";
    const kinds = [];
    rels.forEach(function (r) {
      const b = r.book || r;
      if (b && kinds.indexOf(b.kind) < 0) kinds.push(b.kind);
    });
    return kinds.map(function (kind) {
      return '<span class="book-tag' + kindCls(kind) + '">' + esc(kind) + "</span>";
    }).join("");
  }
  /* ---------- 区域文字（天涯客 / 舆图 / 自建入口，可编辑）---------- */
  function dlgToText(list) {
    return (list || []).map(function (d) { return (d.who ? d.who + "：" : "") + (d.text || ""); }).join("\n");
  }
  function textToDlg(text) {
    return String(text || "").split(/\n+/).map(function (line) { return line.trim(); }).filter(Boolean).map(function (line) {
      const m = line.match(/^([^：:｜|]{1,16})[：:｜|]\s*([\s\S]+)$/);
      return m ? { who: m[1].trim(), text: m[2].trim() } : { who: "", text: line };
    });
  }
  function extraToText(list) {
    return (list || []).map(function (x) { return (x.label || "") + "｜" + String(x.text || "").replace(/\n+/g, " "); }).join("\n");
  }
  function textToExtra(text) {
    return String(text || "").split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (line) {
      const i = line.search(/[｜|]/);
      return i > 0
        ? { label: line.slice(0, i).trim(), text: line.slice(i + 1).trim() }
        : { label: line, text: "" };
    }).filter(function (x) { return !!x.label; });
  }
  // 数据文件里的原文 + 本机编辑覆盖（edits[id].areaText），统一成一份可读结构
  function areaTextOf(a) {
    const o = ((edits[a.id] || {}).areaText) || {};
    const t = a.tianya || {}, m = a.mapText || {};
    const pick = function (k, fallback) { return o[k] !== undefined ? o[k] : fallback; };
    return {
      persona: pick("persona", t.persona || ""),
      intro: pick("intro", t.intro || ""),
      dlgText: pick("dlgText", dlgToText(t.dialogues)),
      shotText: t.shotText || [],
      item: pick("item", m.item || ""),
      verse: pick("verse", m.verse || ""),
      desc: pick("desc", m.description || ""),
      wikiUrl: t.wikiUrl || "",
      extra: Array.isArray(o.extra) ? o.extra : [],
    };
  }
  function hasTianyaText(t) {
    // 只有人物名不算「有文字」，必须有正文 / 对话 / 采集文本
    return !!(String(t.intro || "").trim() || String(t.dlgText || "").trim() || (t.shotText || []).length);
  }
  function hasMapText(t) {
    return !!(String(t.verse || "").trim() || String(t.desc || "").trim());
  }
  function atChip(id, kind, label, idx, cls) {
    return '<span class="book-tag at' + (cls ? " " + cls : "") + '" data-act="at" data-id="' + esc(id) +
      '" data-kind="' + kind + '"' + (idx == null ? "" : ' data-idx="' + idx + '"') +
      ' title="点击编辑区域文字 · ' + esc(label) + '">' + esc(label) + "</span>";
  }
  function areaTextTags(a) {
    if (!a) return "";
    const t = areaTextOf(a);
    let html = "";
    if (hasTianyaText(t)) html += atChip(a.id, "tianya", "天涯客");
    if (hasMapText(t)) html += atChip(a.id, "map", "舆图", null, "youji");
    (t.extra || []).forEach(function (x, i) {
      if (x && String(x.label || "").trim()) html += atChip(a.id, "extra", x.label, i, "own");
    });
    return html;
  }
  // 二/三级区域的博物志：三级取本区 books，二级汇总其下所有分区 + 区域自身的 books
  function booksForNode(type, obj) {
    if (!obj) return [];
    if (type === "sub") return (obj.books || []).map(function (id) { return get("book", id); }).filter(Boolean);
    if (type === "area") {
      const ids = (obj.books || []).slice();
      (obj.subareas || []).forEach(function (s) {
        (s.books || []).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
      });
      return ids.map(function (id) { return get("book", id); }).filter(Boolean);
    }
    return [];
  }
  function geoTags(type, obj) {
    const bs = booksForNode(type, obj);
    if (!bs.length) return "";
    const kinds = [];
    bs.forEach(function (b) { if (kinds.indexOf(b.kind) < 0) kinds.push(b.kind); });
    return kinds.map(function (kind) {
      return '<span class="book-tag' + kindCls(kind) + '">' + esc(kind) + "</span>";
    }).join("");
  }
  // 三级分区与同名四级界碑重名时，类型标签只在界碑那一行显示，避免同一页出现两遍
  function hasSameNameJiebei(s) {
    return !!(s && (s.jiebei || []).some(function (j) { return j.name === s.name; }));
  }
  // 层级树里标签最多显示 2 个，避免把名称挤成省略号
  function treeBadges(type, obj) {
    // 区域行优先显示「天涯客 / 舆图」标签，它们本身就是编辑入口
    const raw = (type === "area" ? areaTextTags(obj) : "") +
      (type === "area" ? geoTags("area", obj)
        : (type === "sub" ? (hasSameNameJiebei(obj) ? "" : geoTags("sub", obj))
          : (type === "jiebei" ? bookTags(relsOf(obj)) : "")));
    if (!raw) return "";
    const parts = raw.match(/<span class="book-tag[^>]*>[^<]*<\/span>/g) || [];
    if (!parts.length) return "";
    const shown = parts.slice(0, 2).join("");
    const more = parts.length > 2 ? '<span class="book-tag more">+' + (parts.length - 2) + "</span>" : "";
    return '<span class="tree-tags">' + shown + more + "</span>";
  }
  function toast(message) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.remove("show"); }, 2000);
  }

  let modalState = null;
  function openModal(config) {
    modalState = config;
    document.getElementById("modal-title").textContent = config.title;
    document.getElementById("modal-desc").textContent = config.desc || "";
    const fields = document.getElementById("modal-fields");
    fields.innerHTML = (config.fields || []).map(function (f) {
      if (f.html) return f.html; // 自定义控件（关联编辑器等）
      const val = esc(f.value == null ? "" : f.value);
      return '<div class="field"><label>' + esc(f.label) + "</label>" +
        (f.multiline
          ? '<textarea data-field="' + f.key + '"' + (f.small ? ' class="small"' : "") + ">" + val + "</textarea>"
          : '<input type="text" data-field="' + f.key + '" value="' + val + '" />') +
        "</div>";
    }).join("");
    document.querySelector(".modal-box").classList.toggle("wide", !!config.wide);
    document.getElementById("modal-ok").textContent = config.okText || "保存";
    const cancelBtn = document.getElementById("modal-cancel");
    if (cancelBtn) cancelBtn.style.display = config.noCancel ? "none" : "";
    document.getElementById("modal").classList.remove("hidden");
    const first = fields.querySelector("input,textarea");
    if (first) first.focus();
  }
  function closeModal() {
    modalState = null;
    document.getElementById("modal").classList.add("hidden");
  }
  function confirmDelete(type, id) {
    const obj = get(type, id);
    const label = nameOf(obj) || (obj && obj.title) || "该条目";
    openModal({
      title: "删除确认",
      desc: "确定删除「" + label + "」吗？此操作保存在本机浏览器中，可在页面顶部点击「恢复默认」撤销。",
      fields: [],
      okText: "确认删除",
      onOk: function () { doDelete(type, id); },
    });
  }

  /* ---------- 树 ---------- */
  function queryMatches(type, obj, q) {
    if (!q) return true;
    if (type === "jiebei") return (obj.name + " " + obj.text).toLowerCase().indexOf(q) >= 0;
    if (type === "book") return (obj.title + " " + obj.place + " " + obj.author + " " + (obj.content || "")).toLowerCase().indexOf(q) >= 0;
    return String(obj.name || "").toLowerCase().indexOf(q) >= 0;
  }
  function nodeVisible(type, obj, lvl, q) {
    if (!q) return true;
    if (queryMatches(type, obj, q)) return true;
    return displayChildren(type, obj, lvl).some(function (c) { return nodeVisible(c.type, c.obj, lvl, q); });
  }
  function renderTree() {
    const q = state.search.trim().toLowerCase();
    const tree = document.getElementById("tree");
    let shown = 0;
    tree.innerHTML = DATA.maps.filter(function (m) { return nodeVisible("map", m, levelOfMap(m.id), q); }).map(function (m) {
      shown++;
      return treeNode("map", m, 0, q, levelOfMap(m.id), "");
    }).join("") || '<div class="tree-empty">没有匹配的地图条目</div>';
    document.getElementById("tree-count").textContent = q ? "匹配 " + shown + " 个大地图" : DATA.maps.length + " 个大地图";
  }
  function treeNode(type, obj, depth, q, lvl, tag) {
    const kids = displayChildren(type, obj, lvl).filter(function (c) { return nodeVisible(c.type, c.obj, lvl, q); });
    const open = kids.length > 0 && (q ? !state.searchFolded.has(obj.id) : state.expanded.has(obj.id));
    const selected = state.selected.type === type && state.selected.id === obj.id;
    const countText = kids.length ? kids.length : "";
    const note = String(obj.note || "").trim();
    const draggable = lvl === 4;
    // 合并层级时，只有「分区 → 界碑」这一层加下级还看得见，其余隐藏 +下级，免得加了看不到
    const canAdd = lvl === 4 || (lvl === 3 && type === "sub");
    const arrow = kids.length
      ? '<button type="button" class="tree-arrow toggle" data-toggle="' + type + '" data-id="' + esc(obj.id) + '" ' +
        'title="展开 / 收起下级" aria-label="展开或收起下级">▶</button>'
      : '<span class="tree-arrow leaf">·</span>';
    return '<div class="tree-node' + (open ? " open" : "") + '">' +
      '<div class="tree-row hoverable' + (selected ? " selected" : "") + '" style="--depth:' + depth + '" ' +
      'data-select="' + type + '" data-id="' + esc(obj.id) + '" ' +
      'data-type="' + type + '" data-drag-type="' + type + '" data-drag-id="' + esc(obj.id) + '" ' +
      'draggable="' + (draggable ? "true" : "false") + '" role="button" tabindex="0">' +
      (draggable
        ? '<span class="drag-handle" title="拖到上一级成为子级；拖到别的地图下的同级项可跨地图移动；拖到同级调整顺序">⠿</span>'
        : '<span class="drag-handle off" title="合并层级时不能拖动，切回 4 级可调整从属关系">·</span>') +
      arrow +
      '<span class="tree-label" title="' + esc(type === "book" ? obj.title : obj.name) + '">' +
      esc(type === "book" ? obj.title : obj.name) + "</span>" +
      (tag ? '<span class="tree-tags"><span class="book-tag">' + esc(tag) + "</span></span>" : "") +
      (note ? '<span class="note-flag" title="备注：' + esc(excerpt(note, 80)) + '">备</span>' : "") +
      treeBadges(type, obj) +
      (countText ? '<span class="tree-count">' + countText + "</span>" : "") +
      actionsHtml(type, obj.id, canAdd) +
      "</div>" +
      (kids.length ? '<div class="tree-children">' + kids.map(function (c) {
        return treeNode(c.type, c.obj, depth + 1, q, lvl, c.tag);
      }).join("") + "</div>" : "") +
      "</div>";
  }
  function toggleNode(type, id) {
    const obj = get(type, id);
    if (!obj || !displayChildren(type, obj, levelOfNode(type, id)).length) return;
    const bucket = state.search.trim() ? state.searchFolded : state.expanded;
    if (bucket.has(id)) bucket.delete(id);
    else bucket.add(id);
    renderTree();
  }
  function activate(type, id, fromTree) {
    const obj = get(type, id);
    if (!obj) return;
    // 在层级树里再次点击当前节点 = 收起 / 展开，方便直接合起来
    if (fromTree && state.selected.type === type && state.selected.id === id &&
        displayChildren(type, obj, levelOfNode(type, id)).length) {
      toggleNode(type, id);
      return;
    }
    select(type, id);
  }
  function collapseAll() {
    state.expanded.clear();
    state.searchFolded.clear();
    if (state.search.trim()) {
      Object.keys(index).forEach(function (key) {
        index[key].forEach(function (obj) {
          if (displayChildren(key, obj, levelOfNode(key, obj.id)).length) state.searchFolded.add(obj.id);
        });
      });
    }
    renderTree();
    toast("已收起全部分级");
  }

  /* ---------- 视图 ---------- */
  function noteBox(note, type, id) {
    if (!type || !id) return "";
    const text = String(note || "").trim();
    if (!text) return "";
    return '<div class="note-box has-note">' +
      '<span class="note-text">' + esc(note).replace(/\r?\n/g, "<br>") + "</span>" +
      "</div>";
  }
  function headHtml(title, meta, type, id, note) {
    return '<div class="view-head hoverable">' +
      '<h2>' + esc(title) + "</h2>" +
      "<p>" + esc(meta || "") + "</p>" +
      noteBox(note, type, id) +
      (type && id ? actionsHtml(type, id) : "") + "</div>";
  }
  function cardHtml(type, id, title, meta, snippet, badges, note) {
    const noteText = String(note || "").trim();
    return '<div class="card hoverable" data-select="' + type + '" data-id="' + esc(id) + '" role="button" tabindex="0">' +
      '<div class="card-title">' + esc(title) + "</div>" +
      '<div class="card-meta">' + esc(meta || "") + "</div>" +
      (snippet ? '<div class="card-snippet">' + esc(snippet) + "</div>" : "") +
      (noteText ? '<div class="card-note">' + esc(excerpt(noteText, 90)) + "</div>" : "") +
      (badges ? '<div class="badges">' + badges + "</div>" : "") +
      actionsHtml(type, id) + "</div>";
  }
  function breadcrumbHtml(nodes) {
    return '<div class="breadcrumb">' + nodes.map(function (n, i) {
      const last = i === nodes.length - 1;
      return (i ? '<span class="sep">/</span>' : "") +
        (last ? '<span class="current">' + esc(n.label) + "</span>"
          : '<button type="button" data-select="' + n.type + '" data-id="' + esc(n.id) + '">' + esc(n.label) + "</button>");
    }).join("") + "</div>";
  }
  function renderBreadcrumb() {
    // 搜索优先：在博物志页搜界碑 / 地名时，也要能进全站搜索结果
    if (state.search.trim()) {
      document.getElementById("breadcrumb").innerHTML = breadcrumbHtml([{ label: "全站搜索" }, { label: "“" + esc(state.search.trim()) + "”" }]);
      return;
    }
    if (state.tab === "books") {
      document.getElementById("breadcrumb").innerHTML = breadcrumbHtml([{ label: "博物志 · 乡邑录" }, { label: "博物志 · 山川 / 地理志 / 游记" }]);
      return;
    }
    const lvl = levelOfNode(state.selected.type, state.selected.id);
    const raw = pathOf(state.selected.type, state.selected.id);
    const nodes = raw.filter(function (n, i) {
      if (i === raw.length - 1) return true;
      if (lvl === 4) return true;
      if (lvl === 3) return n.type !== "area";
      return n.type !== "area" && n.type !== "sub";
    }).map(function (n) {
      return { type: n.type, id: n.id, label: n.obj.name };
    });
    document.getElementById("breadcrumb").innerHTML = nodes.length ? breadcrumbHtml(nodes) : "";
  }

  function renderView() {
    renderBreadcrumb();
    const view = document.getElementById("view");
    if (state.search.trim()) { view.innerHTML = searchView(); return; }
    if (state.tab === "books") { view.innerHTML = booksView(); return; }
    const obj = get(state.selected.type, state.selected.id);
    if (!obj || (state.selected.type !== "book" && !getFirstMap())) {
      view.innerHTML = '<div class="empty-state">没有可展示的条目</div>';
      return;
    }
    if (state.selected.type === "map") view.innerHTML = mapView(obj);
    else if (state.selected.type === "area") view.innerHTML = areaView(obj);
    else if (state.selected.type === "sub") view.innerHTML = subView(obj);
    else view.innerHTML = jiebeiView(obj);
  }
  function getFirstMap() { return DATA.maps[0]; }

  function levelBar(m, lvl) {
    const override = levels.maps[m.id];
    const chip = function (val, text, title) {
      const on = (val === 0 ? !override : override === val);
      return '<button type="button" class="level-chip' + (on ? " on" : "") + '" data-level="' + val + '" title="' + esc(title || "") + '">' + esc(text) + "</button>";
    };
    return '<div class="level-bar">' +
      '<span class="level-label">本图层级</span>' +
      '<span class="level-chips">' +
      chip(0, "跟随全局 · " + levels.global + " 级", "使用顶部全局层级") +
      chip(4, "4 级", "地图 → 区域 → 分区 → 界碑") +
      chip(3, "3 级", "合并区域层：地图 → 分区 → 界碑") +
      chip(2, "2 级", "合并区域与分区：地图 → 界碑") +
      "</span>" +
      '<span class="level-hint">当前 ' + lvl + " 级 · " + esc(levelNote(lvl)) +
        (lvl < 4 ? "；拖动层级与新增下级请切回 4 级" : "") + "</span>" +
      "</div>";
  }
  function mapView(m) {
    const lvl = levelOfMap(m.id);
    const subCount = m.areas.reduce(function (n, a) { return n + a.subareas.length; }, 0);
    const jCount = m.areas.reduce(function (n, a) {
      return n + a.subareas.reduce(function (nn, s) { return nn + s.jiebei.length; }, 0);
    }, 0);
    const meta = lvl === 4
      ? m.id.toUpperCase() + " · " + m.areas.length + " 个小地图 · " + jCount + " 个界碑"
      : lvl === 3
        ? m.id.toUpperCase() + " · " + m.areas.length + " 个区域 · " + subCount + " 个分区 · " + jCount + " 个界碑"
        : m.id.toUpperCase() + " · " + subCount + " 个分区 · " + jCount + " 个界碑";
    const head = headHtml(m.name, meta, "map", m.id, m.note) + levelBar(m, lvl);

    if (lvl === 4) {
      return head +
        '<div class="section-title">小地图 <span>点击继续进入分区</span></div>' +
        '<div class="grid">' + m.areas.map(function (a) {
          const count = a.subareas.reduce(function (n, s) { return n + s.jiebei.length; }, 0);
          return cardHtml("area", a.id, a.name, a.subareas.length + " 个分区 · " + count + " 个界碑", excerpt(a.subareas.map(function (s) { return s.name; }).join("、"), 70), areaTextTags(a) + geoTags("area", a), a.note);
        }).join("") + "</div>";
    }

    if (lvl === 3) {
      const rows = [];
      m.areas.forEach(function (a) {
        a.subareas.forEach(function (s) { rows.push({ a: a, s: s }); });
      });
      return head +
        '<div class="section-title">分区 <span>区域层已合并 · 标签为所属区域</span></div>' +
        '<div class="grid">' + rows.map(function (r) {
          const s = r.s;
          return cardHtml("sub", s.id, s.name,
            nameOf(r.a) + " · " + s.jiebei.length + " 个界碑",
            excerpt(s.jiebei.map(function (j) { return j.name; }).join("、"), 70),
            geoTags("sub", s), s.note);
        }).join("") + "</div>";
    }

    // lvl === 2：所有界碑直挂地图下，按区域分组
    return head + m.areas.map(function (a) {
      const jb = [];
      a.subareas.forEach(function (s) {
        s.jiebei.forEach(function (j) { jb.push({ j: j, s: s }); });
      });
      if (!jb.length) return "";
      return '<div class="section-title">' + esc(nameOf(a)) + " <span>" + jb.length + " 个界碑</span>" + areaTextTags(a) + "</div>" +
        '<div class="grid">' + jb.map(function (x) {
          return cardHtml("jiebei", x.j.id, x.j.name,
            nameOf(x.s) + " · No." + x.j.sort,
            x.j.empty ? "（该界碑暂无文案）" : excerpt(x.j.text, 80),
            bookTags(relsOf(x.j)), x.j.note);
        }).join("") + "</div>";
    }).join("");
  }
  function areaTextPanels(a) {
    const t = areaTextOf(a);
    const cards = [];
    const editBtn = function (kind, label, idx) {
      return '<button type="button" class="at-edit" data-act="at" data-id="' + esc(a.id) + '" data-kind="' + kind +
        '"' + (idx == null ? "" : ' data-idx="' + idx + '"') + '>✎ 编辑' + (label ? " " + esc(label) : "") + "</button>";
    };
    if (hasTianyaText(t)) {
      let body = "";
      if (t.intro) {
        body += '<div class="area-prose">' + String(t.intro).split(/\n+/).filter(Boolean).map(function (p) {
          return "<p>" + esc(p) + "</p>";
        }).join("") + "</div>";
      }
      if (t.shotText && t.shotText.length) {
        body += '<div class="area-shot-text">' + t.shotText.map(function (txt) {
          return '<div class="shot-label">游戏内采集</div><div class="area-prose">' +
            String(txt).split(/\n+/).filter(Boolean).map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") + "</div>";
        }).join("") + "</div>";
      }
      const dlg = textToDlg(t.dlgText);
      if (dlg.length) {
        body += '<div class="area-dialogues">' + dlg.map(function (d) {
          return '<div class="area-dialog"><span class="who">' + esc(d.who || t.persona || "天涯客") + "</span>" +
            '<span class="line">' + esc(d.text) + "</span></div>";
        }).join("") + "</div>";
      }
      cards.push('<div class="area-text-card">' +
        '<div class="area-text-head"><span class="area-text-kind">天涯客</span>' +
        '<span class="area-text-persona">' + esc(t.persona || "天涯客") + "</span>" +
        editBtn("tianya", "天涯客") + "</div>" + body + "</div>");
    }
    if (hasMapText(t)) {
      cards.push('<div class="area-text-card map">' +
        '<div class="area-text-head"><span class="area-text-kind">舆图</span>' +
        '<span class="area-text-persona">' + esc(t.item || "") + "</span>" +
        editBtn("map", "舆图") + "</div>" +
        (t.desc ? '<div class="map-desc">' + esc(t.desc) + "</div>" : "") +
        (t.verse ? '<div class="map-verse">' + esc(t.verse) + "</div>" : "") + "</div>");
    }
    (t.extra || []).forEach(function (x, i) {
      if (!x || !String(x.label || "").trim()) return;
      cards.push('<div class="area-text-card">' +
        '<div class="area-text-head"><span class="area-text-kind">' + esc(x.label) + "</span>" +
        editBtn("extra", "", i) + "</div>" +
        (String(x.text || "").trim()
          ? '<div class="area-prose">' + String(x.text).split(/\n+/).filter(Boolean).map(function (p) {
              return "<p>" + esc(p) + "</p>";
            }).join("") + "</div>"
          : '<div class="empty-note">（这条还没有填内容）</div>') + "</div>");
    });
    const head = '<div class="section-title">区域文字 <span>点上方标签或卡片里的「编辑」都能直接改</span></div>';
    if (!cards.length) {
      return head + '<div class="at-empty"><span>该区域还没有「天涯客 / 舆图」文字。</span>' +
        '<button type="button" class="at-edit" style="margin-left:0" data-act="edit" data-type="area" data-id="' +
        esc(a.id) + '">＋ 到该区域的编辑里添加</button></div>';
    }
    return head + '<div class="area-text-grid">' + cards.join("") + "</div>";
  }
  function areaView(a) {
    const path = pathOf("area", a.id);
    return headHtml(a.name, (path[0] ? path[0].obj.name + " / " : "") + a.subareas.length + " 个分区", "area", a.id, a.note) +
      areaTextPanels(a) +
      '<div class="section-title">本区域关联的博物志 <span>维基没标到具体分区的条目</span>' + linkAddBtn("area", a.id) + "</div>" +
      (a.books && a.books.length
        ? '<div class="fold-list">' + a.books.map(function (id) { return bookFold(get("book", id), "所在区域"); }).filter(Boolean).join("") + "</div>"
        : '<div class="section-empty">这个区域还没有挂博物志 / 地理志。多数条目挂在三级分区或界碑上。</div>') +
      '<div class="section-title">分区 <span>界碑按分区归集</span></div>' +
      '<div class="grid">' + a.subareas.map(function (s) {
        const badges = hasSameNameJiebei(s) ? "" : geoTags("sub", s);
        return cardHtml("sub", s.id, s.name, s.jiebei.length + " 个界碑", excerpt(s.jiebei.map(function (j) { return j.name; }).join("、"), 70), badges, s.note);
      }).join("") + "</div>";
  }
  function subView(s) {
    const path = pathOf("sub", s.id);
    return headHtml(s.name, path.slice(0, -1).map(function (n) { return n.obj.name; }).join(" / ") + " · " + s.jiebei.length + " 个界碑", "sub", s.id, s.note) +
      '<div class="section-title">本分区关联的博物志 <span>博物·山川 / 地理志 / 游记</span>' + linkAddBtn("sub", s.id) + "</div>" +
      (s.books.length
        ? '<div class="fold-list">' + s.books.map(function (id) { return bookFold(get("book", id), "所在分区"); }).filter(Boolean).join("") + "</div>"
        : '<div class="section-empty">这个分区还没有挂博物志 / 地理志，点右上「＋ 关联博物志」勾选。</div>') +
      '<div class="section-title">界碑 <span>点击阅读界碑文案</span></div>' +
      '<div class="grid">' + s.jiebei.map(function (j) {
        return cardHtml("jiebei", j.id, j.name, "No." + j.sort,
          j.empty ? "（该界碑暂无文案）" : excerpt(j.text, 80), bookTags(relsOf(j)), j.note);
      }).join("") + "</div>";
  }
  function jiebeiView(j) {
    const path = pathOf("jiebei", j.id).slice(0, -1);
    const rels = relsOf(j);
    const geo = rels.filter(function (r) { return r.book.kind === "地理志"; });
    const you = rels.filter(function (r) { return r.book.kind === "游记"; });
    const bwz = rels.filter(function (r) { return r.book.kind === "博物·山川"; });
    const paras = String(j.text || "").split(/\n+/).filter(Boolean).map(function (p) {
      return "<p>" + esc(p) + "</p>";
    }).join("");
    let html = headHtml(j.name, path.map(function (n) { return n.obj.name; }).join(" / ") + " · No." + j.sort + " · 界碑文案", "jiebei", j.id, j.note);
    html += '<div class="section-title">界碑文案</div>';
    html += '<div class="jiebei-text">' + (paras || '<span class="empty-note">该界碑暂未收录文案。</span>') + "</div>";
    html += sectionForBooks("博物志 · 山川", bwz, "jiebei", j.id);
    html += sectionForBooks("博物志 · 地理志", geo, "jiebei", j.id);
    html += sectionForBooks("博物志 · 游记", you, "jiebei", j.id);
    if (!rels.length) {
      html += '<div class="section-title">博物志 · 山川 / 地理志 / 游记' + linkAddBtn("jiebei", j.id) + "</div>" +
        '<div class="empty-state">暂未查到与该界碑同名或同分区的博物志、地理志 / 游记条目。点右上「＋ 关联博物志」可手动挂。</div>';
    }
    return html;
  }
  function sectionForBooks(title, rels, hostType, hostId) {
    if (!rels.length) return "";
    return '<div class="section-title">' + title + " <span>" + rels.length + " 条 · 点击展开正文</span>" +
      (hostId ? linkAddBtn(hostType || "jiebei", hostId) : "") + "</div>" +
      '<div class="fold-list">' + rels.map(function (r) { return bookFold(r.book, r.rel); }).join("") + "</div>";
  }
  function bookFold(b, rel) {
    if (!b) return "";
    const plCount = placementsOf(b.id).length;
    const blocks = String(b.content || "").split(/\n{2,}/).filter(Boolean).map(function (p) {
      return "<p>" + esc(p) + "</p>";
    }).join("");
    const meta = [
      "地点：" + esc(b.place),
      b.author ? "作者：" + esc(b.author) : "",
      b.contentSource && b.contentSource !== "正文" ? "出处：" + esc(b.contentSource) : "",
      b.acquire ? "获取方式：" + esc(b.acquire) : "",
      plCount
        ? '<button type="button" class="fold-places" data-places="' + esc(b.id) + '" title="点开看这条挂在哪几处，可直接跳过去">挂载 ' + plCount + " 处 ›</button>"
        : '<span class="fold-noplace">未挂载</span>',
    ].filter(Boolean).join(" · ") +
      (b.contentSource && b.contentSource !== "正文"
        ? ' <span class="fold-source">' + esc(b.contentSource) + "</span>" : "");
    return '<details class="book-fold">' +
      '<summary>' +
      '<span class="fold-kind' + kindCls(b.kind) + '">' + esc(b.kind) + "</span>" +
      '<span class="fold-title">' + esc(b.title) + "</span>" +
      (rel ? '<span class="fold-rel">' + esc(rel) + "</span>" : "") +
      '<span class="fold-hint"><span class="hint-open">展开正文 ▾</span><span class="hint-close">收起正文 ▴</span></span>' +
      actionsHtml("book", b.id) +
      "</summary>" +
      '<div class="fold-body">' +
      '<div class="fold-meta">' + meta + "</div>" +
      '<div class="fold-content">' + (blocks || '<span class="empty-note">该条目的正文暂未收录。</span>') + "</div>" +
      (b.note ? '<div class="note-box has-note" style="margin:12px 0 0">' +
        '<span class="note-text">' + esc(b.note).replace(/\r?\n/g, "<br>") + "</span></div>" : "") +
      "</div></details>";
  }

  function booksView() {
    const q = state.search.trim().toLowerCase();
    let list = DATA.books.slice();
    if (state.bookFilter !== "全部") list = list.filter(function (b) { return b.kind === state.bookFilter; });
    if (q) list = list.filter(function (b) { return queryMatches("book", b, q); });
    const geo = DATA.books.filter(function (b) { return b.kind === "地理志"; }).length;
    const bwz = DATA.books.filter(function (b) { return b.kind === "博物·山川"; }).length;
    const you = DATA.books.length - geo - bwz;
    return headHtml("博物志 · 山川 / 地理志 / 游记", "博物志 · 诗话 · 别录 · 乡邑录 · 共 " + DATA.books.length + " 条（博物·山川 " + bwz + " / 地理志 " + geo + " / 游记 " + you + "）", "book", "", "") +
      '<div class="toolbar">' + ["全部", "博物·山川", "地理志", "游记"].map(function (f) {
        return '<button class="chip' + (state.bookFilter === f ? " active" : "") + '" data-filter="' + f + '">' + f + "</button>";
      }).join("") + "</div>" +
      '<div class="fold-list">' + list.map(function (b) { return bookFold(b, ""); }).join("") + "</div>" +
      (list.length ? "" : '<div class="empty-state">没有符合当前筛选条件的条目。</div>');
  }

  function searchView() {
    const q = state.search.trim().toLowerCase();
    const rows = [];
    DATA.maps.forEach(function (m) {
      m.areas.forEach(function (a) {
        a.subareas.forEach(function (s) {
          s.jiebei.forEach(function (j) {
            if (!queryMatches("jiebei", j, q)) return;
            rows.push({
              type: "jiebei", id: j.id, title: j.name,
              path: [m.name, a.name, s.name].join(" / "),
              snippet: excerpt(j.text, 110), tags: bookTags(relsOf(j)), obj: j,
            });
          });
        });
      });
    });
    DATA.books.forEach(function (b) {
      if (!queryMatches("book", b, q)) return;
      rows.push({ type: "book", id: b.id, title: b.title, path: b.category + " · " + b.place, snippet: b.kind + " · " + b.author + " · " + excerpt(b.content, 100), obj: b });
    });
    return '<div class="view-head"><h2>搜索结果</h2><p>关键词「' + esc(state.search.trim()) + '」· 找到 ' + rows.length + ' 条</p></div>' +
      '<div class="search-results">' + rows.slice(0, 200).map(function (r) {
        return '<div class="result-row hoverable" data-select="' + r.type + '" data-id="' + esc(r.id) + '" role="button" tabindex="0">' +
          '<div class="result-title">' + esc(r.title) + (r.tags || "") + "</div>" +
          '<div class="result-path">' + esc(r.path) + "</div>" +
          '<div class="result-snippet">' + esc(r.snippet) + "</div>" +
          actionsHtml(r.type, r.id) + "</div>";
      }).join("") + "</div>" +
      (rows.length > 200 ? '<div class="empty-state">仅显示前 200 条，请缩小搜索范围。</div>' : "") +
      (rows.length ? "" : '<div class="empty-state">没有匹配结果。</div>');
  }

  /* ---------- 操作 ---------- */
  function switchTab(name) {
    state.tab = name;
    document.querySelectorAll("[data-tab]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === name);
    });
  }
  function select(type, id) {
    if (!get(type, id)) return;
    if (state.search) {
      state.search = "";
      document.getElementById("search").value = "";
    }
    if (type === "book") {
      switchTab("books");
      renderView();
      document.getElementById("content").scrollTop = 0;
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // 从博物志页点界碑 / 分区 / 区域，必须切回地图文案页，否则右侧还是书籍列表
    if (state.tab !== "map") switchTab("map");
    state.selected = { type: type, id: id };
    let cur = parentOf.get(id);
    while (cur) {
      state.expanded.add(cur.id);
      cur = parentOf.get(cur.id);
    }
    state.expanded.add(id);
    renderTree();
    renderView();
    document.getElementById("content").scrollTop = 0;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function doEdit(type, id) {
    const obj = get(type, id);
    if (!obj) return;
    if (type === "area") return doEditArea(obj);
    const isBook = type === "book";
    const isJiebei = type === "jiebei";
    const fields = isBook
      ? [
          { key: "title", label: "条目标题", value: obj.title },
          { key: "author", label: "作者 / 来源", value: obj.author },
          { key: "note", label: "备注", value: obj.note || "", multiline: true, small: true },
        ]
      : [
          { key: "name", label: "名称", value: obj.name },
          ...(isJiebei
            ? [
                { key: "text", label: "界碑文案（换行请直接回车）", value: obj.text, multiline: true },
                { key: "note", label: "备注", value: obj.note || "", multiline: true, small: true },
              ]
            : [{ key: "note", label: "备注", value: obj.note || "", multiline: true, small: true }]),
        ];
    openModal({
      title: "编辑 · " + (isBook ? obj.title : obj.name),
      desc: "编辑结果仅保存在当前浏览器，不会写回灰机wiki。",
      fields: fields,
      onOk: function (values) {
        const e = Object.assign({}, edit(id), values);
        edits[id] = e;
        if (isBook) {
          if (values.title) obj.title = values.title;
          if (values.author) obj.author = values.author;
          obj.note = values.note || "";
        } else {
          if (values.name) obj.name = values.name;
          if (isJiebei && typeof values.text === "string") { obj.text = values.text; obj.empty = !values.text.trim(); }
          obj.note = values.note || "";
        }
        saveLocal();
        buildIndex();
        renderTree();
        renderView();
        toast("已保存修改");
      },
    });
  }
  /* ---------- 调整博物志 / 地理志的挂载：改界碑、或改挂层级 ---------- */
  let linkCtx = null;
  function locLabel(type, id) {
    let out = "";
    DATA.maps.some(function (m) {
      return (m.areas || []).some(function (a) {
        if (type === "area" && a.id === id) { out = m.name + " / " + a.name; return true; }
        return (a.subareas || []).some(function (s) {
          if (type === "sub" && s.id === id) { out = m.name + " / " + a.name + " / " + s.name; return true; }
          return (s.jiebei || []).some(function (j) {
            if (type === "jiebei" && j.id === id) {
              out = m.name + " / " + a.name + " / " + s.name + " ／ " + j.name + " (No." + j.sort + ")";
              return true;
            }
            return false;
          });
        });
      });
    });
    return out || "（该层级已不存在）";
  }
  // 找出某个层级节点所属的 地图 / 区域 / 分区，用来预选编辑器里的下拉框
  function locateChain(type, id) {
    let out = null;
    DATA.maps.some(function (m) {
      return (m.areas || []).some(function (a) {
        if (type === "area" && a.id === id) { out = { mapId: m.id, areaId: a.id, subId: "", jiebeiId: "" }; return true; }
        return (a.subareas || []).some(function (s) {
          if (type === "sub" && s.id === id) { out = { mapId: m.id, areaId: a.id, subId: s.id, jiebeiId: "" }; return true; }
          return (s.jiebei || []).some(function (j) {
            if (type === "jiebei" && j.id === id) { out = { mapId: m.id, areaId: a.id, subId: s.id, jiebeiId: j.id }; return true; }
            return false;
          });
        });
      });
    });
    return out;
  }
  function selHtml(key, opts, cur) {    return '<select data-le="' + key + '">' + opts.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (String(o.v) === String(cur == null ? "" : cur) ? " selected" : "") + ">" + esc(o.t) + "</option>";
    }).join("") + "</select>";
  }
  function linkEditorHtml() {
    const ctx = linkCtx;
    const map = DATA.maps.filter(function (m) { return m.id === ctx.mapId; })[0] || DATA.maps[0];
    const areas = (map && map.areas) || [];
    const area = areas.filter(function (a) { return a.id === ctx.areaId; })[0] || areas[0];
    const subs = (area && area.subareas) || [];
    const sub = subs.filter(function (s) { return s.id === ctx.subId; })[0] || null;
    // 没选三级分区时，把整个区域的界碑都列出来（带分区名前缀），避免下拉空着像“加载不出来”
    const js = sub
      ? (sub.jiebei || []).map(function (j) { return { id: j.id, name: j.name, sort: j.sort }; })
      : subs.reduce(function (acc, s) {
          (s.jiebei || []).forEach(function (j) {
            acc.push({ id: j.id, name: s.name + " · " + j.name, sort: j.sort });
          });
          return acc;
        }, []);
    const rows = ctx.draft.map(function (l, i) {
      return '<li class="le-row">' +
        '<span class="le-kind">' + esc(kindOfLink(l.type)) + "</span>" +
        '<span class="le-where">' + esc(locLabel(l.type, l.id)) + "</span>" +
        (l.rel ? '<span class="le-rel">' + esc(l.rel) + "</span>" : "") +
        '<button type="button" class="le-del" data-le-remove="' + i + '">移除</button>' +
        "</li>";
    }).join("");
    return '<div class="le-block">' +
      '<div class="le-title">当前挂载 <span>' + ctx.draft.length + " 处</span></div>" +
      (ctx.draft.length ? '<ul class="le-list">' + rows + "</ul>"
        : '<div class="le-empty">还没有挂载点。用下面选一个界碑，或挂到分区 / 区域。保存后这条博物志就不再出现在原有位置。</div>') +
      "</div>" +
      '<div class="le-block">' +
      '<div class="le-title">新增挂载 <span>不选界碑 = 挂到分区；不选分区 = 挂到区域</span></div>' +
      '<div class="le-grid">' +
      '<label class="le-cell"><span>一级 · 地图</span>' + selHtml("map", DATA.maps.map(function (m) { return { v: m.id, t: m.name }; }), map && map.id) + "</label>" +
      '<label class="le-cell"><span>二级 · 区域</span>' + selHtml("area", areas.map(function (a) { return { v: a.id, t: a.name }; }), area && area.id) + "</label>" +
      '<label class="le-cell"><span>三级 · 分区</span>' + selHtml("sub", [{ v: "", t: "（挂到区域层级）" }].concat(subs.map(function (s) { return { v: s.id, t: s.name }; })), ctx.subId) + "</label>" +
      '<label class="le-cell"><span>四级 · 界碑</span>' + selHtml("jiebei", [{ v: "", t: "（挂到分区层级）" }].concat(js.map(function (j) { return { v: j.id, t: j.name + "（No." + j.sort + "）" }; })), ctx.jiebeiId) + "</label>" +
      "</div>" +
      '<div class="le-foot">' +
      '<input type="text" data-le-rel placeholder="关系说明，如 同名界碑 / 所在分区（留空自动填）" />' +
      '<button type="button" class="primary-btn le-add" data-le-add="1">＋ 加到清单</button>' +
      "</div></div>";
  }
  function redrawLinkEditor() {
    const box = document.getElementById("link-editor");
    if (box) box.innerHTML = linkEditorHtml();
  }
  function addLinkFromSelects() {
    const ctx = linkCtx;
    const type = ctx.jiebeiId ? "jiebei" : (ctx.subId ? "sub" : "area");
    const id = ctx.jiebeiId || ctx.subId || ctx.areaId;
    if (!id) { toast("请先选好要挂到的层级"); return; }
    if (ctx.draft.some(function (l) { return l.type === type && l.id === id; })) {
      toast("这一处已经在清单里了");
      return;
    }
    const relInput = document.querySelector("[data-le-rel]");
    const rel = (relInput && relInput.value.trim()) || defaultRel(type);
    ctx.draft.push({ type: type, id: id, rel: rel });
    if (relInput) relInput.value = "";
    redrawLinkEditor();
    toast("已加入清单，点「保存关联」生效");
  }
  function doLinkBook(bookId) {
    const b = get("book", bookId);
    if (!b) return;
    const draft = placementsOf(bookId).map(function (p) { return { type: p.type, id: p.id, rel: p.rel }; });
    const map = DATA.maps[0];
    const area = map && map.areas[0];
    const near = draft.length ? locateChain(draft[0].type, draft[0].id) : null;
    linkCtx = {
      bookId: bookId, draft: draft,
      mapId: near ? near.mapId : (map ? map.id : ""),
      areaId: near ? near.areaId : (area ? area.id : ""),
      subId: near ? near.subId : "",
      jiebeiId: "",
    };
    openModal({
      title: "调整关联 · " + b.title,
      desc: "把这条「" + b.kind + "」改挂到别的界碑（四级），或改挂到分区（三级）、区域（二级）。保存只影响当前浏览器。",
      wide: true,
      fields: [{ html: '<div id="link-editor">' + linkEditorHtml() + "</div>" }],
      okText: "保存关联",
      onOk: function () {
        const e = Object.assign({}, edit(bookId));
        e.links = linkCtx.draft.map(function (l) { return { type: l.type, id: l.id, rel: l.rel || defaultRel(l.type) }; });
        edits[bookId] = e;
        linkCtx = null;
        saveLocal();
        refreshAll();
        toast("关联已更新（" + e.links.length + " 处）");
      },
    });
  }

  /* 从界碑 / 分区 / 区域页反向勾选要挂上来的博物志 */
  let pickCtx = null;
  function pickRowsHtml() {
    const q = (pickCtx.filter || "").toLowerCase();
    const list = DATA.books.filter(function (b) {
      if (!q) return true;
      return (b.title + " " + b.place + " " + b.kind + " " + (b.author || "")).toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) return '<div class="le-empty">没有匹配的条目。</div>';
    return list.map(function (b) {
      return '<label class="pick-row"><input type="checkbox" data-pick="' + esc(b.id) + '"' +
        (pickCtx.sel.has(b.id) ? " checked" : "") + " />" +
        '<span class="book-tag' + kindCls(b.kind) + '">' + esc(b.kind) + "</span>" +
        '<span class="pick-title">' + esc(b.title) + "</span>" +
        '<span class="pick-place">' + esc(b.place) + "</span></label>";
    }).join("");
  }
  function doPickBooks(type, id) {
    const host = get(type, id);
    if (!host) return;
    const sel = new Set();
    DATA.books.forEach(function (b) {
      if (placementsOf(b.id).some(function (p) { return p.type === type && p.id === id; })) sel.add(b.id);
    });
    pickCtx = { type: type, id: id, sel: sel, filter: "" };
    openModal({
      title: "关联博物志 · " + (nameOf(host) || host.title || ""),
      desc: "勾选要挂到这里的博物志 / 地理志 / 游记，取消勾选即解除关联。同一本书可以同时挂在多处。",
      wide: true,
      okText: "保存关联",
      fields: [{ html:
        '<div class="pick-wrap">' +
        '<input type="text" class="pick-filter" data-pick-filter placeholder="按标题 / 地点 / 类型筛选…" />' +
        '<div class="pick-list" id="pick-list">' + pickRowsHtml() + "</div>" +
        "</div>" }],
      onOk: function () {
        const ctx = pickCtx;
        pickCtx = null;
        if (!ctx) return;
        let changed = 0;
        DATA.books.forEach(function (b) {
          const was = !!ctx.selBefore.has(b.id);
          const now = ctx.sel.has(b.id);
          if (was === now) return;
          const list = placementsOf(b.id)
            .filter(function (p) { return !(p.type === ctx.type && p.id === ctx.id); })
            .map(function (p) { return { type: p.type, id: p.id, rel: p.rel }; });
          if (now) list.push({ type: ctx.type, id: ctx.id, rel: defaultRel(ctx.type) });
          edits[b.id] = Object.assign({}, edit(b.id), { links: list });
          changed++;
        });
        if (!changed) { toast("没有改动"); return; }
        saveLocal();
        refreshAll();
        toast("已更新 " + changed + " 条关联");
      },
    });
    pickCtx.selBefore = new Set(sel);
  }

  // 二级区域：名称 / 备注 / 区域文字（天涯客、舆图、自建入口）都在这里维护
  function doEditArea(obj) {
    const t = areaTextOf(obj);
    openModal({
      title: "编辑 · " + obj.name,
      desc: "区域文字留空即视为该区域没有这一项，树里与详情里的标签会一起消失；自建入口每行一条，写成「名称｜内容」。",
      fields: [
        { key: "name", label: "名称", value: obj.name },
        { key: "note", label: "备注", value: obj.note || "", multiline: true, small: true },
        { key: "persona", label: "天涯客 · 人物名", value: t.persona },
        { key: "intro", label: "天涯客 · 正文（换行请直接回车）", value: t.intro, multiline: true, small: true },
        { key: "dlgText", label: "天涯客 · 对话（每行一条，写成「角色：台词」）", value: t.dlgText, multiline: true, small: true },
        { key: "item", label: "舆图 · 条目名", value: t.item },
        { key: "verse", label: "舆图 · 题诗", value: t.verse, multiline: true, small: true },
        { key: "desc", label: "舆图 · 说明", value: t.desc, multiline: true, small: true },
        { key: "extra", label: "自建入口（每行「名称｜内容」，删掉整行即删除）", value: extraToText(t.extra), multiline: true, small: true },
      ],
      onOk: function (values) {
        const e = Object.assign({}, edit(obj.id));
        e.name = (values.name || "").trim() || obj.name;
        e.note = values.note || "";
        e.areaText = Object.assign({}, e.areaText || {}, {
          persona: (values.persona || "").trim(),
          intro: (values.intro || "").trim(),
          dlgText: (values.dlgText || "").trim(),
          item: (values.item || "").trim(),
          verse: (values.verse || "").trim(),
          desc: (values.desc || "").trim(),
          extra: textToExtra(values.extra),
        });
        edits[obj.id] = e;
        obj.name = e.name;
        obj.note = e.note;
        saveLocal();
        buildIndex();
        renderTree();
        renderView();
        toast("已保存修改");
      },
    });
  }
  // 点「天涯客 / 舆图 / 自建入口」标签：只改这一段，其他内容不动
  function doEditAreaText(id, kind, idx) {
    const a = get("area", id);
    if (!a) return;
    if (!(state.selected.type === "area" && state.selected.id === id)) select("area", id);
    const t = areaTextOf(a);
    const save = function (patch) {
      const e = Object.assign({}, edit(id));
      e.areaText = Object.assign({}, e.areaText || {}, patch);
      edits[id] = e;
      saveLocal();
      renderTree();
      renderView();
      toast("区域文字已保存");
    };
    if (kind === "tianya") {
      openModal({
        title: "区域文字 · 天涯客　" + a.name,
        desc: "清空全部内容后，这个区域就不再显示「天涯客」标签。",
        fields: [
          { key: "persona", label: "人物名", value: t.persona },
          { key: "intro", label: "正文（换行请直接回车）", value: t.intro, multiline: true, small: true },
          { key: "dlgText", label: "对话（每行一条，写成「角色：台词」）", value: t.dlgText, multiline: true, small: true },
        ],
        onOk: function (v) {
          save({ persona: (v.persona || "").trim(), intro: (v.intro || "").trim(), dlgText: (v.dlgText || "").trim() });
        },
      });
      return;
    }
    if (kind === "map") {
      openModal({
        title: "区域文字 · 舆图　" + a.name,
        desc: "题诗与说明都清空后，这个区域就不再显示「舆图」标签。",
        fields: [
          { key: "item", label: "条目名", value: t.item },
          { key: "verse", label: "题诗", value: t.verse, multiline: true, small: true },
          { key: "desc", label: "说明", value: t.desc, multiline: true, small: true },
        ],
        onOk: function (v) {
          save({ item: (v.item || "").trim(), verse: (v.verse || "").trim(), desc: (v.desc || "").trim() });
        },
      });
      return;
    }
    const list = (t.extra || []).slice();
    const cur = list[Number(idx)] || { label: "", text: "" };
    openModal({
      title: "自建入口 · " + a.name,
      desc: "名称清空即删除这一条；要新增请到该区域的「编辑」里，用「自建入口」那一栏加行。",
      fields: [
        { key: "label", label: "名称（显示成标签）", value: cur.label },
        { key: "text", label: "内容（换行请直接回车）", value: cur.text, multiline: true },
      ],
      onOk: function (v) {
        const next = (t.extra || []).slice();
        const label = (v.label || "").trim();
        if (!label) next.splice(Number(idx), 1);
        else next[Number(idx)] = { label: label, text: (v.text || "").trim() };
        save({ extra: next });
      },
    });
  }
  function doDelete(type, id) {
    const obj = get(type, id);
    if (!obj) return;
    deleted.add(id);
    if (type === "map") DATA.maps = DATA.maps.filter(function (m) { return m.id !== id; });
    else if (type === "area") DATA.maps.forEach(function (m) { m.areas = m.areas.filter(function (a) { return a.id !== id; }); });
    else if (type === "sub") DATA.maps.forEach(function (m) { m.areas.forEach(function (a) { a.subareas = a.subareas.filter(function (s) { return s.id !== id; }); }); });
    else if (type === "jiebei") DATA.maps.forEach(function (m) {
      m.areas.forEach(function (a) { a.subareas.forEach(function (s) { s.jiebei = s.jiebei.filter(function (j) { return j.id !== id; }); }); });
    });
    else if (type === "book") {
      DATA.books = DATA.books.filter(function (b) { return b.id !== id; });
      DATA.maps.forEach(function (m) {
        m.areas.forEach(function (a) {
          a.subareas.forEach(function (s) {
            s.books = s.books.filter(function (bid) { return bid !== id; });
            s.jiebei.forEach(function (j) { j.books = j.books.filter(function (rel) { return rel.bookId !== id; }); });
          });
        });
      });
    }
    // 清掉与被删节点相关的结构记录，避免重载后复活
    struct.adds = struct.adds.filter(function (r) { return r.id !== id; });
    struct.moves = struct.moves.filter(function (r) { return r.id !== id; });
    Object.keys(struct.order).forEach(function (pid) {
      struct.order[pid] = struct.order[pid].filter(function (x) { return x !== id; });
    });
    delete struct.order[id];
    saveLocal();
    buildIndex();
    if (!get(state.selected.type, state.selected.id)) {
      state.selected = DATA.maps.length ? { type: "map", id: DATA.maps[0].id } : { type: "", id: "" };
    }
    renderTree();
    renderView();
    toast("已删除「" + (isBookType(type) ? obj.title : obj.name) + "」");
  }
  function doAdd(parentType, parentId) {
    const childType = { map: "area", area: "sub", sub: "jiebei" }[parentType];
    if (!childType) return;
    const parent = get(parentType, parentId);
    if (!parent) return;
    const label = { area: "小地图", sub: "分区", jiebei: "界碑" }[childType];
    openModal({
      title: "新增" + label,
      desc: "将添加到「" + nameOf(parent) + "」下。新建条目保存在本机浏览器，可再拖动调整归属。",
      fields: [
        { key: "name", label: "名称" },
        ...(childType === "jiebei" ? [{ key: "text", label: "文案（可留空）", multiline: true, small: true }] : []),
      ],
      onOk: function (values) {
        const name = String(values.name || "").trim();
        if (!name) { toast("名称不能为空"); return; }
        const id = "new-" + childType + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const rec = { id: id, type: childType, parent: { type: parentType, id: parentId }, name: name };
        if (childType === "jiebei") rec.text = values.text || "";
        struct.adds.push(rec);
        saveLocal();
        applyStruct();
        buildIndex();
        // 展开父节点，便于看到新增项
        state.expanded.add(parentId);
        let cur = parentOf.get(parentId);
        while (cur) { state.expanded.add(cur.id); cur = parentOf.get(cur.id); }
        renderTree();
        renderView();
        select(childType, id);
        toast("已新增「" + name + "」");
      },
    });
  }
  function isBookType(type) { return type === "book"; }

  function renderStats() {
    const meta = DATA.meta;
    let areaCount = 0, subCount = 0, jiebeiCount = 0;
    DATA.maps.forEach(function (m) {
      areaCount += m.areas.length;
      m.areas.forEach(function (a) {
        subCount += a.subareas.length;
        a.subareas.forEach(function (s) { jiebeiCount += s.jiebei.length; });
      });
    });
    const items = [
      [DATA.maps.length || meta.mapCount, "大地图"], [areaCount, "小地图"], [subCount, "分区"],
      [jiebeiCount, "界碑"],
      [DATA.books.length, "博物志条目"],
    ];
    document.getElementById("statbar").innerHTML = items.map(function (it) {
      return '<div class="stat"><b>' + it[0] + "</b>" + it[1] + "</div>";
    }).join("");
  }

  /* ---------- 拖拽：调整从属关系 / 同级顺序 ---------- */
  const CHILD_OF = { map: null, area: "map", sub: "area", jiebei: "sub" };
  let dragState = null;
  function isDescendant(ancestorType, ancestorId, type, id) {
    let cur = parentOf.get(id);
    while (cur) {
      if (cur.type === ancestorType && cur.id === ancestorId) return true;
      cur = parentOf.get(cur.id);
    }
    return false;
  }
  // mode=into 目标为上一级（成为子级）；mode=sort 同父同级（调整顺序）
  // mode=sibling 同级但不同父（移到目标所在父下，成为目标的同级）
  function dropInfo(srcType, srcId, dstType, dstId) {
    if (srcId === dstId) return null;
    if (isDescendant(srcType, srcId, dstType, dstId)) return null;
    if (CHILD_OF[srcType] === dstType) return { mode: "into" };
    if (srcType === dstType) {
      const a = parentOf.get(srcId), b = parentOf.get(dstId);
      if (a && b && a.type === b.type && a.id === b.id) return { mode: "sort", parentId: a.id };
      if (b) return { mode: "sibling", parentId: b.id, parentType: b.type };
    }
    return null;
  }
  function dragPos(e, row) {
    const r = row.getBoundingClientRect();
    return (e.clientY - r.top) < r.height / 2 ? "before" : "after";
  }
  function moveInto(srcId, srcType, parentId, pos) {
    const src = findContainer(srcType, srcId);
    const list = childListOf(objByIdAny(parentId));
    if (!src || !list) return false;
    const node = src.list.splice(src.idx, 1)[0];
    list.splice(pos === "before" ? 0 : list.length, 0, node);
    return true;
  }
  function sortSibling(srcId, dstId, srcType, pos) {
    const src = findContainer(srcType, srcId);
    if (!src) return false;
    const list = src.list;
    const from = list.findIndex(function (x) { return x.id === srcId; });
    if (from < 0) return false;
    const node = list.splice(from, 1)[0];
    let to = list.findIndex(function (x) { return x.id === dstId; });
    if (to < 0) { list.splice(from, 0, node); return false; }
    if (pos === "after") to += 1;
    list.splice(to, 0, node);
    return true;
  }
  // 移到目标所在的父下，插到目标前/后（跨父的同级移动）
  function moveIntoSibling(srcId, srcType, dstId, parentId, pos) {
    const src = findContainer(srcType, srcId);
    const list = childListOf(objByIdAny(parentId));
    if (!src || !list) return false;
    const node = src.list.splice(src.idx, 1)[0];
    let to = list.findIndex(function (x) { return x.id === dstId; });
    if (to < 0) to = list.length - 1;
    if (pos === "after") to += 1;
    list.splice(to, 0, node);
    return true;
  }
  document.addEventListener("dragstart", function (e) {
    const row = e.target.closest && e.target.closest("[data-drag-type]");
    if (!row) return;
    const type = row.getAttribute("data-drag-type");
    const id = row.getAttribute("data-drag-id");
    if (!get(type, id)) { e.preventDefault(); return; }
    dragState = { type: type, id: id };
    try { e.dataTransfer.setData("text/plain", type + ":" + id); e.dataTransfer.effectAllowed = "move"; } catch (err) {}
    row.classList.add("dragging");
  });
  function clearDropMarks() {
    document.querySelectorAll(".tree-row.drop-ok, .tree-row.drop-no, .tree-row.drop-before, .tree-row.drop-after").forEach(function (r) {
      r.classList.remove("drop-ok", "drop-no", "drop-before", "drop-after");
    });
  }
  document.addEventListener("dragover", function (e) {
    if (!dragState) return;
    const row = e.target.closest && e.target.closest("[data-drag-type]");
    if (!row) return;
    const dt = row.getAttribute("data-drag-type");
    const did = row.getAttribute("data-drag-id");
    const info = dropInfo(dragState.type, dragState.id, dt, did);
    e.preventDefault();
    e.dataTransfer.dropEffect = info ? "move" : "none";
    clearDropMarks();
    if (!info) row.classList.add("drop-no");
    else if (info.mode === "into") row.classList.add("drop-ok");
    else row.classList.add(dragPos(e, row) === "before" ? "drop-before" : "drop-after");
  });
  document.addEventListener("dragleave", function (e) {
    const row = e.target.closest && e.target.closest("[data-drag-type]");
    if (row) row.classList.remove("drop-ok", "drop-no", "drop-before", "drop-after");
  });
  document.addEventListener("drop", function (e) {
    if (!dragState) return;
    const row = e.target.closest && e.target.closest("[data-drag-type]");
    if (!row) { clearDrag(); return; }
    e.preventDefault();
    const dt = row.getAttribute("data-drag-type");
    const did = row.getAttribute("data-drag-id");
    const src = dragState;
    const info = dropInfo(src.type, src.id, dt, did);
    const pos = dragPos(e, row);
    clearDrag();
    if (!info) { toast("不能移动到该层级或调整顺序"); return; }
    let ok = false;
    if (info.mode === "into") {
      const from = parentOf.get(src.id) || null;
      ok = moveInto(src.id, src.type, did, pos);
      if (ok) {
        // 覆盖同 id 的旧 move，最终目标以最后一次为准
        struct.moves = struct.moves.filter(function (m) { return m.id !== src.id; });
        struct.moves.push({ id: src.id, type: src.type, from: from, to: { type: dt, id: did } });
        if (from) snapshotOrder(from.id);
        snapshotOrder(did);
        if (state.search.trim()) state.searchFolded.delete(did);
        else state.expanded.add(did);
      }
    } else if (info.mode === "sibling") {
      const from = parentOf.get(src.id) || null;
      ok = moveIntoSibling(src.id, src.type, did, info.parentId, pos);
      if (ok) {
        struct.moves = struct.moves.filter(function (m) { return m.id !== src.id; });
        struct.moves.push({ id: src.id, type: src.type, from: from, to: { type: info.parentType, id: info.parentId } });
        if (from) snapshotOrder(from.id);
        snapshotOrder(info.parentId);
        if (state.search.trim()) state.searchFolded.delete(info.parentId);
        else state.expanded.add(info.parentId);
      }
    } else {
      ok = sortSibling(src.id, did, src.type, pos);
      if (ok) snapshotOrder(info.parentId);
    }
    if (!ok) return;
    saveLocal();
    buildIndex();
    renderTree();
    renderView();
    toast(info.mode === "sort"
      ? "已调整「" + nameOf(get(src.type, src.id)) + "」的顺序"
      : "已把「" + nameOf(get(src.type, src.id)) + "」移到「" +
        nameOf(get(info.mode === "into" ? dt : info.parentType, info.mode === "into" ? did : info.parentId)) + "」下");
  });
  document.addEventListener("dragend", clearDrag);
  function clearDrag() {
    dragState = null;
    clearDropMarks();
    document.querySelectorAll(".tree-row.dragging").forEach(function (r) { r.classList.remove("dragging"); });
  }

  /* ---------- 事件 ---------- */
  document.addEventListener("click", function (e) {
    const gbtn = e.target.closest("[data-global]");
    if (gbtn) {
      const val = Number(gbtn.getAttribute("data-global"));
      const hadOverride = Object.keys(levels.maps).length > 0;
      levels.global = val;
      levels.maps = {};
      saveLevels();
      syncLevelSwitch();
      renderTree();
      renderView();
      toast("全局层级已切到 " + val + " 级" + (hadOverride ? "，单张地图的设置已一并跟随" : ""));
      return;
    }
    const lbtn = e.target.closest("[data-level]");
    if (lbtn) {
      const mapId = mapIdOf(state.selected.type, state.selected.id);
      if (!mapId) return;
      const val = Number(lbtn.getAttribute("data-level"));
      const m = get("map", mapId);
      if (!val) delete levels.maps[mapId];
      else levels.maps[mapId] = val;
      saveLevels();
      renderTree();
      renderView();
      toast(val
        ? "「" + nameOf(m) + "」已设为 " + val + " 级"
        : "「" + nameOf(m) + "」已跟随全局 " + levels.global + " 级");
      return;
    }
    const act = e.target.closest("[data-act]");
    if (act) {
      e.preventDefault();
      e.stopPropagation();
      const type = act.getAttribute("data-type");
      const id = act.getAttribute("data-id");
      const action = act.getAttribute("data-act");
      if (action === "at") doEditAreaText(id, act.getAttribute("data-kind"), act.getAttribute("data-idx"));
      else if (action === "edit") doEdit(type, id);
      else if (action === "add") doAdd(type, id);
      else if (action === "link") doLinkBook(id);
      else if (action === "linkadd") doPickBooks(type, id);
      else confirmDelete(type, id);
      return;
    }
    const toggle = e.target.closest("[data-toggle]");
    if (toggle) {
      e.preventDefault();
      e.stopPropagation();
      toggleNode(toggle.getAttribute("data-toggle"), toggle.getAttribute("data-id"));
      return;
    }
    const chip = e.target.closest("[data-filter]");
    if (chip) {
      state.bookFilter = chip.getAttribute("data-filter");
      renderView();
      return;
    }
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      // 切标签即退出搜索状态，避免「搜索优先」把列表挡住
      if (state.search) {
        state.search = "";
        document.getElementById("search").value = "";
        renderTree();
      }
      switchTab(tab.getAttribute("data-tab"));
      renderView();
      return;
    }
    const places = e.target.closest("[data-places]");
    if (places) {
      e.preventDefault();
      e.stopPropagation();
      doShowPlaces(places.getAttribute("data-places"));
      return;
    }
    const goto = e.target.closest("[data-goto]");
    if (goto) {
      e.preventDefault();
      const gt = goto.getAttribute("data-goto");
      const gid = goto.getAttribute("data-gid");
      closeModal();
      select(gt, gid);
      return;
    }
    const row = e.target.closest("[data-select]");
    if (row) {
      activate(row.getAttribute("data-select"), row.getAttribute("data-id"), row.classList.contains("tree-row"));
      return;
    }
    if (e.target.closest("#modal-cancel") || e.target.closest("[data-close]")) closeModal();
    if (e.target.closest("#modal-ok") && modalState) {
      const values = {};
      document.querySelectorAll("#modal-fields [data-field]").forEach(function (input) {
        values[input.getAttribute("data-field")] = input.value;
      });
      const fn = modalState.onOk;
      closeModal();
      if (fn) fn(values);
      return;
    }
    if (e.target.closest("#add-map")) {
      openModal({
        title: "新增大地图",
        desc: "在层级树最下方新增一个一级地图。新建条目保存在本机浏览器，可再拖动调整层级。",
        fields: [{ key: "name", label: "名称" }],
        onOk: function (values) {
          const name = String(values.name || "").trim();
          if (!name) { toast("名称不能为空"); return; }
          const id = "new-map-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
          struct.adds.push({ id: id, type: "map", parent: { type: "root", id: "" }, name: name });
          saveLocal();
          applyStruct();
          buildIndex();
          renderStats();
          state.expanded.add(id);
          renderTree();
          select("map", id);
          toast("已新增大地图「" + name + "」");
        },
      });
      return;
    }
    if (e.target.closest("#collapse-all")) {
      collapseAll();
      return;
    }
    if (e.target.closest("#export-btn")) {
      const payload = {
        exportedAt: new Date().toISOString(),
        edits: edits,
        deleted: [...deleted],
        struct: struct,
        levels: levels,
      };
      const d = new Date();
      const pad = function (n) { return String(n).padStart(2, "0"); };
      const name = "yanyun-改动-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".json";
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast("已导出 " + name);
      return;
    }
    if (e.target.closest("#reset-btn")) {
      openModal({
        title: "恢复默认数据",
        desc: "将清除本机保存的所有编辑、删除与层级设置，重新载入 wiki 原始内容。",
        fields: [], okText: "确认恢复",
        onOk: function () { localStorage.removeItem(LS_EDITS); localStorage.removeItem(LS_DELETED); localStorage.removeItem(LS_STRUCT); localStorage.removeItem(LS_LEVELS); location.reload(); },
      });
      return;
    }
    if (e.target.closest("#clear-search")) {
      const input = document.getElementById("search");
      input.value = "";
      state.search = "";
      renderTree();
      renderView();
      return;
    }
  });

  /* ---------- 关联编辑器 / 勾选面板 ---------- */
  document.addEventListener("click", function (e) {
    const rm = e.target.closest("[data-le-remove]");
    if (rm && linkCtx) {
      e.preventDefault();
      linkCtx.draft.splice(Number(rm.getAttribute("data-le-remove")), 1);
      redrawLinkEditor();
      return;
    }
    const add = e.target.closest("[data-le-add]");
    if (add && linkCtx) {
      e.preventDefault();
      addLinkFromSelects();
      return;
    }
  });
  document.addEventListener("change", function (e) {
    const sel = e.target.closest("[data-le]");
    if (sel && linkCtx) {
      const key = sel.getAttribute("data-le");
      if (key === "map") {
        const m = DATA.maps.filter(function (x) { return x.id === sel.value; })[0];
        linkCtx.mapId = sel.value;
        linkCtx.areaId = m && m.areas[0] ? m.areas[0].id : "";
        linkCtx.subId = "";
        linkCtx.jiebeiId = "";
        redrawLinkEditor();
        return;
      }
      if (key === "area") {
        linkCtx.areaId = sel.value;
        linkCtx.subId = "";
        linkCtx.jiebeiId = "";
        redrawLinkEditor();
        return;
      }
      if (key === "sub") {
        linkCtx.subId = sel.value;
        linkCtx.jiebeiId = "";
        redrawLinkEditor();
        return;
      }
      if (key === "jiebei") { linkCtx.jiebeiId = sel.value; return; }
    }
    const pick = e.target.closest("[data-pick]");
    if (pick && pickCtx) {
      if (pick.checked) pickCtx.sel.add(pick.getAttribute("data-pick"));
      else pickCtx.sel.delete(pick.getAttribute("data-pick"));
    }
  });
  document.addEventListener("input", function (e) {
    if (!e.target.closest("[data-pick-filter]") || !pickCtx) return;
    pickCtx.filter = e.target.value;
    const box = document.getElementById("pick-list");
    if (box) box.innerHTML = pickRowsHtml();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeModal();
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-toggle]")) {
      e.preventDefault();
      toggleNode(e.target.getAttribute("data-toggle"), e.target.getAttribute("data-id"));
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-select]") && !e.target.matches("input,textarea")) {
      e.preventDefault();
      activate(e.target.getAttribute("data-select"), e.target.getAttribute("data-id"), e.target.classList.contains("tree-row"));
    }
  });

  document.getElementById("search").addEventListener("input", function (e) {
    state.search = e.target.value;
    renderTree();
    renderView();
  });

  function syncLevelSwitch() {
    document.querySelectorAll("[data-global]").forEach(function (b) {
      b.classList.toggle("on", Number(b.getAttribute("data-global")) === levels.global);
    });
  }

  /* ---------- 顶部栏 / 侧栏高度：让搜索框始终留在画面上 ---------- */
  function fitChrome() {
    const top = document.querySelector(".topbar");
    const stat = document.getElementById("statbar");
    if (!top || !stat) return;
    const topH = Math.round(top.getBoundingClientRect().height);
    const statH = Math.round(stat.getBoundingClientRect().height);
    const root = document.documentElement.style;
    root.setProperty("--top-h", topH + "px");
    root.setProperty("--sb-top", (topH + statH) + "px");
  }
  window.addEventListener("resize", fitChrome);

  /* ---------- 启动 ---------- */
  applyLocal();
  applyStruct();
  applyBookLinks();
  buildIndex();
  renderStats();
  fitChrome();
  syncLevelSwitch();
  renderTree();
  renderView();
})();
