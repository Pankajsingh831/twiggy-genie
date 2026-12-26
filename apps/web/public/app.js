const CUISINE_IMAGES = {
  "South Indian": "/images/south-indian.jpg",
  Biryani: "/images/biryani.jpg",
  "North Indian": "/images/north-indian.jpg",
  Chinese: "/images/chinese.jpg",
  "Street Food": "/images/street-food.jpg",
  Desserts: "/images/desserts.jpg",
  Healthy: "/images/healthy.jpg",
  Seafood: "/images/seafood.jpg",
};

const CUISINE_LIST = Object.keys(CUISINE_IMAGES);

function cuisineImage(cuisine) {
  return CUISINE_IMAGES[cuisine] || "/images/hero-banner.jpg";
}

const state = {
  token: localStorage.getItem("twiggy_token") || null,
  user: null,
  conversations: [],
  activeConversationId: null,
  cart: null,
  preview: null,
  exploreCuisine: "",
  restaurants: [],
};

const $ = (id) => document.getElementById(id);

function showToast(msg, isError = false) {
  const el = $("global-toast");
  el.textContent = msg;
  el.style.background = isError ? "#b91c1c" : "#1c1917";
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 4000);
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/signup") && !path.startsWith("/api/eval/token")) {
      setToken(null);
      state.user = null;
      renderAuthScreen();
      showAuthError("Your session expired. Please log in again.");
    }
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

function setToken(token) {
  state.token = token;
  if (token) localStorage.setItem("twiggy_token", token);
  else localStorage.removeItem("twiggy_token");
}

function clearElement(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function renderAuthScreen() {
  $("auth-screen").hidden = false;
  $("app-shell").hidden = true;
}

function renderAppShell() {
  $("auth-screen").hidden = true;
  $("app-shell").hidden = false;
  $("app-shell").setAttribute("data-mobile", "chat");
  if (state.user) {
    const allergenSuffix = state.user.allergens?.length
      ? ` · no ${state.user.allergens.join(", ")}`
      : "";
    $("sidebar-user-meta").textContent = `${state.user.city} · ${state.user.diet}${allergenSuffix}`;
    $("explore-city").value = state.user.city || "Bengaluru";
    fillProfileForm(state.user);
  }
  renderCuisineStrip();
  renderExploreCuisineFilters();
  syncCartPanelVisibility();
}

const ALLERGEN_OPTIONS = [
  { id: "peanut", label: "🥜 Peanut" },
  { id: "dairy", label: "🥛 Dairy" },
  { id: "gluten", label: "🌾 Gluten" },
  { id: "soy", label: "🫘 Soy" },
  { id: "tree_nut", label: "🌰 Tree Nut" },
  { id: "egg", label: "🥚 Egg" },
  { id: "shellfish", label: "🦐 Shellfish" },
];

function syncCartPanelVisibility() {
  const hasItems = Boolean(state.cart && Array.isArray(state.cart.items) && state.cart.items.length > 0);
  const hasPreview = Boolean(state.preview);
  const show = hasItems || hasPreview;
  $("cart-panel").hidden = !show;
  $("app-shell").classList.toggle("cart-hidden", !show);
}

function detectChatCuisinePhotos(text) {
  const lower = String(text || "").toLowerCase();
  const matches = [];
  const rules = [
    { cuisine: "South Indian", re: /south indian|dosa|idli|vada|upma/ },
    { cuisine: "Biryani", re: /biryani/ },
    { cuisine: "North Indian", re: /north indian|paneer|naan|roti|dal/ },
    { cuisine: "Chinese", re: /chinese|noodle|fried rice|manchurian|momo/ },
    { cuisine: "Street Food", re: /street food|chaat|samosa/ },
    { cuisine: "Desserts", re: /dessert|sweet|gulab jamun|rasmalai|kulfi/ },
    { cuisine: "Healthy", re: /healthy|salad|bowl/ },
    { cuisine: "Seafood", re: /seafood|prawn|fish|crab/ },
  ];
  for (const r of rules) {
    if (r.re.test(lower)) matches.push(r.cuisine);
  }
  return matches.slice(0, 3);
}

function renderProfileHero(u) {
  const name = u.name || "Twiggy Guest";
  $("profile-avatar").textContent = name.trim().charAt(0).toUpperCase() || "U";
  $("profile-hero-name").textContent = name;
  $("profile-hero-meta").textContent = `${u.city || "Bengaluru"}${u.defaultBudget ? ` · Default budget ₹${u.defaultBudget}` : ""}${u.address ? ` · ${u.address}` : ""}`;
  const badges = $("profile-hero-badges");
  clearElement(badges);
  const dietBadge = document.createElement("span");
  dietBadge.className = "safety-badge";
  dietBadge.textContent = `Diet: ${u.diet}`;
  badges.appendChild(dietBadge);
  if (u.allergens?.length) {
    for (const a of u.allergens) {
      const ab = document.createElement("span");
      ab.className = "safety-badge allergen";
      ab.textContent = `Blocks ${a}`;
      badges.appendChild(ab);
    }
  } else {
    const none = document.createElement("span");
    none.className = "safety-badge";
    none.textContent = "No declared allergens";
    badges.appendChild(none);
  }
}

function renderDietPills(activeDiet) {
  $("profile-diet-input").value = activeDiet || "veg";
  for (const btn of document.querySelectorAll("#profile-diet-pills .diet-pill")) {
    const isActive = btn.dataset.diet === activeDiet;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-checked", String(isActive));
    btn.onclick = () => renderDietPills(btn.dataset.diet);
  }
}

function renderAllergenChips(selectedList) {
  const selected = new Set((selectedList || []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  const container = $("profile-allergen-chips");
  clearElement(container);
  for (const opt of ALLERGEN_OPTIONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `allergen-chip ${selected.has(opt.id) ? "active" : ""}`;
    btn.textContent = opt.label;
    btn.onclick = () => {
      if (selected.has(opt.id)) selected.delete(opt.id);
      else selected.add(opt.id);
      $("profile-allergens-input").value = [...selected].join(", ");
      renderAllergenChips([...selected]);
    };
    container.appendChild(btn);
  }
}

function fillProfileForm(u) {
  const form = $("profile-form");
  form.name.value = u.name || "";
  form.city.value = u.city || "Bengaluru";
  form.address.value = u.address || "";
  form.allergens.value = (u.allergens || []).join(", ");
  form.budget.value = u.defaultBudget || "";
  renderDietPills(u.diet || "veg");
  renderAllergenChips(u.allergens || []);
  renderProfileHero(u);
}

const FRIENDLY_TOOL_LABELS = {
  search_restaurants: "Searching restaurants",
  get_menu: "Checking menu & availability",
  add_to_cart: "Updating your cart",
  view_cart: "Reviewing your cart",
  preview_order: "Preparing order summary",
  place_order: "Placing your order",
  track_order: "Checking order status",
  cancel_order: "Cancelling order",
};

const ORDER_STEPS = [
  { key: "PLACED", label: "Confirmed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" },
];

let exploreAbortController = null;

function createSkeletonCards(count = 4) {
  const frag = [];
  for (let i = 0; i < count; i++) {
    const sk = document.createElement("div");
    sk.className = "skeleton-card";
    sk.setAttribute("aria-hidden", "true");
    frag.push(sk);
  }
  return frag;
}

function switchSection(sec) {
  for (const b of document.querySelectorAll(".nav-item")) {
    b.classList.toggle("active", b.dataset.section === sec);
  }
  for (const s of ["home", "chat", "explore", "orders", "profile"]) {
    $(`section-${s}`).hidden = s !== sec;
  }
  if (sec === "home") void loadHomeDashboard();
  if (sec === "orders") void loadOrders();
  if (sec === "explore") void loadRestaurants();
  $("app-shell").setAttribute("data-mobile", "chat");
}

async function loadHomeDashboard() {
  if (!state.user) return;
  const firstName = (state.user.name || "there").split(/\s+/)[0];
  $("home-greeting").textContent = `Hi ${firstName}, what are you craving?`;
  $("home-featured-title").textContent = `Featured Open Restaurants in ${state.user.city}`;

  const cuisineGrid = $("home-cuisine-grid");
  clearElement(cuisineGrid);
  for (const cuisine of CUISINE_LIST) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cuisine-card-mini";
    const img = document.createElement("img");
    img.src = cuisineImage(cuisine);
    img.alt = cuisine;
    img.loading = "lazy";
    const span = document.createElement("span");
    span.textContent = cuisine.replace(" Indian", "");
    btn.appendChild(img);
    btn.appendChild(span);
    btn.onclick = () => {
      state.exploreCuisine = cuisine;
      switchSection("explore");
    };
    cuisineGrid.appendChild(btn);
  }

  const featured = $("home-featured-grid");
  clearElement(featured);
  for (const sk of createSkeletonCards(4)) featured.appendChild(sk);

  try {
    const params = new URLSearchParams({ city: state.user.city, is_open: "true", limit: "6" });
    const data = await api(`/api/restaurants?${params.toString()}`);
    clearElement(featured);
    for (const r of data.restaurants || []) {
      const card = document.createElement("article");
      card.className = "rest-card";
      const media = document.createElement("div");
      media.className = "rest-media";
      const img = document.createElement("img");
      img.src = cuisineImage(r.cuisine);
      img.alt = `${r.name} — ${r.cuisine}`;
      img.loading = "lazy";
      const rating = document.createElement("span");
      rating.className = "rating-badge";
      rating.textContent = `★ ${r.rating}`;
      const status = document.createElement("span");
      status.className = "status-badge";
      status.textContent = "OPEN";
      media.appendChild(img);
      media.appendChild(rating);
      media.appendChild(status);

      const body = document.createElement("div");
      body.className = "rest-body";
      const title = document.createElement("div");
      title.className = "rest-title";
      title.textContent = r.name;
      const meta = document.createElement("div");
      meta.className = "rest-meta";
      meta.textContent = `${r.cuisine} · ETA ~${r.eta_minutes}m`;
      const footer = document.createElement("div");
      footer.className = "rest-footer";
      const price = document.createElement("span");
      price.className = "small muted";
      price.textContent = `from ₹${r.min_dish_price}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary tiny-btn";
      btn.textContent = "View Menu";
      btn.onclick = () => {
        switchSection("explore");
        void openRestaurantMenu(r.id);
      };
      footer.appendChild(price);
      footer.appendChild(btn);
      body.appendChild(title);
      body.appendChild(meta);
      body.appendChild(footer);
      card.appendChild(media);
      card.appendChild(body);
      featured.appendChild(card);
    }
  } catch (err) {
    clearElement(featured);
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.textContent = err.message;
    featured.appendChild(alert);
  }
}

function renderCuisineStrip() {
  const strip = $("cuisine-strip");
  clearElement(strip);
  for (const cuisine of CUISINE_LIST) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cuisine-card-mini";
    const img = document.createElement("img");
    img.src = cuisineImage(cuisine);
    img.alt = cuisine;
    const label = document.createElement("span");
    label.textContent = cuisine.replace(" Indian", "");
    btn.appendChild(img);
    btn.appendChild(label);
    btn.onclick = () => {
      $("chat-input").value = `Show me ${cuisine} restaurants`;
      $("chat-input").focus();
    };
    strip.appendChild(btn);
  }
}

function renderExploreCuisineFilters() {
  const bar = $("explore-cuisine-filters");
  clearElement(bar);
  const all = ["", ...CUISINE_LIST];
  for (const cuisine of all) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `filter-pill ${state.exploreCuisine === cuisine ? "active" : ""}`;
    btn.textContent = cuisine || "All cuisines";
    btn.onclick = () => {
      state.exploreCuisine = cuisine;
      renderExploreCuisineFilters();
      void loadRestaurants();
    };
    bar.appendChild(btn);
  }
}

async function loadRestaurants() {
  const grid = $("restaurant-grid");
  const menuView = $("menu-view");
  grid.hidden = false;
  menuView.hidden = true;
  $("btn-back-restaurants").hidden = true;
  $("explore-toolbar").hidden = false;
  $("explore-cuisine-filters").hidden = false;
  $("explore-heading").textContent = "Explore Restaurants";

  clearElement(grid);
  grid.setAttribute("aria-busy", "true");
  for (const sk of createSkeletonCards(6)) grid.appendChild(sk);

  if (exploreAbortController) exploreAbortController.abort();
  exploreAbortController = new AbortController();

  const city = $("explore-city").value;
  const q = $("explore-search").value.trim();
  const openOnly = $("explore-open-only").checked;
  const params = new URLSearchParams({ city, limit: "30" });
  if (state.exploreCuisine) params.set("cuisine", state.exploreCuisine);
  if (q) params.set("query", q);
  if (openOnly) params.set("is_open", "true");

  try {
    const data = await api(`/api/restaurants?${params.toString()}`, {
      signal: exploreAbortController.signal,
    });
    grid.setAttribute("aria-busy", "false");
    state.restaurants = data.restaurants || [];
    clearElement(grid);

    if (!state.restaurants.length) {
      const empty = document.createElement("div");
      empty.className = "muted small";
      empty.textContent = "No restaurants matched these filters.";
      grid.appendChild(empty);
      return;
    }

    for (const r of state.restaurants) {
      const card = document.createElement("article");
      card.className = "rest-card";

      const media = document.createElement("div");
      media.className = "rest-media";
      const img = document.createElement("img");
      img.src = cuisineImage(r.cuisine);
      img.alt = `${r.name} — ${r.cuisine}`;
      const rating = document.createElement("span");
      rating.className = "rating-badge";
      rating.textContent = `★ ${r.rating}`;
      const status = document.createElement("span");
      status.className = `status-badge ${r.is_open ? "" : "closed"}`;
      status.textContent = r.is_open ? "OPEN" : "CLOSED";
      media.appendChild(img);
      media.appendChild(rating);
      media.appendChild(status);

      const body = document.createElement("div");
      body.className = "rest-body";
      const title = document.createElement("div");
      title.className = "rest-title";
      title.textContent = r.name;
      const meta = document.createElement("div");
      meta.className = "rest-meta";
      meta.textContent = `${r.cuisine} · ${r.city} · ETA ~${r.eta_minutes}m`;

      const footer = document.createElement("div");
      footer.className = "rest-footer";
      const price = document.createElement("span");
      price.className = "small muted";
      price.textContent = `from ₹${r.min_dish_price}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary tiny-btn";
      btn.textContent = "View Menu";
      btn.onclick = () => void openRestaurantMenu(r.id);

      footer.appendChild(price);
      footer.appendChild(btn);
      body.appendChild(title);
      body.appendChild(meta);
      body.appendChild(footer);

      card.appendChild(media);
      card.appendChild(body);
      grid.appendChild(card);
    }
  } catch (err) {
    if (err.name === "AbortError") return;
    grid.setAttribute("aria-busy", "false");
    clearElement(grid);
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.textContent = err.message;
    grid.appendChild(alert);
  }
}

async function openRestaurantMenu(restaurantId) {
  const grid = $("restaurant-grid");
  const menuView = $("menu-view");
  grid.hidden = true;
  menuView.hidden = false;
  $("btn-back-restaurants").hidden = false;
  $("explore-toolbar").hidden = true;
  $("explore-cuisine-filters").hidden = true;

  clearElement(menuView);
  const loading = document.createElement("div");
  loading.className = "muted small";
  loading.textContent = "Loading menu...";
  menuView.appendChild(loading);

  try {
    const data = await api(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`);
    const r = data.restaurant;
    $("explore-heading").textContent = r.name;
    clearElement(menuView);

    const banner = document.createElement("div");
    banner.className = "menu-banner";
    const img = document.createElement("img");
    img.src = cuisineImage(r.cuisine);
    img.alt = r.name;
    const overlay = document.createElement("div");
    overlay.className = "menu-banner-overlay";
    const h3 = document.createElement("h3");
    h3.textContent = `${r.name} (${r.id})`;
    const sub = document.createElement("div");
    sub.className = "small";
    sub.textContent = `${r.cuisine} · ${r.city} · ★ ${r.rating} · ETA ~${r.eta_minutes}m · ${r.is_open ? "Open now" : "Closed"}`;
    overlay.appendChild(h3);
    overlay.appendChild(sub);
    banner.appendChild(img);
    banner.appendChild(overlay);
    menuView.appendChild(banner);

    const list = document.createElement("div");
    list.className = "menu-list";
    for (const d of data.dishes) {
      const card = document.createElement("div");
      card.className = `dish-card ${d.safe_to_order ? "" : "blocked"}`;

      const top = document.createElement("div");
      top.className = "dish-top";
      const left = document.createElement("div");
      const dot = document.createElement("span");
      dot.className = `diet-dot ${d.veg_type}`;
      const name = document.createElement("strong");
      name.className = "small";
      name.textContent = d.name;
      left.appendChild(dot);
      left.appendChild(name);
      const idSpan = document.createElement("span");
      idSpan.className = "tiny muted";
      idSpan.textContent = d.id;
      top.appendChild(left);
      top.appendChild(idSpan);

      const tags = document.createElement("div");
      tags.className = "dish-tags";
      if (d.jain_friendly) {
        const t = document.createElement("span");
        t.className = "mini-tag safe";
        t.textContent = "Jain";
        tags.appendChild(t);
      }
      const spice = document.createElement("span");
      spice.className = "mini-tag";
      spice.textContent = `Spice ${d.spice_level}/5`;
      tags.appendChild(spice);

      const status = document.createElement("span");
      status.className = `mini-tag ${d.safe_to_order ? "safe" : "warn"}`;
      status.textContent = d.safe_to_order ? "Safe" : (!r.is_open ? "Closed" : !d.diet_compatible ? "Diet mismatch" : "Allergen risk");
      tags.appendChild(status);

      for (const a of d.allergens || []) {
        const at = document.createElement("span");
        at.className = "mini-tag";
        at.textContent = a;
        tags.appendChild(at);
      }

      const bottom = document.createElement("div");
      bottom.className = "dish-bottom";
      const price = document.createElement("strong");
      price.textContent = `₹${d.price}`;
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn btn-primary tiny-btn";
      addBtn.textContent = d.safe_to_order ? "+ Add" : "Blocked";
      addBtn.disabled = !d.safe_to_order;
      addBtn.onclick = async () => {
        addBtn.disabled = true;
        try {
          const added = await api("/api/cart/items", {
            method: "POST",
            body: JSON.stringify({ dish_id: d.id, quantity: 1 }),
          });
          renderCart(added.cart);
          renderPreview(null);
          showToast(`Added ${d.name} (${d.id}) to cart!`);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          addBtn.disabled = !d.safe_to_order;
        }
      };
      bottom.appendChild(price);
      bottom.appendChild(addBtn);

      card.appendChild(top);
      card.appendChild(tags);
      card.appendChild(bottom);
      list.appendChild(card);
    }
    menuView.appendChild(list);
  } catch (err) {
    clearElement(menuView);
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.textContent = err.message;
    menuView.appendChild(alert);
  }
}

function guessDishPhoto(name, fallbackCuisine) {
  const photos = detectChatCuisinePhotos(name);
  if (photos.length > 0) return cuisineImage(photos[0]);
  return cuisineImage(fallbackCuisine);
}

function renderConversations() {
  const ul = $("conversation-list");
  clearElement(ul);
  if (state.conversations.length === 0) {
    const li = document.createElement("li");
    li.className = "muted tiny";
    li.textContent = "No conversations yet.";
    ul.appendChild(li);
    return;
  }
  for (const c of state.conversations) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "conv-select";
    btn.textContent = c.title || "New order";
    if (c.id === state.activeConversationId) btn.classList.add("active");
    btn.onclick = () => selectConversation(c.id);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "conv-delete-btn";
    delBtn.title = "Delete conversation";
    delBtn.setAttribute("aria-label", `Delete conversation ${c.title || "New order"}`);
    delBtn.textContent = "×";
    delBtn.onclick = (e) => {
      e.stopPropagation();
      void deleteConversation(c.id);
    };

    li.appendChild(btn);
    li.appendChild(delBtn);
    ul.appendChild(li);
  }
}

async function deleteConversation(id) {
  try {
    await api(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
    state.conversations = state.conversations.filter((c) => c.id !== id);
    showToast("Conversation deleted.");
    if (state.activeConversationId === id) {
      if (state.conversations.length > 0) {
        await selectConversation(state.conversations[0].id);
      } else {
        await createNewConversation();
      }
    } else {
      renderConversations();
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

function appendMessageEl(role, content, toolTrace = []) {
  const container = $("chat-messages");
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  if (role === "assistant" && Array.isArray(toolTrace) && toolTrace.length > 0) {
    const tl = document.createElement("div");
    tl.className = "trace-list";
    for (const ev of toolTrace) {
      const pill = document.createElement("span");
      pill.className = `trace-pill ${ev.status === "error" ? "error" : ""}`;
      pill.title = String(ev.summary || "");
      const friendly = FRIENDLY_TOOL_LABELS[ev.tool] || ev.tool;
      pill.textContent = `${ev.status === "error" ? "⚠️" : "✓"} ${friendly}`;
      tl.appendChild(pill);
    }
    wrap.appendChild(tl);
  }
  const body = document.createElement("div");
  body.textContent = String(content ?? "");
  wrap.appendChild(body);
  if (role === "assistant") {
    const photos = detectChatCuisinePhotos(content);
    if (photos.length > 0) {
      const strip = document.createElement("div");
      strip.className = "chat-photo-strip";
      for (const cuisine of photos) {
        const card = document.createElement("div");
        card.className = "chat-photo-card";
        const img = document.createElement("img");
        img.src = cuisineImage(cuisine);
        img.alt = cuisine;
        const caption = document.createElement("span");
        caption.textContent = cuisine;
        card.appendChild(img);
        card.appendChild(caption);
        strip.appendChild(card);
      }
      wrap.appendChild(strip);
    }
  }
  container.appendChild(wrap);
  container.scrollTop = container.scrollHeight;
}

function renderCart(cart) {
  state.cart = cart;
  $("mobile-cart-count").textContent = String(cart?.item_count ?? 0);
  const itemsEl = $("cart-items");
  clearElement(itemsEl);

  if (!cart || !cart.items || cart.items.length === 0) {
    $("cart-restaurant").textContent = "Cart is empty";
    $("cart-hero").hidden = true;
    $("cart-summary").hidden = true;
    const empty = document.createElement("div");
    empty.className = "muted small";
    empty.textContent = "Ask Genie or browse Explore Restaurants to add delicious dishes.";
    itemsEl.appendChild(empty);
    syncCartPanelVisibility();
    return;
  }

  $("cart-restaurant").textContent = `${cart.item_count} item(s) · ${cart.restaurant_id}`;
  const matchedRest = state.restaurants.find((r) => r.id === cart.restaurant_id);
  const heroCuisine = matchedRest?.cuisine || detectChatCuisinePhotos(cart.items.map((i) => i.name).join(" "))[0];
  $("cart-hero-img").src = cuisineImage(heroCuisine);
  $("cart-hero-img").alt = cart.restaurant_name || "Restaurant order";
  $("cart-hero-name").textContent = cart.restaurant_name || cart.restaurant_id;
  $("cart-hero-meta").textContent = `${cart.item_count} item(s) · ${heroCuisine || "Twiggy Kitchen"} · ${cart.restaurant_is_open === false ? "Closed" : "Open now"}`;
  $("cart-hero").hidden = false;

  for (const item of cart.items) {
    const row = document.createElement("div");
    row.className = "cart-item";

    const left = document.createElement("div");
    left.className = "cart-item-left";

    const thumb = document.createElement("img");
    thumb.className = "cart-item-thumb";
    thumb.src = guessDishPhoto(item.name, heroCuisine);
    thumb.alt = item.name;

    const info = document.createElement("div");
    info.className = "cart-item-info";
    const nameWrap = document.createElement("div");
    nameWrap.className = "small cart-item-name";
    const strong = document.createElement("strong");
    strong.textContent = String(item.name);
    nameWrap.appendChild(strong);

    const meta = document.createElement("div");
    meta.className = "muted tiny";
    meta.textContent = `${item.dish_id} · ₹${item.unit_price} × ${item.quantity} = ₹${item.line_total ?? item.unit_price * item.quantity}`;

    info.appendChild(nameWrap);
    info.appendChild(meta);
    left.appendChild(thumb);
    left.appendChild(info);

    const controls = document.createElement("div");
    controls.className = "qty-controls";

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.textContent = "-";
    decBtn.setAttribute("aria-label", `Decrease quantity of ${item.name}`);
    decBtn.onclick = () => updateQty(item.id, Math.max(0, item.quantity - 1));

    const qtySpan = document.createElement("span");
    qtySpan.className = "small";
    qtySpan.textContent = String(item.quantity);

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.textContent = "+";
    incBtn.setAttribute("aria-label", `Increase quantity of ${item.name}`);
    incBtn.disabled = item.quantity >= 50;
    incBtn.onclick = () => updateQty(item.id, Math.min(50, item.quantity + 1));

    controls.appendChild(decBtn);
    controls.appendChild(qtySpan);
    controls.appendChild(incBtn);

    row.appendChild(left);
    row.appendChild(controls);
    itemsEl.appendChild(row);
  }

  $("sum-subtotal").textContent = `₹${cart.subtotal}`;
  $("sum-delivery").textContent = `₹${cart.delivery_fee}`;
  $("sum-packaging").textContent = `₹${cart.packaging_fee}`;
  $("sum-tax").textContent = `₹${cart.tax}`;
  $("sum-total").textContent = `₹${cart.total}`;
  $("cart-summary").hidden = false;
  syncCartPanelVisibility();
}

function renderPreview(preview) {
  state.preview = preview;
  const box = $("preview-box");
  if (!preview) {
    box.hidden = true;
    syncCartPanelVisibility();
    return;
  }
  box.hidden = false;
  syncCartPanelVisibility();
  $("preview-details").textContent =
    `${preview.restaurant.name} · ${preview.items?.length ?? 0} item line(s) · Total ₹${preview.total} · ETA ${preview.eta_minutes}m (${preview.eta_source}) · expires ${new Date(preview.expires_at).toLocaleTimeString()}`;

  const warnEl = $("preview-warnings");
  if (preview.warnings?.length) {
    warnEl.textContent = preview.warnings.join(" ");
    warnEl.hidden = false;
  } else {
    warnEl.hidden = true;
  }
  const hv = Boolean(preview.requires_high_value_approval);
  $("high-value-label").hidden = !hv;
  $("high-value-checkbox").checked = false;
}

async function refreshCart() {
  const cart = await api("/api/cart");
  renderCart(cart);
}

async function updateQty(itemId, quantity) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    showToast("Quantity must be between 0 and 50.", true);
    return;
  }
  try {
    const res = await api(`/api/cart/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    });
    renderCart(res.cart);
    renderPreview(null);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadOrders() {
  const list = $("orders-list");
  clearElement(list);
  const loading = document.createElement("div");
  loading.className = "muted small";
  loading.textContent = "Loading orders...";
  list.appendChild(loading);

  try {
    const data = await api("/api/orders");
    clearElement(list);
    if (!data.orders.length) {
      const empty = document.createElement("div");
      empty.className = "muted small";
      empty.textContent = "No orders placed yet.";
      list.appendChild(empty);
      return;
    }
    for (const o of data.orders) {
      const card = document.createElement("div");
      card.className = "order-card";

      const header = document.createElement("header");
      const titleSpan = document.createElement("span");
      titleSpan.textContent = `${o.id} · ${o.restaurant_name}`;
      const statusSpan = document.createElement("span");
      statusSpan.textContent = String(o.status);
      header.appendChild(titleSpan);
      header.appendChild(statusSpan);

      const itemsDiv = document.createElement("div");
      itemsDiv.className = "small muted";
      itemsDiv.textContent = (o.items || []).map((i) => `${i.quantity}× ${i.dish_name}`).join(", ");

      const totalDiv = document.createElement("div");
      totalDiv.className = "small";
      totalDiv.style.marginTop = "6px";
      const strong = document.createElement("strong");
      strong.textContent = `Total: ₹${o.total}`;
      totalDiv.appendChild(strong);
      totalDiv.appendChild(document.createTextNode(` · ETA ${o.eta_minutes}m`));

      card.appendChild(header);
      card.appendChild(itemsDiv);
      card.appendChild(totalDiv);

      if (o.status !== "CANCELLED") {
        const timeline = document.createElement("div");
        timeline.className = "order-timeline";
        const currentIdx = ORDER_STEPS.findIndex((s) => s.key === o.status);
        ORDER_STEPS.forEach((step, idx) => {
          const el = document.createElement("div");
          el.className = `timeline-step ${idx < currentIdx ? "done" : idx === currentIdx ? "current" : ""}`;
          const dot = document.createElement("span");
          dot.className = "timeline-dot";
          const lbl = document.createElement("span");
          lbl.textContent = step.label;
          el.appendChild(dot);
          el.appendChild(lbl);
          timeline.appendChild(el);
        });
        card.appendChild(timeline);
      }

      if (o.cancellable) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-ghost tiny-btn";
        btn.style.marginTop = "8px";
        btn.textContent = "Cancel order";
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            await api(`/api/orders/${encodeURIComponent(o.id)}/cancel`, {
              method: "POST",
              body: JSON.stringify({}),
            });
            showToast(`Order ${o.id} cancelled`);
            await loadOrders();
          } catch (err) {
            btn.disabled = false;
            showToast(err.message, true);
          }
        };
        card.appendChild(btn);
      }
      list.appendChild(card);
    }
  } catch (err) {
    clearElement(list);
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.textContent = String(err.message || "Failed to load orders.");
    list.appendChild(alert);
  }
}

async function selectConversation(id) {
  state.activeConversationId = id;
  renderConversations();
  const data = await api(`/api/conversations/${encodeURIComponent(id)}`);
  $("active-conv-title").textContent = data.conversation.title;
  $("approval-badge").textContent = data.conversation.approval_state;
  const container = $("chat-messages");
  clearElement(container);
  if (data.messages.length === 0) {
    appendMessageEl(
      "assistant",
      `Hi! I'm Genie. I know your profile (${state.user.city}, ${state.user.diet}). Click a cuisine photo above, browse Explore Restaurants, or tell me what you're craving!`,
    );
  } else {
    for (const m of data.messages) appendMessageEl(m.role, m.content, m.tool_trace);
  }
}

async function createNewConversation() {
  const data = await api("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ title: "New order" }),
  });
  state.conversations.unshift(data.conversation);
  switchSection("chat");
  await selectConversation(data.conversation.id);
}

async function bootstrap() {
  if (!state.token) {
    renderAuthScreen();
    return;
  }
  try {
    const me = await api("/api/auth/me");
    state.user = me.user;
    renderAppShell();
    const convs = await api("/api/conversations");
    state.conversations = convs.conversations;
    if (state.conversations.length === 0) {
      await createNewConversation();
    } else {
      await selectConversation(state.conversations[0].id);
    }
    await refreshCart();
    void loadHomeDashboard();
  } catch {
    setToken(null);
    renderAuthScreen();
  }
}

// Auth tabs
for (const tab of ["login", "signup", "guest"]) {
  $(`tab-${tab}`).onclick = () => {
    for (const t of ["login", "signup", "guest"]) {
      const btn = $(`tab-${t}`);
      btn.classList.toggle("active", t === tab);
      btn.setAttribute("aria-selected", String(t === tab));
      $(`${t}-form`).hidden = t !== tab;
    }
    $("auth-error").hidden = true;
  };
}

function showAuthError(msg) {
  const el = $("auth-error");
  el.textContent = msg;
  el.hidden = false;
}

$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: fd.get("email"), password: fd.get("password") }),
    });
    setToken(data.token);
    await bootstrap();
  } catch (err) {
    showAuthError(err.message);
  }
};

$("signup-form").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const allergens = String(fd.get("allergens") || "").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const data = await api("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        name: fd.get("name") || undefined,
        email: fd.get("email"),
        password: fd.get("password"),
        city: fd.get("city"),
        diet: fd.get("diet"),
        allergens,
      }),
    });
    setToken(data.token);
    await bootstrap();
  } catch (err) {
    showAuthError(err.message);
  }
};

$("guest-form").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const allergens = String(fd.get("allergens") || "").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const data = await api("/api/eval/token", {
      method: "POST",
      body: JSON.stringify({
        city: fd.get("city"),
        diet: fd.get("diet"),
        allergens,
        budget: Number(fd.get("budget")) || 500,
      }),
    });
    setToken(data.token);
    await bootstrap();
  } catch (err) {
    showAuthError(err.message);
  }
};

$("btn-logout").onclick = async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {
    // Ignore logout errors while clearing local session state.
  }
  setToken(null);
  state.user = null;
  state.conversations = [];
  renderPreview(null);
  renderAuthScreen();
};

$("btn-new-chat").onclick = () => createNewConversation();
$("btn-jump-explore").onclick = () => switchSection("explore");
$("home-view-all-btn").onclick = () => {
  state.exploreCuisine = "";
  switchSection("explore");
};
$("home-ask-form").onsubmit = (e) => {
  e.preventDefault();
  const val = $("home-ask-input").value.trim();
  if (!val) return;
  $("home-ask-input").value = "";
  switchSection("chat");
  $("chat-input").value = val;
  $("chat-form").requestSubmit();
};
for (const chip of document.querySelectorAll(".home-chip")) {
  chip.onclick = () => {
    switchSection("chat");
    $("chat-input").value = chip.dataset.prompt;
    $("chat-input").focus();
  };
}
$("btn-delete-active-conv").onclick = () => {
  if (state.activeConversationId) {
    void deleteConversation(state.activeConversationId);
  }
};
$("btn-back-restaurants").onclick = () => void loadRestaurants();
$("explore-city").onchange = () => void loadRestaurants();
$("explore-open-only").onchange = () => void loadRestaurants();
$("explore-search").oninput = () => {
  clearTimeout($("explore-search")._t);
  $("explore-search")._t = setTimeout(() => void loadRestaurants(), 250);
};

// Nav sections
for (const btn of document.querySelectorAll(".nav-item")) {
  btn.onclick = () => switchSection(btn.dataset.section);
}

// Mobile tabs
for (const btn of document.querySelectorAll(".mobile-nav button")) {
  btn.onclick = () => {
    const v = btn.dataset.mobileView;
    for (const b of document.querySelectorAll(".mobile-nav button")) b.classList.toggle("active", b === btn);
    $("app-shell").setAttribute("data-mobile", v);
  };
}

// Chat composer
$("chat-form").onsubmit = async (e) => {
  e.preventDefault();
  const input = $("chat-input");
  const text = input.value.trim();
  if (!text || !state.activeConversationId) return;
  input.value = "";
  appendMessageEl("user", text);
  const sendBtn = $("chat-send");
  sendBtn.disabled = true;
  sendBtn.textContent = "Sending...";
  try {
    const data = await api(`/api/conversations/${encodeURIComponent(state.activeConversationId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ content: text }),
    });
    $("approval-badge").textContent = data.conversation.approval_state;
    $("provider-badge").textContent = `engine: ${data.providerUsed}${data.model ? ` (${data.model})` : ""}`;
    appendMessageEl("assistant", data.assistantMessage.content, data.toolTrace);
    renderCart(data.cart);
    if (data.preview) renderPreview(data.preview);
    const idx = state.conversations.findIndex((c) => c.id === data.conversation.id);
    if (idx >= 0) state.conversations[idx] = data.conversation;
    renderConversations();
  } catch (err) {
    showToast(err.message, true);
    appendMessageEl("assistant", `Error: ${err.message}`);
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = "Send";
  }
};

for (const chip of document.querySelectorAll(".chip")) {
  chip.onclick = () => {
    $("chat-input").value = chip.dataset.prompt;
    $("chat-input").focus();
  };
}

$("btn-clear-cart").onclick = async () => {
  try {
    const data = await api("/api/cart", { method: "DELETE" });
    renderCart(data.cart);
    renderPreview(null);
  } catch (err) {
    showToast(err.message, true);
  }
};

$("btn-preview-order").onclick = async () => {
  const btn = $("btn-preview-order");
  btn.disabled = true;
  try {
    const preview = await api("/api/orders/preview", { method: "POST", body: JSON.stringify({}) });
    renderPreview(preview);
    showToast("Fresh order preview ready.");
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("btn-place-order").onclick = async () => {
  if (!state.preview) return;
  const confirmHV = $("high-value-checkbox").checked;
  if (state.preview.requires_high_value_approval && !confirmHV) {
    showToast("Please check the explicit approval box for orders over ₹2,000.", true);
    return;
  }
  const btn = $("btn-place-order");
  btn.disabled = true;
  try {
    const data = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: state.preview.confirmation_id,
        confirm_high_value: confirmHV,
      }),
    });
    renderPreview(null);
    await refreshCart();
    showToast(`Order ${data.order.id} placed!`);
    appendMessageEl(
      "assistant",
      `Order placed! ${data.order.id} from ${data.order.restaurant_name} — status ${data.order.status}, total ₹${data.order.total}, ETA ${data.order.eta_minutes} min.`,
    );
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("btn-refresh-orders").onclick = () => loadOrders();

$("profile-allergens-input").oninput = (e) => {
  const list = String(e.target.value || "").split(",").map((s) => s.trim()).filter(Boolean);
  renderAllergenChips(list);
};

$("profile-form").onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const allergens = String(fd.get("allergens") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const budgetVal = fd.get("budget") ? Number(fd.get("budget")) : null;
  if (budgetVal !== null && (!Number.isFinite(budgetVal) || budgetVal <= 0)) {
    $("profile-status").textContent = "Budget must be a positive number.";
    return;
  }
  try {
    const data = await api("/api/profile", {
      method: "PATCH",
      body: JSON.stringify({
        name: fd.get("name"),
        city: fd.get("city"),
        diet: fd.get("diet"),
        address: fd.get("address") || null,
        allergens,
        budget: budgetVal,
      }),
    });
    state.user = data.user;
    renderAppShell();
    $("profile-status").textContent = "Saved!";
    showToast("Profile updated.");
  } catch (err) {
    $("profile-status").textContent = err.message;
  }
};

void bootstrap();
