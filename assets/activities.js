/* /activities/ filters. Content is fully in the HTML; this only shows and hides cards. */
(function () {
  var root = document.getElementById("act-filters");
  if (!root) return;
  var cards = [].slice.call(document.querySelectorAll(".act-card"));
  var buttons = [].slice.call(root.querySelectorAll("button[data-filter]"));
  var countEl = document.getElementById("act-count");
  var emptyEl = document.getElementById("act-empty");
  var state = { area: "all", setting: "all", free: "all", kids: "all", season: "now" };

  function has(card, attr, val) {
    return (" " + (card.getAttribute(attr) || "") + " ").indexOf(" " + val + " ") !== -1;
  }
  function matches(card) {
    if (state.area !== "all" && card.getAttribute("data-area") !== state.area) return false;
    if (state.setting !== "all") {
      var s = card.getAttribute("data-setting");
      if (s !== state.setting && s !== "both") return false;
    }
    if (state.free === "free" && card.getAttribute("data-free") !== "yes") return false;
    if (state.kids === "kids" && card.getAttribute("data-kids") !== "yes") return false;
    if (state.season === "now") {
      if (!has(card, "data-seasons", "winter")) return false;
      if (card.getAttribute("data-winter") === "closed") return false;
    } else if (state.season !== "all" && !has(card, "data-seasons", state.season)) return false;
    return true;
  }
  function apply(push) {
    var n = 0;
    cards.forEach(function (c) {
      var ok = matches(c);
      c.hidden = !ok;
      if (ok) n++;
    });
    buttons.forEach(function (b) {
      var f = b.getAttribute("data-filter");
      b.setAttribute("aria-pressed", state[f] === b.getAttribute("data-value") ? "true" : "false");
    });
    if (countEl) countEl.textContent = String(n);
    if (emptyEl) emptyEl.hidden = n !== 0;
    if (push && window.history && history.replaceState) {
      var q = [];
      Object.keys(state).forEach(function (k) {
        var def = k === "season" ? "now" : "all";
        if (state[k] !== def) q.push(k + "=" + encodeURIComponent(state[k]));
      });
      history.replaceState(null, "", location.pathname + (q.length ? "?" + q.join("&") : "") + location.hash);
    }
  }
  // Read filters from the URL so a shared link opens the same view.
  var params = new URLSearchParams(location.search);
  Object.keys(state).forEach(function (k) {
    var v = params.get(k);
    if (v && buttons.some(function (b) { return b.getAttribute("data-filter") === k && b.getAttribute("data-value") === v; })) state[k] = v;
  });
  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      state[b.getAttribute("data-filter")] = b.getAttribute("data-value");
      apply(true);
    });
  });
  var reset = document.getElementById("act-reset");
  if (reset) reset.addEventListener("click", function () {
    state = { area: "all", setting: "all", free: "all", kids: "all", season: "now" };
    apply(true);
  });
  root.hidden = false;
  apply(false);
})();
