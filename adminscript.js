document.addEventListener("DOMContentLoaded", () => {
  const connectBtn      = document.getElementById("connect-btn");
  const connectStatus   = document.getElementById("connect-status");
  const searchInput     = document.getElementById("search-input");
  const categoryFilter  = document.getElementById("category-filter");
  const sortSelect      = document.getElementById("sort-select");
  const addBtn          = document.getElementById("add-btn");
  const tbody           = document.getElementById("product-table-body");
  const unsupportedBox  = document.getElementById("unsupported-banner");
  const resultCount     = document.getElementById("result-count");
  const toastContainer  = document.getElementById("toast-container");
  const lightboxOverlay = document.getElementById("lightbox-overlay");
  const lightboxImg     = document.getElementById("lightbox-img");

  const formatMoney = n => Number(n || 0).toLocaleString("en-US");

  const gapSummary      = document.getElementById("gap-summary");

  let rootHandle, productsFileHandle, categoriesFileHandle, imgDirHandle, cadDirHandle;
  let products = [];
  let categories = [];
  // Filenames actually present in img/ and cad/, scanned on connect. The
  // completeness check compares against these rather than probing the
  // server, so it reflects the folder on disk. Names are matched exactly
  // (case included) because GitHub Pages is case-sensitive.
  let imgFiles = new Set();
  let cadFiles = new Set();
  // Completeness filter: "" (off), a GAPS key, or "draft".
  let activeGap = "";
  let includeEol = false;
  // A folder handle restored from IndexedDB that still needs the user to
  // re-grant permission (only possible from a click).
  let pendingHandle = null;

  // ─── Image cache busting ───────────────────────────────────────
  // The browser caches img/<code>.png by URL, so a freshly written file would
  // keep showing the old picture. Stamp a version onto files we overwrite.
  const imgVersions = new Map();
  const bumpImg  = filename => imgVersions.set(filename, Date.now());
  const imgSrc   = filename => {
    const v = imgVersions.get(filename);
    return v ? `img/${filename}?v=${v}` : `img/${filename}`;
  };

  // ─── Folder handle persistence ─────────────────────────────────
  // Directory handles survive a page reload if stored in IndexedDB, so an
  // accidental refresh no longer forces a full re-pick of the project folder.
  const IDB_NAME = "matrix-admin", IDB_STORE = "handles", IDB_KEY = "root";

  function idbRequest(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(IDB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const req = action(db.transaction(IDB_STORE, mode).objectStore(IDB_STORE));
        req.onsuccess = () => { resolve(req.result); db.close(); };
        req.onerror   = () => { reject(req.error);   db.close(); };
      };
    });
  }
  const storeRootHandle  = handle => idbRequest("readwrite", s => s.put(handle, IDB_KEY));
  const loadRootHandle   = ()     => idbRequest("readonly",  s => s.get(IDB_KEY));

  // ─── Toast notifications ───────────────────────────────────────
  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.classList.add("toast-out"), 2200);
    setTimeout(() => toast.remove(), 2600);
  }

  // ─── Image lightbox (click any thumbnail to enlarge) ───────────
  function openLightbox(src) {
    lightboxImg.src = src;
    lightboxOverlay.hidden = false;
  }
  lightboxOverlay.addEventListener("click", () => { lightboxOverlay.hidden = true; });

  // ─── Feature detection ─────────────────────────────────────────
  if (!window.showDirectoryPicker) {
    unsupportedBox.hidden = false;
    connectBtn.disabled = true;
    connectBtn.title = "This browser doesn't support the File System Access API";
  }

  // ─── Connect / load ─────────────────────────────────────────────
  // Opens the three handles the tool writes through and unlocks the UI.
  async function connectTo(handle) {
    productsFileHandle   = await handle.getFileHandle("products.json", { create: false });
    categoriesFileHandle = await handle.getFileHandle("categories.json", { create: false });
    imgDirHandle         = await handle.getDirectoryHandle("img", { create: false });
    // cad/ is optional — without it every part simply reads as "No CAD".
    cadDirHandle         = await handle.getDirectoryHandle("cad", { create: false }).catch(() => null);
    rootHandle = handle;
    pendingHandle = null;

    await loadData();
    [imgFiles, cadFiles] = await Promise.all([listFileNames(imgDirHandle), listFileNames(cadDirHandle)]);
    populateCategoryFilter();

    connectStatus.textContent = `Connected: ${rootHandle.name}`;
    connectBtn.textContent = "Reconnect";
    searchInput.disabled = false;
    categoryFilter.disabled = false;
    sortSelect.disabled = false;
    addBtn.disabled = false;
    applyFilters();
  }

  connectBtn.addEventListener("click", async () => {
    const originalLabel = connectBtn.textContent;
    connectBtn.disabled = true;
    connectBtn.textContent = "Connecting…";
    try {
      // Resume the remembered folder if there is one (one click, no picker).
      // Once connected, "Reconnect" always means "pick a different folder".
      let handle = null;
      if (!rootHandle && pendingHandle) {
        const perm = await pendingHandle.requestPermission({ mode: "readwrite" });
        if (perm === "granted") handle = pendingHandle;
      }
      if (!handle) handle = await window.showDirectoryPicker({ mode: "readwrite" });

      await connectTo(handle);
      storeRootHandle(handle).catch(() => { /* remembering is best-effort */ });
      showToast(`Connected — ${products.length} parts loaded.`);
    } catch (err) {
      connectBtn.textContent = originalLabel;
      if (err.name !== "AbortError") {
        showToast("Failed to connect folder: " + err.message, "error");
      }
    } finally {
      connectBtn.disabled = false;
    }
  });

  // Try to pick the connection back up after a reload.
  (async function restoreConnection() {
    if (!window.showDirectoryPicker) return;
    let handle;
    try { handle = await loadRootHandle(); } catch { return; }
    if (!handle) return;

    if (await handle.queryPermission({ mode: "readwrite" }) === "granted") {
      try {
        await connectTo(handle);
        showToast(`Reconnected to ${handle.name} — ${products.length} parts loaded.`);
        return;
      } catch { /* folder moved or renamed — fall through to a manual pick */ }
    }
    pendingHandle = handle;
    connectBtn.textContent = "Reconnect";
    connectStatus.textContent = `Last used: ${handle.name} — click Reconnect to continue.`;
  })();

  async function loadData() {
    const [productsFile, categoriesFile] = await Promise.all([
      productsFileHandle.getFile(),
      categoriesFileHandle.getFile(),
    ]);
    products = JSON.parse(await productsFile.text());
    categories = JSON.parse(await categoriesFile.text());
  }

  async function persistProducts() {
    if (!productsFileHandle) {
      throw new Error("not connected to the project folder — click Reconnect first");
    }
    const writable = await productsFileHandle.createWritable();
    await writable.write(JSON.stringify(products, null, 2));
    await writable.close();
  }

  async function listFileNames(dirHandle) {
    const names = new Set();
    if (!dirHandle) return names;
    for await (const [name, entry] of dirHandle.entries()) {
      if (entry.kind === "file") names.add(name);
    }
    return names;
  }

  // Every write of a product goes through this so the keys land in one
  // stable order, and so fields the form doesn't know about survive.
  const KEY_ORDER = [
    "code", "name", "category", "subCategory", "price", "weight", "pack", "moq", "eol",
    "description", "specs", "photos", "cad", "cadNA", "draft",
  ];
  function orderKeys(obj) {
    const out = {};
    KEY_ORDER.forEach(k => { if (obj[k] !== undefined) out[k] = obj[k]; });
    Object.keys(obj).forEach(k => { if (!(k in out) && obj[k] !== undefined) out[k] = obj[k]; });
    return out;
  }

  // ─── Completeness check ────────────────────────────────────────
  // CAD has three states. A part resolves its files the same way the
  // storefront does: an explicit `cad` list wins, otherwise cad/<code>.step
  // (or .STEP). `cadNA` marks parts that will never have CAD (bundles,
  // cables) so they stop counting as missing.
  function cadStatus(p) {
    if (p.cadNA) return "na";
    if (Array.isArray(p.cad) && p.cad.length) {
      return p.cad.every(f => cadFiles.has(f)) ? "ok" : "missing";
    }
    return cadFiles.has(`${p.code}.step`) || cadFiles.has(`${p.code}.STEP`) ? "ok" : "missing";
  }

  const GAPS = [
    { key: "cad",         label: "No CAD",         test: p => cadStatus(p) === "missing" },
    { key: "image",       label: "No image",       test: p => !imgFiles.has(`${p.code}.png`) },
    { key: "description", label: "No description", test: p => !p.description },
    { key: "specs",       label: "No specs",       test: p => !p.specs || !Object.keys(p.specs).length },
    { key: "price",       label: "No price",       test: p => !p.price },
  ];
  const hasDraft = p => !!p.draft && (!!p.draft.description || !!p.draft.specs);

  function matchesGap(p, key) {
    if (!key) return true;
    if (key === "draft") return hasDraft(p);
    const gap = GAPS.find(g => g.key === key);
    return gap ? gap.test(p) : true;
  }

  // CAD files nothing points at: not any part's default name, not in any
  // part's `cad` list. These are the ones worth assigning by hand.
  function unassignedCadFiles() {
    const used = new Set();
    products.forEach(p => {
      used.add(`${p.code}.step`);
      used.add(`${p.code}.STEP`);
      (p.cad || []).forEach(f => used.add(f));
    });
    return [...cadFiles].filter(f => !used.has(f)).sort((a, b) => a.localeCompare(b));
  }

  function renderSummary() {
    gapSummary.hidden = false;
    gapSummary.innerHTML = "";
    const scope = products.filter(p => includeEol || !p.eol);

    const makeChip = (key, label, count, extraClass) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "gap-chip" + (extraClass ? " " + extraClass : "") + (activeGap === key ? " active" : "");
      chip.title = activeGap === key ? "Click to clear this filter" : "Click to show only these parts";
      const n = document.createElement("strong");
      n.textContent = count;
      chip.append(n, ` ${label}`);
      chip.addEventListener("click", () => {
        activeGap = activeGap === key ? "" : key;
        applyFilters();
      });
      return chip;
    };

    GAPS.forEach(g => gapSummary.appendChild(makeChip(g.key, g.label, scope.filter(g.test).length)));
    gapSummary.appendChild(makeChip("draft", "Draft to review", scope.filter(hasDraft).length, "draft"));

    const eolLabel = document.createElement("label");
    eolLabel.className = "gap-eol-toggle";
    const eolBox = document.createElement("input");
    eolBox.type = "checkbox";
    eolBox.checked = includeEol;
    eolBox.addEventListener("change", () => { includeEol = eolBox.checked; applyFilters(); });
    eolLabel.append(eolBox, " Include EOL parts");
    gapSummary.appendChild(eolLabel);

    const orphans = unassignedCadFiles().length;
    if (orphans) {
      const note = document.createElement("span");
      note.className = "gap-note";
      note.textContent = `${orphans} file${orphans === 1 ? "" : "s"} in cad/ not assigned to any part`;
      note.title = "Open a part's Edit form to assign one of these files to it.";
      gapSummary.appendChild(note);
    }
  }

  // Read-only rendering of a pending draft (table row + edit form).
  function buildDraftPreview(draft) {
    const box = document.createElement("div");
    box.className = "draft-preview";
    if (draft.description) {
      const desc = document.createElement("p");
      desc.textContent = draft.description;
      box.appendChild(desc);
    }
    if (draft.specs) {
      const list = document.createElement("dl");
      Object.entries(draft.specs).forEach(([label, value]) => {
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        list.append(dt, dd);
      });
      box.appendChild(list);
    }
    return box;
  }

  // Approve moves the draft into the live fields (which is what publishes
  // it — the storefront never reads `draft`); discard just drops it.
  async function resolveDraft(code, approve) {
    const idx = products.findIndex(p => p.code === code);
    if (idx < 0 || !products[idx].draft) return;
    if (!approve && !confirm(`Discard the draft for ${code}?`)) return;

    const snapshot = products.slice();
    const next = { ...products[idx] };
    const draft = next.draft;
    delete next.draft;
    if (approve) {
      if (draft.description) next.description = draft.description;
      if (draft.specs) next.specs = { ...(next.specs || {}), ...draft.specs };
    }
    products[idx] = orderKeys(next);

    try {
      await persistProducts();
    } catch (err) {
      products = snapshot;
      showToast("Failed to write products.json: " + err.message, "error");
      return;
    }
    applyFilters();
    showToast(approve ? `${code} draft approved.` : `${code} draft discarded.`);
  }

  function populateCategoryFilter() {
    categoryFilter.innerHTML = `<option value="">All Categories</option>`;
    categories.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = c.name;
      categoryFilter.appendChild(opt);
    });
  }

  // ─── Filtering / sorting / table rendering ─────────────────────
  searchInput.addEventListener("input", applyFilters);
  categoryFilter.addEventListener("change", applyFilters);
  sortSelect.addEventListener("change", applyFilters);

  function applyFilters() {
    renderSummary();
    renderTable(searchInput.value, categoryFilter.value, sortSelect.value);
  }

  function renderTable(filterText, categoryValue, sortValue) {
    const q = (filterText || "").trim().toLowerCase();
    tbody.innerHTML = "";

    let filtered = products.filter(p => {
      // A completeness filter follows the same EOL scope as the counts above
      // it, so a chip's number always equals the rows it shows.
      if (activeGap && !includeEol && p.eol) return false;
      if (!matchesGap(p, activeGap)) return false;
      if (categoryValue && p.category !== categoryValue) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });

    filtered = sortProducts(filtered, sortValue);

    resultCount.textContent = `Showing ${filtered.length} of ${products.length} parts`;

    filtered.forEach(p => {
      const tr = document.createElement("tr");

      const imgTd = document.createElement("td");
      const thumbSrc = imgSrc(`${p.code}.png`);
      const img = document.createElement("img");
      img.src = thumbSrc;
      img.alt = p.code;
      img.className = "admin-thumb";
      img.title = "Click to enlarge";
      img.onerror = function () { this.style.visibility = "hidden"; };
      img.addEventListener("click", () => openLightbox(thumbSrc));
      imgTd.appendChild(img);

      const codeTd = document.createElement("td");
      codeTd.textContent = p.code;
      codeTd.className = "mono";

      const nameTd = document.createElement("td");
      nameTd.textContent = p.name;

      const catTd = document.createElement("td");
      catTd.textContent = p.subCategory ? `${p.category} / ${p.subCategory}` : p.category;

      const priceTd = document.createElement("td");
      priceTd.textContent = p.price === 0 ? "Price on request" : `NT$${formatMoney(p.price)}`;

      const moqTd = document.createElement("td");
      moqTd.textContent = p.moq;

      const eolTd = document.createElement("td");
      eolTd.textContent = p.eol ? "EOL" : "";

      // Status: the CAD state always, then one chip per remaining gap.
      const statusTd = document.createElement("td");
      statusTd.className = "status-cell";
      const addChip = (text, kind, title) => {
        const chip = document.createElement("span");
        chip.className = `chip ${kind}`;
        chip.textContent = text;
        if (title) chip.title = title;
        statusTd.appendChild(chip);
      };
      const cad = cadStatus(p);
      if (cad === "ok") {
        addChip("CAD", "ok", Array.isArray(p.cad) && p.cad.length ? p.cad.join(", ") : "Found in cad/");
      } else if (cad === "na") {
        addChip("CAD n/a", "na", "Marked as not needing a CAD file");
      } else {
        addChip("No CAD", "missing", Array.isArray(p.cad) && p.cad.length
          ? "Listed file(s) not found in cad/: " + p.cad.filter(f => !cadFiles.has(f)).join(", ")
          : `Expected cad/${p.code}.step`);
      }
      GAPS.filter(g => g.key !== "cad" && g.test(p)).forEach(g => addChip(g.label, "gap"));
      if (hasDraft(p)) addChip("Draft", "draft", "Has drafted content waiting for review");

      // Reviewing drafts: show the drafted text inline with approve/discard.
      if (activeGap === "draft" && hasDraft(p)) {
        const review = buildDraftPreview(p.draft);
        const reviewActions = document.createElement("div");
        reviewActions.className = "draft-actions";
        const approveBtn = document.createElement("button");
        approveBtn.type = "button";
        approveBtn.className = "row-btn approve";
        approveBtn.textContent = "Approve";
        approveBtn.addEventListener("click", () => resolveDraft(p.code, true));
        const discardBtn = document.createElement("button");
        discardBtn.type = "button";
        discardBtn.className = "row-btn danger";
        discardBtn.textContent = "Discard";
        discardBtn.addEventListener("click", () => resolveDraft(p.code, false));
        reviewActions.append(approveBtn, discardBtn);
        review.appendChild(reviewActions);
        nameTd.appendChild(review);
      }

      const actionsTd = document.createElement("td");
      actionsTd.className = "actions-cell";

      const editBtn = document.createElement("button");
      editBtn.textContent = "Edit";
      editBtn.className = "row-btn";
      editBtn.type = "button";
      editBtn.addEventListener("click", () => openProductForm(p));

      const delBtn = document.createElement("button");
      delBtn.textContent = "Delete";
      delBtn.className = "row-btn danger";
      delBtn.type = "button";
      delBtn.addEventListener("click", () => deleteProduct(p.code));

      actionsTd.appendChild(editBtn);
      actionsTd.appendChild(delBtn);

      tr.append(imgTd, codeTd, nameTd, catTd, priceTd, moqTd, eolTd, statusTd, actionsTd);
      tbody.appendChild(tr);
    });
  }

  function sortProducts(list, sortValue) {
    const sorted = [...list];
    switch (sortValue) {
      case "code":
        sorted.sort((a, b) => a.code.localeCompare(b.code));
        break;
      case "name":
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "price-asc":
        sorted.sort((a, b) => a.price - b.price);
        break;
      case "price-desc":
        sorted.sort((a, b) => b.price - a.price);
        break;
      case "category":
      default:
        sorted.sort((a, b) => {
          const catCompare = a.category.localeCompare(b.category);
          if (catCompare !== 0) return catCompare;
          return (a.subCategory || "").localeCompare(b.subCategory || "");
        });
    }
    return sorted;
  }

  // ─── Add / edit form ────────────────────────────────────────────
  addBtn.addEventListener("click", () => openProductForm(null));

  function openProductForm(existing) {
    const isEdit = !!existing;
    const specsEntries = existing && existing.specs ? Object.entries(existing.specs) : [];
    const currentImgSrc = isEdit ? `img/${existing.code}.png` : "";

    const overlay = document.createElement("div");
    overlay.className = "admin-modal-overlay";
    overlay.innerHTML = `
      <div class="admin-modal">
        <h2>${isEdit ? "Edit Part" : "Add New Part"}</h2>
        <form id="product-form">
          <div class="form-row">
            <label>Code</label>
            <div class="field-hint">Unique part number. Used as the image/file name, so it can't be changed once created.</div>
            <input name="code" type="text" value="${existing ? existing.code : ""}" ${isEdit ? "disabled" : ""} required>
          </div>
          <div class="form-row">
            <label>Name</label>
            <input name="name" type="text" value="${existing ? existing.name : ""}" required>
          </div>
          <div class="form-row">
            <label>Category</label>
            <select name="category" required></select>
          </div>
          <div class="form-row" id="subcategory-row" hidden>
            <label>Subcategory</label>
            <select name="subCategory"></select>
          </div>
          <div class="form-row">
            <label>Price (NT$)</label>
            <div class="field-hint">Enter 0 to show "Price on request" instead of a price.</div>
            <input name="price" type="number" min="0" step="1" value="${existing ? existing.price : 0}" required>
          </div>
          <div class="form-row">
            <label>Weight (grams)</label>
            <div class="field-hint">Used to calculate shipping cost at checkout.</div>
            <input name="weight" type="number" min="0" step="1" value="${existing ? existing.weight : 200}" required>
          </div>
          <div class="form-row">
            <label>Pieces per Pack</label>
            <div class="field-hint">How many pieces one unit contains. Price, weight, MOQ and cart quantities all count units. E.g. 100 for screws sold in bags of 100; 1 for parts sold individually.</div>
            <input name="pack" type="number" min="1" step="1" value="${existing && existing.pack ? existing.pack : 1}">
          </div>
          <div class="form-row">
            <label>Minimum Order Quantity (MOQ)</label>
            <div class="field-hint">Advisory only — the storefront warns when a quantity is below this (card, cart and Order Form export) but never blocks it. Counted in packs, so a bag of 100 screws has MOQ 1.</div>
            <input name="moq" type="number" min="1" step="1" value="${existing && existing.moq ? existing.moq : 1}">
          </div>
          <div class="form-row checkbox-row">
            <label><input name="eol" type="checkbox" ${existing && existing.eol ? "checked" : ""}> End of Life (EOL)</label>
            <div class="field-hint">Shows the part as discontinued/greyed out in the storefront.</div>
          </div>
          <div class="form-row">
            <label>Description</label>
            <div class="field-hint">Shown on the part's detail page, above the specs table.</div>
            <textarea name="description" rows="3">${existing && existing.description ? existing.description : ""}</textarea>
          </div>
          <div class="form-row" id="draft-row" hidden>
            <label>Draft waiting for review</label>
            <div class="field-hint">Drafted content — not visible on the storefront. "Use draft" copies it into Description / Specs so you can edit it; it goes live when you press Save.</div>
            <div id="draft-box"></div>
            <div class="draft-actions">
              <button type="button" id="draft-use" class="secondary-btn">Use draft</button>
              <button type="button" id="draft-discard" class="row-btn danger">Discard draft</button>
            </div>
          </div>
          <div class="form-row">
            <label>CAD Files</label>
            <div class="field-hint">Leave the list empty to use <code>cad/&lt;code&gt;.step</code> automatically. Add files here when the names don't match the code (left/right pairs, "_New" revisions…) — the storefront then downloads exactly these.</div>
            <div id="cad-state" class="cad-state"></div>
            <div id="cad-list"></div>
            <div class="cad-add-row">
              <input id="cad-add-input" type="text" list="cad-file-options" placeholder="Type to search files in cad/…" autocomplete="off">
              <datalist id="cad-file-options"></datalist>
              <button type="button" id="cad-add-btn" class="secondary-btn">Add</button>
            </div>
            <label class="cad-na-label"><input name="cadNA" type="checkbox" ${existing && existing.cadNA ? "checked" : ""}> No CAD needed for this part</label>
            <div class="field-hint">For bundles, cables and the like: hides the download button on the storefront and stops the part counting as "No CAD".</div>
          </div>
          <div class="form-row">
            <label>Main Image</label>
            <div class="field-hint">PNG only. Shown everywhere — product grid, cart, detail page, exports. Click the preview to enlarge. Written to disk immediately when selected.</div>
            <img id="image-preview" class="image-preview" src="${currentImgSrc}" alt="" ${currentImgSrc ? "" : "hidden"}>
            <input id="main-image-input" type="file" accept="image/png">
          </div>
          <div class="form-row">
            <label>Additional Photos</label>
            <div class="field-hint">Shown in the photo gallery on the part's detail page. Use "Set as Main" to swap one of these into the main image slot above. Removing a photo here only removes it from the gallery — it does not delete the file.</div>
            <div id="photo-list"></div>
            <input id="add-photo-input" type="file" accept="image/png" multiple>
          </div>
          <div class="form-row">
            <label>Specs</label>
            <div class="field-hint">Shown as a table on the part's detail page (e.g. Material → Aluminum).</div>
            <div id="specs-rows"></div>
            <button type="button" id="add-spec-row" class="secondary-btn">+ Add Spec Row</button>
          </div>
          <div id="form-error" class="form-error"></div>
          <div class="form-actions">
            <button type="button" id="form-cancel" class="secondary-btn">Cancel</button>
            <button type="submit" class="primary-btn">Save</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(overlay);

    const form = overlay.querySelector("#product-form");
    const categorySelect = form.querySelector("select[name=category]");
    const subRow = overlay.querySelector("#subcategory-row");
    const subSelect = form.querySelector("select[name=subCategory]");
    const specsRows = overlay.querySelector("#specs-rows");
    const errorBox = overlay.querySelector("#form-error");
    const imagePreview = overlay.querySelector("#image-preview");
    const mainImageInput = overlay.querySelector("#main-image-input");
    const addPhotoInput = overlay.querySelector("#add-photo-input");
    const photoListEl = overlay.querySelector("#photo-list");
    const codeInput = form.querySelector("input[name=code]");

    let pendingPhotos = existing && existing.photos ? [...existing.photos] : [];

    function getCurrentCode() {
      return codeInput.value.trim();
    }

    async function writeImageFile(filename, file) {
      const handle = await imgDirHandle.getFileHandle(filename, { create: true });
      const writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      imgFiles.add(filename);   // keep the completeness check in step with disk
    }

    async function readImageFile(filename) {
      const handle = await imgDirHandle.getFileHandle(filename, { create: false });
      return handle.getFile();
    }

    function nextPhotoFilename(code) {
      let n = 2;
      while (pendingPhotos.includes(`${code}-${n}.png`)) n++;
      return `${code}-${n}.png`;
    }

    imagePreview.addEventListener("click", () => {
      if (imagePreview.src) openLightbox(imagePreview.src);
    });
    imagePreview.onerror = function () { this.hidden = true; };

    mainImageInput.addEventListener("change", async () => {
      const file = mainImageInput.files[0];
      if (!file) return;
      const code = getCurrentCode();
      if (!code) { showToast("Enter a Code first", "error"); mainImageInput.value = ""; return; }
      if (file.type !== "image/png") { showToast("Image must be a PNG file", "error"); mainImageInput.value = ""; return; }
      try {
        await writeImageFile(`${code}.png`, file);
        bumpImg(`${code}.png`);
        imagePreview.src = URL.createObjectURL(file);
        imagePreview.hidden = false;
        showToast("Main image updated.");
      } catch (err) {
        showToast("Failed to write image: " + err.message, "error");
      }
      mainImageInput.value = "";
    });

    addPhotoInput.addEventListener("change", async () => {
      const code = getCurrentCode();
      if (!code) { showToast("Enter a Code first", "error"); addPhotoInput.value = ""; return; }
      for (const file of Array.from(addPhotoInput.files)) {
        if (file.type !== "image/png") { showToast(`${file.name} is not a PNG, skipped`, "error"); continue; }
        const filename = nextPhotoFilename(code);
        try {
          await writeImageFile(filename, file);
          pendingPhotos.push(filename);
        } catch (err) {
          showToast("Failed to write image: " + err.message, "error");
        }
      }
      addPhotoInput.value = "";
      renderPhotoList();
    });

    async function setAsMain(filename) {
      const code = getCurrentCode();
      if (!code) { showToast("Enter a Code first", "error"); return; }
      try {
        let mainFile = null;
        try { mainFile = await readImageFile(`${code}.png`); } catch { /* no existing main image yet */ }
        const photoFile = await readImageFile(filename);
        if (mainFile) await writeImageFile(filename, mainFile);
        await writeImageFile(`${code}.png`, photoFile);
        bumpImg(`${code}.png`);
        bumpImg(filename);
        imagePreview.src = URL.createObjectURL(photoFile);
        imagePreview.hidden = false;
        renderPhotoList();
        showToast(`${filename} is now the main image.`);
      } catch (err) {
        showToast("Failed to set main image: " + err.message, "error");
      }
    }

    function renderPhotoList() {
      photoListEl.innerHTML = "";
      if (!pendingPhotos.length) {
        photoListEl.innerHTML = `<div class="field-hint">No additional photos yet.</div>`;
        return;
      }
      pendingPhotos.forEach((filename, idx) => {
        const row = document.createElement("div");
        row.className = "photo-row";

        const img = document.createElement("img");
        img.src = imgSrc(filename);
        img.alt = filename;
        img.className = "image-preview small";
        img.onerror = function () { this.style.visibility = "hidden"; };
        img.addEventListener("click", () => openLightbox(img.src));

        const nameSpan = document.createElement("span");
        nameSpan.className = "photo-filename";
        nameSpan.textContent = filename;

        const mainBtn = document.createElement("button");
        mainBtn.type = "button";
        mainBtn.className = "secondary-btn";
        mainBtn.textContent = "Set as Main";
        mainBtn.addEventListener("click", () => setAsMain(filename));

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "row-btn danger";
        removeBtn.textContent = "Remove";
        removeBtn.addEventListener("click", () => {
          pendingPhotos.splice(idx, 1);
          dirty = true;
          renderPhotoList();
        });

        row.append(img, nameSpan, mainBtn, removeBtn);
        photoListEl.appendChild(row);
      });
    }
    renderPhotoList();

    categories.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = c.name;
      categorySelect.appendChild(opt);
    });

    function refreshSubCategory(selectedSubValue) {
      const cat = categories.find(c => c.name === categorySelect.value);
      subSelect.innerHTML = "";
      if (cat && cat.sub && cat.sub.length) {
        subRow.hidden = false;
        cat.sub.forEach(sub => {
          const opt = document.createElement("option");
          opt.value = sub;
          opt.textContent = sub;
          subSelect.appendChild(opt);
        });
        if (selectedSubValue) subSelect.value = selectedSubValue;
      } else {
        subRow.hidden = true;
      }
    }

    if (existing) categorySelect.value = existing.category;
    refreshSubCategory(existing ? existing.subCategory : null);
    categorySelect.addEventListener("change", () => refreshSubCategory(null));

    function addSpecRow(label, value) {
      const row = document.createElement("div");
      row.className = "spec-row";
      row.innerHTML = `
        <input type="text" class="spec-label" placeholder="Label (e.g. Material)">
        <input type="text" class="spec-value" placeholder="Value (e.g. Aluminum)">
        <button type="button" class="row-btn danger spec-remove">Remove</button>
      `;
      // Set through the DOM, not the markup, so quotes in a value survive.
      row.querySelector(".spec-label").value = label || "";
      row.querySelector(".spec-value").value = value || "";
      row.querySelector(".spec-remove").addEventListener("click", () => row.remove());
      specsRows.appendChild(row);
    }
    specsEntries.forEach(([label, value]) => addSpecRow(label, value));
    overlay.querySelector("#add-spec-row").addEventListener("click", () => addSpecRow("", ""));

    // ─── Draft review ───────────────────────────────────────────
    // A draft stays on the product untouched unless it is used or discarded
    // here — an unrelated edit must not silently publish or lose it.
    const draftRow = overlay.querySelector("#draft-row");
    let draftResolved = false;
    if (existing && hasDraft(existing)) {
      draftRow.hidden = false;
      overlay.querySelector("#draft-box").appendChild(buildDraftPreview(existing.draft));

      overlay.querySelector("#draft-use").addEventListener("click", () => {
        const draft = existing.draft;
        if (draft.description) form.querySelector("textarea[name=description]").value = draft.description;
        Object.entries(draft.specs || {}).forEach(([label, value]) => {
          const match = Array.from(specsRows.querySelectorAll(".spec-row"))
            .find(row => row.querySelector(".spec-label").value.trim() === label);
          if (match) match.querySelector(".spec-value").value = value;
          else addSpecRow(label, value);
        });
        draftResolved = true;
        dirty = true;
        draftRow.hidden = true;
        showToast("Draft copied into the form — review it, then Save.");
      });

      overlay.querySelector("#draft-discard").addEventListener("click", () => {
        draftResolved = true;
        dirty = true;
        draftRow.hidden = true;
        showToast("Draft will be discarded when you Save.");
      });
    }

    // ─── CAD files ──────────────────────────────────────────────
    const cadStateEl   = overlay.querySelector("#cad-state");
    const cadListEl    = overlay.querySelector("#cad-list");
    const cadAddInput  = overlay.querySelector("#cad-add-input");
    const cadOptions   = overlay.querySelector("#cad-file-options");
    const cadNaBox     = form.querySelector("input[name=cadNA]");
    let pendingCad = existing && Array.isArray(existing.cad) ? [...existing.cad] : [];

    // Unassigned files first — those are the ones most likely wanted.
    const orphanCad = new Set(unassignedCadFiles());
    [...orphanCad, ...[...cadFiles].filter(f => !orphanCad.has(f)).sort((a, b) => a.localeCompare(b))]
      .forEach(name => {
        const opt = document.createElement("option");
        opt.value = name;
        if (orphanCad.has(name)) opt.label = "unassigned";
        cadOptions.appendChild(opt);
      });

    function renderCad() {
      const state = cadStatus({ code: getCurrentCode(), cad: pendingCad, cadNA: cadNaBox.checked });
      const text = {
        na:      "Not needed — excluded from the missing-CAD list.",
        ok:      pendingCad.length ? "All listed files found in cad/." : `Found cad/${getCurrentCode()}.step automatically.`,
        missing: pendingCad.length ? "A listed file is not in cad/." : "No CAD file found for this part yet.",
      }[state];
      cadStateEl.textContent = text;
      cadStateEl.className = `cad-state ${state}`;

      cadListEl.innerHTML = "";
      pendingCad.forEach((filename, idx) => {
        const row = document.createElement("div");
        row.className = "photo-row";
        const nameSpan = document.createElement("span");
        nameSpan.className = "photo-filename" + (cadFiles.has(filename) ? "" : " not-found");
        nameSpan.textContent = cadFiles.has(filename) ? filename : `${filename} (not in cad/)`;
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "row-btn danger";
        removeBtn.textContent = "Remove";
        removeBtn.addEventListener("click", () => {
          pendingCad.splice(idx, 1);
          dirty = true;
          renderCad();
        });
        row.append(nameSpan, removeBtn);
        cadListEl.appendChild(row);
      });
    }

    function addCadFile() {
      const name = cadAddInput.value;   // not trimmed: some filenames really do contain odd spaces
      if (!name) return;
      if (!cadFiles.has(name)) { showToast(`"${name}" is not a file in cad/`, "error"); return; }
      if (pendingCad.includes(name)) { showToast("That file is already listed", "error"); return; }
      pendingCad.push(name);
      cadAddInput.value = "";
      dirty = true;
      renderCad();
    }
    overlay.querySelector("#cad-add-btn").addEventListener("click", addCadFile);
    cadAddInput.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); addCadFile(); }   // don't submit the whole form
    });
    cadNaBox.addEventListener("change", renderCad);
    codeInput.addEventListener("input", renderCad);
    renderCad();

    // ─── Closing the form ───────────────────────────────────────
    // Anything that can throw away typed-in work asks first. The backdrop also
    // has to check mousedown: selecting text in a field and releasing the mouse
    // outside the dialog reports the overlay as the click target, which used to
    // wipe the whole form.
    let dirty = false;
    form.addEventListener("input", () => { dirty = true; });

    function closeForm(needsConfirm) {
      if (needsConfirm && dirty && !confirm("Discard your changes to this part?")) return;
      document.removeEventListener("keydown", onKeydown);
      window.removeEventListener("beforeunload", onBeforeUnload);
      overlay.remove();
    }
    function onKeydown(e) {
      if (e.key === "Escape") closeForm(true);
    }
    function onBeforeUnload(e) {
      if (!dirty) return;
      e.preventDefault();      // a reload mid-edit (e.g. Live Server) must ask first
      e.returnValue = "";
    }
    document.addEventListener("keydown", onKeydown);
    window.addEventListener("beforeunload", onBeforeUnload);

    let backdropMouseDown = false;
    overlay.addEventListener("mousedown", e => { backdropMouseDown = e.target === overlay; });
    overlay.addEventListener("click", e => {
      if (e.target === overlay && backdropMouseDown) closeForm(true);
    });
    overlay.querySelector("#form-cancel").addEventListener("click", () => closeForm(false));

    form.addEventListener("submit", async e => {
      e.preventDefault();
      errorBox.textContent = "";

      const fd = new FormData(form);
      const code = isEdit ? existing.code : fd.get("code").trim();
      const name = fd.get("name").trim();
      const category = fd.get("category");
      const subCategory = subRow.hidden ? undefined : fd.get("subCategory");
      const price = Number(fd.get("price"));
      const weight = Number(fd.get("weight"));
      const moq = Number(fd.get("moq")) || 1;
      const pack = Math.floor(Number(fd.get("pack"))) || 1;
      const eol = fd.get("eol") === "on";
      const description = fd.get("description").trim();

      const error = validateProduct({ code, name, price, weight }, isEdit);
      if (error) { errorBox.textContent = error; return; }

      const specs = {};
      let specsError = "";
      specsRows.querySelectorAll(".spec-row").forEach(row => {
        const label = row.querySelector(".spec-label").value.trim();
        const value = row.querySelector(".spec-value").value.trim();
        if (!label && !value) return;
        if (label && !value) { specsError = `Spec "${label}" is missing a value`; return; }
        specs[label] = value;
      });
      if (specsError) { errorBox.textContent = specsError; return; }

      const saveBtn = form.querySelector("button[type=submit]");
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";

      // Start from the stored product so fields this form doesn't edit
      // (a pending draft, anything added later) are carried over, then set
      // or drop each optional field explicitly.
      const cadNA = fd.get("cadNA") === "on";
      const merged = { ...(existing || {}), code, name, category, price, weight, moq };
      const setOrDrop = (key, value, keep) => { if (keep) merged[key] = value; else delete merged[key]; };
      setOrDrop("subCategory", subCategory, !!subCategory);
      setOrDrop("pack", pack, pack > 1);
      setOrDrop("eol", true, eol);
      setOrDrop("description", description, !!description);
      setOrDrop("specs", specs, Object.keys(specs).length > 0);
      setOrDrop("photos", pendingPhotos, pendingPhotos.length > 0);
      setOrDrop("cad", pendingCad, pendingCad.length > 0);
      setOrDrop("cadNA", true, cadNA);
      if (draftResolved) delete merged.draft;
      const product = orderKeys(merged);

      // Keep a snapshot so a failed write can't leave the table showing a
      // change that never reached disk.
      const snapshot = products.slice();
      if (isEdit) {
        const idx = products.findIndex(p => p.code === code);
        products[idx] = product;
      } else {
        products.push(product);
      }

      try {
        await persistProducts();
      } catch (err) {
        products = snapshot;
        errorBox.textContent = "Failed to write products.json: " + err.message;
        saveBtn.disabled = false;
        saveBtn.textContent = "Save";
        return;
      }

      closeForm(false);
      applyFilters();
      showToast(isEdit ? `${code} saved.` : `${code} added.`);
    });
  }

  function validateProduct({ code, name, price, weight }, isEdit) {
    if (!code) return "Code is required";
    if (/[\\/:*?"<>|]/.test(code)) return "Code cannot contain \\ / : * ? \" < > |";
    if (!isEdit && products.some(p => p.code === code)) return `Code ${code} already exists`;
    if (!name) return "Name is required";
    if (isNaN(price) || price < 0) return "Price must be a number ≥ 0";
    if (isNaN(weight) || weight < 0) return "Weight must be a number ≥ 0";
    return "";
  }

  // ─── Delete ─────────────────────────────────────────────────────
  async function deleteProduct(code) {
    if (!confirm(`Delete ${code}? (its image file will not be deleted)`)) return;
    const snapshot = products.slice();
    products = products.filter(p => p.code !== code);
    try {
      await persistProducts();
    } catch (err) {
      products = snapshot;
      showToast("Failed to write products.json: " + err.message, "error");
      return;
    }
    applyFilters();
    showToast(`${code} deleted.`);
  }
});
