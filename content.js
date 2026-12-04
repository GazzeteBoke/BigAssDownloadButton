// Big Ass Download Button for GitHub
// Slaps a giant red button on any repo page that downloads the repo as a ZIP.

(() => {
  const BUTTON_ID = "badb-big-ass-button";

  // Top-level GitHub paths that look like /something/else but are NOT repos.
  const NOT_OWNERS = new Set([
    "settings", "orgs", "organizations", "marketplace", "explore", "topics",
    "trending", "collections", "notifications", "pulls", "issues", "sponsors",
    "login", "logout", "signup", "join", "new", "features", "pricing", "about",
    "enterprise", "team", "customer-stories", "security", "codespaces",
    "dashboard", "search", "apps", "users", "site", "readme", "events",
    "stars", "watching", "account", "copilot", "github-copilot", "resources",
    "solutions", "contact", "home"
  ]);

  // Returns { owner, repo } if the current page belongs to a repo, else null.
  function getRepo() {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    if (NOT_OWNERS.has(owner.toLowerCase())) return null;
    // Real repo pages have this meta tag; it also filters out user tabs like /user?tab=repos.
    const nwo = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]');
    if (!nwo) return null;
    return { owner, repo };
  }

  // HEAD.zip always resolves to the repo's default branch, whatever it's called.
  function sourceZipUrl({ owner, repo }) {
    return `https://github.com/${owner}/${repo}/archive/HEAD.zip`;
  }

  // ---------- Platform detection ----------

  let platformPromise = null;
  function getPlatform() {
    if (platformPromise) return platformPromise;
    platformPromise = (async () => {
      let os = "unknown";
      let arch = "x64";
      const uad = navigator.userAgentData;
      if (uad && uad.getHighEntropyValues) {
        try {
          const v = await uad.getHighEntropyValues(["platform", "architecture", "bitness"]);
          const p = (v.platform || "").toLowerCase();
          if (p.includes("mac")) os = "mac";
          else if (p.includes("win")) os = "win";
          else if (p.includes("linux") || p.includes("chrome os")) os = "linux";
          arch = (v.architecture || "").toLowerCase().startsWith("arm") ? "arm" : "x64";
        } catch (e) { /* fall through to the old-school check */ }
      }
      if (os === "unknown") {
        const p = (navigator.platform || "").toLowerCase();
        if (p.includes("mac")) os = "mac";
        else if (p.includes("win")) os = "win";
        else if (p.includes("linux")) os = "linux";
      }
      return { os, arch };
    })();
    return platformPromise;
  }

  // ---------- Release asset picking ----------

  const OS_WORDS = {
    mac: ["osx", "macos", "mac", "darwin", "apple", "dmg", "pkg"],
    win: ["win", "windows", "win32", "win64", "exe", "msi", "msix"],
    linux: ["linux", "appimage", "deb", "rpm", "flatpak", "snap"]
  };
  const ARCH_WORDS = {
    arm: ["arm64", "aarch64", "silicon"],
    x64: ["x64", "amd64", "x86_64", "intel", "win64"]
  };
  const JUNK = /(\.sha\d*|\.sig|\.asc|\.sbom|\.txt|\.json|\.yml|\.yaml|\.blockmap|checksum|sha256sum|symbols|debug|\.pdb|\.dSYM)/i;

  function tokens(name) {
    const lower = name.toLowerCase().replace("x86_64", "x86_64tok");
    return new Set(lower.split(/[^a-z0-9]+/).filter(Boolean));
  }

  function scoreAsset(name, { os, arch }) {
    if (JUNK.test(name)) return -1;
    const t = tokens(name);
    const hasAny = (words) => words.some((w) => t.has(w) || (w === "x86_64" && t.has("x86_64tok")));
    const lower = name.toLowerCase();

    // Which OS does this asset claim to be for?
    const claimed = Object.keys(OS_WORDS).filter((k) => hasAny(OS_WORDS[k]));
    if (claimed.length && !claimed.includes(os)) return -1; // built for some other OS
    let score = 0;
    if (claimed.includes(os)) score = score + 100;
    const universal = t.has("universal") || t.has("univ");
    if (universal) score = score + 30;

    // Arch match
    const otherArch = arch === "arm" ? "x64" : "arm";
    if (hasAny(ARCH_WORDS[arch])) score = score + 50;
    else if (hasAny(ARCH_WORDS[otherArch]) && !universal) score = score - 60;
    if (t.has("x86") || t.has("i386") || t.has("386") || (t.has("arm") && !t.has("arm64"))) score = score - 40; // 32-bit stuff

    // Prefer the friendly app over the nerd version
    if (t.has("cli") || t.has("cmd") || t.has("headless") || t.has("server")) score = score - 25;
    if (t.has("musl")) score = score - 15;
    if (t.has("portable")) score = score - 5;
    if (os === "mac" && lower.endsWith(".dmg")) score = score + 10;
    if (os === "win" && (lower.endsWith(".exe") || lower.endsWith(".msi"))) score = score + 10;
    if (os === "linux" && lower.endsWith(".appimage")) score = score + 10;

    // No OS mentioned at all: could be a cross-platform jar or whatever. Weak candidate.
    if (!claimed.length) score = score - 50;
    return score;
  }

  function pickAsset(assets, platform) {
    let best = null;
    for (const a of assets) {
      const s = scoreAsset(a.name, platform);
      if (s > 0 && (!best || s > best.score)) best = { ...a, score: s };
    }
    return best;
  }

  // Same-origin scraping, so it works on private repos and doesn't burn the API rate limit.
  const releaseCache = new Map();
  async function getLatestReleaseAssets({ owner, repo }) {
    const key = `${owner}/${repo}`;
    if (releaseCache.has(key)) return releaseCache.get(key);
    let result = null;
    try {
      const res = await fetch(`https://github.com/${owner}/${repo}/releases/latest`, { credentials: "same-origin" });
      const m = res.url.match(/\/releases\/tag\/(.+)$/);
      if (res.ok && m) {
        const tag = m[1];
        const html = await (await fetch(
          `https://github.com/${owner}/${repo}/releases/expanded_assets/${tag}`,
          { credentials: "same-origin" }
        )).text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const assets = [...doc.querySelectorAll('a[href*="/releases/download/"]')].map((a) => {
          const href = a.getAttribute("href");
          return {
            name: decodeURIComponent(href.split("/").pop()),
            url: new URL(href, "https://github.com").href
          };
        });
        result = { tag: decodeURIComponent(tag), assets };
      }
    } catch (e) {
      result = null;
    }
    releaseCache.set(key, result);
    return result;
  }

  // ---------- Toast ----------

  function toast(msg) {
    let el = document.getElementById("badb-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "badb-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("badb-show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("badb-show"), 4000);
  }

  // ---------- The click ----------

  async function handleClick(e, repo, btn) {
    e.preventDefault();
    // Shift/Alt-click = I actually want the source, thanks.
    if (e.shiftKey || e.altKey) {
      toast("Source code ZIP incoming");
      location.href = sourceZipUrl(repo);
      return;
    }
    if (btn.dataset.busy === "true") return;
    btn.dataset.busy = "true";
    btn.classList.add("badb-busy");
    try {
      const [platform, release] = await Promise.all([getPlatform(), getLatestReleaseAssets(repo)]);
      const pick = release && release.assets.length ? pickAsset(release.assets, platform) : null;
      if (pick) {
        toast(`${pick.name} (${release.tag})`);
        location.href = pick.url;
      } else {
        toast(release ? "No build for your machine in the latest release, grabbing source" : "No releases, grabbing source");
        location.href = sourceZipUrl(repo);
      }
    } finally {
      btn.dataset.busy = "false";
      btn.classList.remove("badb-busy");
    }
  }

  function buildButton() {
    const wrap = document.createElement("div");
    wrap.id = BUTTON_ID;

    const btn = document.createElement("a");
    btn.className = "badb-button";
    btn.title = "Click: latest release for your machine (falls back to source)\nShift-click: source code ZIP";
    btn.innerHTML = '<span class="badb-arrow">⬇</span><span class="badb-label">DOWNLOAD</span>';

    const close = document.createElement("button");
    close.className = "badb-close";
    close.title = "Hide until next page";
    close.textContent = "×";
    close.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      wrap.dataset.hidden = "true";
      wrap.style.display = "none";
    });

    wrap.appendChild(btn);
    wrap.appendChild(close);
    document.body.appendChild(wrap);
    return wrap;
  }

  function update() {
    const repo = getRepo();
    let wrap = document.getElementById(BUTTON_ID);

    if (!repo) {
      if (wrap) wrap.remove();
      return;
    }

    const key = `${repo.owner}/${repo.repo}`;
    if (!wrap) wrap = buildButton();
    if (wrap.dataset.repo === key) return; // same repo, leave it alone (respects the hide button)
    wrap.dataset.repo = key;
    wrap.dataset.hidden = "false";
    wrap.style.display = "";
    const btn = wrap.querySelector(".badb-button");
    btn.href = sourceZipUrl(repo);
    btn.onclick = (e) => handleClick(e, repo, btn);
  }

  // GitHub navigates without full page loads (Turbo), so watch for URL changes.
  document.addEventListener("turbo:load", update);
  window.addEventListener("popstate", update);
  // Throttled re-check on DOM changes, so the button survives page swaps.
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      update();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  update();
})();
